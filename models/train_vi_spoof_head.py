"""Train the Vietnamese Whisper-base spoof probe using bounded audio downloads."""

import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import csv
from dataclasses import dataclass
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import random
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from urllib.parse import quote, urlparse

import joblib
import numpy as np
import pyarrow.parquet as pq
import requests
from scipy.signal import resample_poly
from sklearn.calibration import CalibratedClassifierCV
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, f1_score, roc_auc_score
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from threadpoolctl import threadpool_limits
import torch
from tqdm import tqdm
from huggingface_hub import get_token
from transformers import WhisperFeatureExtractor, WhisperForConditionalGeneration

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from src.voice_detector import (  # noqa: E402
    CHECKPOINTS, MANIFEST, SAMPLE_RATE, VI_PROBE, VI_PROBE_FORMAT, WHISPER,
    _pool_whisper, _preprocess_samples, _verified_checkpoint,
)

ONEVOICE = "nhatminh/OneVoice"
ONEVOICE_REV = "efda4f27a33e66ba7561827d9c393ec7ff2cbf64"
VIVOS = "duymanh1606/vietnamese_asr"
VIVOS_REV = "851c7ed399625a22da0ddf4037c76fed830c30fe"
HUB = "https://huggingface.co"
FIXTURES = (("Voice002.wav", "Voice003-2.m4a", "Voice004.m4a"), ("voice-neural.wav",))
CACHE = Path("/tmp/vi_spoof_cache")
SECONDS = 12
MIB = 1024**2


@dataclass(frozen=True)
class Clip:
    path: Path
    label: int
    group: str


def hub_url(endpoint, repo, revision, path):
    return f"{endpoint}/datasets/{repo}/resolve/{revision}/{quote(path)}"


def pick_source(args, repo, revision, name, limit):
    errors = []
    for endpoint in dict.fromkeys((HUB, args.fallback_hub)):
        try:
            return read_url(hub_url(endpoint, repo, revision, name), limit), endpoint
        except (OSError, ValueError) as error:
            errors.append(f"{urlparse(endpoint).netloc}: {error}")
    raise RuntimeError(f"{repo}/{name}: {' | '.join(errors)}")


def read_url(url, limit, *, prefix=False):
    headers = {"Range": f"bytes=0-{limit - 1}"} if prefix else {}
    with requests.get(url, headers=headers, stream=True, timeout=(8, 20)) as response:
        response.raise_for_status()
        if prefix:
            # Keep memory and bandwidth bounded even if the host ignores Range.
            return response.raw.read(limit)
        return b"".join(bounded_chunks(response, limit))


def bounded_chunks(response, limit):
    if int(response.headers.get("Content-Length", 0)) > limit:
        raise ValueError(f"download exceeds {limit // MIB} MiB")
    size = 0
    for data in response.iter_content(256 * 1024):
        size += len(data)
        if size > limit:
            raise ValueError(f"download exceeds {limit // MIB} MiB")
        yield data


def ffmpeg(data, *options):
    result = subprocess.run(
        ["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-threads", "1",
         *options, "pipe:1"], input=data, capture_output=True, check=True, timeout=30,
    )
    return result.stdout


def decode(data):
    # MP4/M4A metadata can follow the audio payload. Give FFmpeg a seekable path for local files.
    source, data = (str(data), None) if isinstance(data, Path) else ("pipe:0", data)
    pcm = ffmpeg(data, "-i", source, "-t", str(SECONDS), "-ac", "1", "-ar", str(SAMPLE_RATE),
                 "-f", "f32le")
    return np.frombuffer(pcm, dtype="<f4")


def speech(samples):
    return _preprocess_samples(samples, SAMPLE_RATE)


def store_clip(data, folder, index, label, group):
    samples = decode(data)
    if speech(samples).speech_samples < SAMPLE_RATE:
        return None
    path = folder / f"{label}-{index}.npy"
    np.save(path, samples, allow_pickle=False)
    return Clip(path, label, group)


def read_onevoice(args):
    if args.onevoice_dir:
        raw = (args.onevoice_dir / "metadata.csv").read_bytes()
        endpoint = None
    else:
        raw, endpoint = pick_source(args, ONEVOICE, ONEVOICE_REV, "metadata.csv", 24 * MIB)
    rows = list(csv.DictReader(io.StringIO(raw.decode("utf-8-sig")), strict=True))
    seen = set()
    calls = []
    references = set()
    for row in rows:
        path = PurePosixPath(row["file_name"])
        agent = group_id(row["agent_speaker_id"])
        if path.parts[:1] != ("audio",) or ".." in path.parts or path.suffix != ".wav" or not agent:
            raise ValueError("invalid OneVoice audio metadata")
        if path in seen:
            raise ValueError("duplicate OneVoice call")
        seen.add(path)
        references.update(normalize_text(row.get(key, "")) for key in ("agent_ref_text", "customer_ref_text"))
        if json.loads(row["turns_json"])[0]["speaker"] == "agent":
            calls.append((path, agent))
    return endpoint, calls, references - {""}


def group_id(value):
    return str(value or "").strip().upper()


def normalize_text(value):
    return " ".join("".join(char if char.isalnum() else " " for char in value.casefold()).split())


def fetch_spoof(calls, endpoint, args, folder, heldout, train_count, valid_count):
    partitions = {False: train_count, True: valid_count}
    clips = []
    byte_limit = SECONDS * SAMPLE_RATE * 2 + 4096

    def retrieve(item):
        index, (path, speaker) = item
        try:
            if args.onevoice_dir:
                with (args.onevoice_dir / path).open("rb") as file:
                    data = file.read(byte_limit)
            else:
                data = read_url(hub_url(endpoint, ONEVOICE, ONEVOICE_REV, str(path)), byte_limit,
                                prefix=True)
            return store_clip(data, folder, index, 1, speaker)
        except (OSError, ValueError, subprocess.SubprocessError) as error:
            return error

    with ThreadPoolExecutor(max_workers=args.download_workers) as pool, tqdm(
        total=train_count + valid_count, desc="Tải OneVoice", unit="call",
    ) as progress:
        for start in range(0, len(calls), args.download_workers):
            batch = [(index, item) for index, item in enumerate(calls[start:start + args.download_workers], start)
                     if partitions[item[1] in heldout] > 0]
            for result in pool.map(retrieve, batch):
                if isinstance(result, Exception):
                    progress.set_postfix_str(str(result)[:140])
                elif result is not None and partitions[result.group in heldout] > 0:
                    clips.append(result)
                    partitions[result.group in heldout] -= 1
                    progress.update()
            if not any(partitions.values()):
                return clips
    raise RuntimeError(f"OneVoice thiếu mẫu hợp lệ (train, validation): {list(partitions.values())}")


def parquet_samples(path):
    with pq.ParquetFile(path) as parquet:
        names = parquet.schema_arrow.names
        group = next((key for key in ("speaker_id", "client_id", "channel_id") if key in names), None)
        text = next((key for key in ("sentence", "text", "transcript") if key in names), None)
        if group is None:
            raise ValueError("parquet lacks speaker/client/channel metadata")
        columns = ["audio", group] + ([text] if text else [])
        for batch in parquet.iter_batches(batch_size=16, columns=columns):
            for row in batch.to_pylist():
                yield row["audio"]["bytes"], group_id(row[group]), normalize_text(row[text] or "") if text else ""


def request_shard(endpoint, repo, revision, name, target, headers):
    with requests.get(hub_url(endpoint, repo, revision, name), headers=headers,
                      stream=True, timeout=(8, 30)) as response:
        response.raise_for_status()
        with target.open("wb") as output, tqdm(
            total=int(response.headers.get("Content-Length", 0)) or None, desc=Path(name).name,
            unit="B", unit_scale=True, leave=False,
        ) as progress:
            for chunk in bounded_chunks(response, 720 * MIB):
                output.write(chunk)
                progress.update(len(chunk))


def real_sources(args, shard):
    if args.bonafide_parquet:
        yield "local parquet", iter(args.bonafide_parquet)
        return
    for repo, revision, prefix in (
        (VIVOS, VIVOS_REV, "data/"), ("mozilla-foundation/common_voice_17_0", "main", "vi/"),
        ("capleaf/viVoice", "main", "data/"),
    ):
        for endpoint in dict.fromkeys((HUB, args.fallback_hub)):
            def shards(endpoint=endpoint, repo=repo, revision=revision, prefix=prefix):
                info_url = f"{endpoint}/api/datasets/{repo}/revision/{revision}"
                if endpoint == HUB:
                    headers = {"Authorization": f"Bearer {args.hf_token}"} if args.hf_token else {}
                else:
                    headers = {}
                response = requests.get(info_url, headers=headers, timeout=(8, 15))
                response.raise_for_status()
                files = [item["rfilename"] for item in response.json()["siblings"]
                         if item["rfilename"].startswith(prefix) and item["rfilename"].endswith(".parquet")]
                if not files:
                    raise ValueError("no suitable parquet shards in dataset")
                for name in files:
                    request_shard(endpoint, repo, revision, name, shard, headers)
                    try:
                        yield shard
                    finally:
                        shard.unlink(missing_ok=True)

            yield f"{repo}@{revision} ({urlparse(endpoint).netloc})", shards()


def fetch_real(args, folder, heldout, agent_groups, references, train_count, valid_count):
    for source, paths in real_sources(args, folder / "shard.parquet"):
        quotas = {False: train_count, True: valid_count}
        counts = Counter()
        clips = []
        seen = set()
        source_heldout = set(heldout)
        try:
            with tqdm(total=train_count + valid_count, desc="Tải giọng thật", unit="clip") as progress:
                for path in paths:
                    for data, group, transcript in parquet_samples(path):
                        if not data or not group or transcript in references or counts[group] >= max(12, args.samples // 28):
                            continue
                        if group not in agent_groups and hashlib.sha256(group.encode()).digest()[0] < 51:
                            source_heldout.add(group)
                        validation = group in source_heldout
                        if quotas[validation] == 0:
                            continue
                        digest = hashlib.sha256(data).digest()
                        if digest in seen:
                            continue
                        seen.add(digest)
                        try:
                            clip = store_clip(data, folder, len(clips), 0, group)
                        except subprocess.SubprocessError:
                            continue
                        if clip is not None:
                            clips.append(clip)
                            counts[group] += 1
                            quotas[validation] -= 1
                            progress.update()
                        if not any(quotas.values()):
                            return clips, source_heldout, source
            raise ValueError(f"not enough valid samples (train, validation): {list(quotas.values())}")
        except (OSError, ValueError) as error:
            tqdm.write(f"Bỏ qua {source}: {error}")
            for clip in clips:
                clip.path.unlink()
        finally:
            if hasattr(paths, "close"):
                paths.close()
    raise RuntimeError("Không tìm được đủ giọng thật. Có thể cung cấp các shard qua --bonafide-parquet.")


def codec_roundtrip(samples, profile, rng):
    codec, bitrate, phone = profile
    level = np.sqrt(np.mean(samples ** 2))
    snr = rng.uniform(24, 36)
    noisy = (samples + rng.normal(0, level * 10 ** (-snr / 20), len(samples))).astype("<f4")
    rate = SAMPLE_RATE
    if phone:
        rate = 8000
        noisy = resample_poly(noisy, 1, 2).astype("<f4")
    encoder, container = ("aac", "adts") if codec == "AAC" else ("libmp3lame", "mp3")
    compressed = ffmpeg(noisy.tobytes(), "-f", "f32le", "-ar", str(rate), "-ac", "1",
                        "-i", "pipe:0", "-c:a", encoder, "-b:a", f"{bitrate}k", "-f", container)
    return decode(compressed)[:len(samples)]


PROFILES = (("AAC", 32, False), ("AAC", 64, False), ("MP3", 32, False),
            ("MP3", 64, False), ("AAC", 32, True), ("MP3", 32, True))


def fixture_clips(count, folder):
    for label, names in enumerate(FIXTURES):
        raw = [(name, decode(ROOT / "tests" / name)) for name in names]
        if any(speech(samples).speech_samples < SAMPLE_RATE for _, samples in raw):
            raise ValueError("a local fixture has less than one second of usable speech")
        for index in range(count):
            name, samples = raw[index % len(raw)]
            path = folder / f"fixture-{label}-{index}.npy"
            # Vary gain and start position before the common codec split.
            offset = min(index * 480, max(0, len(samples) - 2 * SAMPLE_RATE))
            gain = 0.70 + 0.29 * (index + 1) / count
            np.save(path, samples[offset:] * np.float32(gain), allow_pickle=False)
            yield Clip(path, label, name)


def match_spoof_durations(clips, rng):
    """Crop calls to the human-clip duration distribution within each split."""
    real_lengths = [len(np.load(clip.path, mmap_mode="r", allow_pickle=False))
                    for clip in clips if clip.label == 0]
    spoof = [clip for clip in clips if clip.label == 1]
    for clip, length in zip(spoof, rng.permutation(real_lengths)):
        samples = np.load(clip.path, allow_pickle=False)
        if len(samples) <= length:
            continue
        # Try the opening and two later offsets, then keep the closest crop with speech.
        offsets = [int(rng.integers(0, len(samples) - length + 1)) for _ in range(2)] + [0]
        for offset in offsets:
            cropped = samples[offset:offset + length]
            if speech(cropped).speech_samples >= SAMPLE_RATE:
                np.save(clip.path, cropped, allow_pickle=False)
                break


def extract(clips, profiles, extractor, encoder, args, device, rng, description):
    vectors = []
    with torch.no_grad(), tqdm(total=len(clips), desc=description, unit="clip") as progress:
        for start in range(0, len(clips), args.batch_size):
            batch = []
            for clip, profile in zip(clips[start:start + args.batch_size], profiles[start:start + args.batch_size]):
                samples = np.load(clip.path, allow_pickle=False)
                if profile is not None:
                    samples = codec_roundtrip(samples, profile, rng)
                prepared = speech(samples)
                if not len(prepared.samples):
                    raise ValueError(f"Không còn giọng nói sau augmentation: {clip.path.name}")
                batch.append(prepared.samples)
            features = extractor(batch, sampling_rate=SAMPLE_RATE, return_tensors="pt").input_features
            hidden = encoder(features.to(device=device, dtype=encoder.dtype)).last_hidden_state
            vectors.extend(_pool_whisper(hidden, [len(samples) for samples in batch]).cpu().numpy())
            progress.update(len(batch))
            if device.type == "cuda":
                progress.set_postfix(vram_MiB=round(torch.cuda.max_memory_allocated() / MIB))
    return np.asarray(vectors)


def train(args, train_clips, valid_clips, source, revision, rng):
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    checkpoint = _verified_checkpoint(WHISPER, {"model.safetensors", "config.json", "preprocessor_config.json"})
    extractor = WhisperFeatureExtractor.from_pretrained(checkpoint, local_files_only=True)
    encoder = WhisperForConditionalGeneration.from_pretrained(
        checkpoint, local_files_only=True, use_safetensors=True,
    ).get_encoder().requires_grad_(False).eval()
    encoder.to(device=device, dtype=torch.float16 if device.type == "cuda" else torch.float32)
    print(f"Whisper offline {revision} trên {device}, batch={args.batch_size}", flush=True)

    labels = np.array([clip.label for clip in train_clips])
    groups = np.array([clip.group for clip in train_clips])
    profiles = [None] * len(train_clips)
    # Exactly half per class, with every channel profile represented in both classes.
    for label in (0, 1):
        indices = rng.permutation(np.flatnonzero(labels == label))
        for index, sample_index in enumerate(indices[:len(indices) // 2]):
            profiles[sample_index] = PROFILES[index % len(PROFILES)]
    X = extract(train_clips, profiles, extractor, encoder, args, device, rng, "Whisper train")
    labels_valid = [clip.label for clip in valid_clips]
    clean = extract(valid_clips, [None] * len(valid_clips), extractor, encoder, args, device, rng,
                    "Whisper validation gốc")
    validation_profiles = [None] * len(valid_clips)
    for label in (0, 1):
        indices = rng.permutation(np.flatnonzero(np.asarray(labels_valid) == label))
        for idx, sample_index in enumerate(indices):
            validation_profiles[sample_index] = PROFILES[idx % len(PROFILES)]
    compressed = extract(valid_clips, validation_profiles, extractor, encoder, args, device, rng,
                         "Whisper validation codec")

    estimator = make_pipeline(StandardScaler(), LogisticRegression(C=0.05, max_iter=700))
    cv = StratifiedGroupKFold(n_splits=3, shuffle=True, random_state=args.seed)
    splits = list(cv.split(X, labels, groups))
    if any(len(np.unique(labels[part])) != 2 for fold in splits for part in fold):
        raise ValueError("Không đủ nhóm của cả hai lớp cho calibration")
    weights, offsets = [], []
    # Each calibration fold fits a scaler and linear head on disjoint recordings.
    with threadpool_limits(limits=2):
        for fold in tqdm(splits, desc="Huấn luyện LogisticRegression + calibration", unit="fold"):
            calibrated = CalibratedClassifierCV(estimator, cv=[fold], method="sigmoid", ensemble=True)
            calibrated.fit(X, labels)
            member = calibrated.calibrated_classifiers_[0]
            scaler, classifier = member.estimator.steps
            sigmoid = member.calibrators[0]
            raw_weight = classifier[1].coef_[0] / scaler[1].scale_
            raw_offset = classifier[1].intercept_[0] - raw_weight @ scaler[1].mean_
            weights.append(-sigmoid.a_ * raw_weight)
            offsets.append(-sigmoid.a_ * raw_offset - sigmoid.b_)
            exported = 1 / (1 + np.exp(-np.clip(clean @ weights[-1] + offsets[-1], -700, 700)))
            np.testing.assert_allclose(exported, member.predict_proba(clean)[:, 1], atol=1e-6)
    artifact = {
        "format": VI_PROBE_FORMAT, "encoder_revision": revision,
        "weights": np.asarray(weights), "offsets": np.asarray(offsets),
    }
    report = {
        "bonafide_source": source, "spoof_source": f"{ONEVOICE}@{ONEVOICE_REV}", "seed": args.seed,
        "train": dict(Counter(clip.label for clip in train_clips)),
        "validation": dict(Counter(labels_valid)), "codec_train_count": sum(p is not None for p in profiles),
        "groups_train": len(set(groups)), "groups_validation": len({clip.group for clip in valid_clips}),
        "device": str(device),
    }
    if device.type == "cuda":
        report["cuda_peak_allocated_bytes"] = torch.cuda.max_memory_allocated()
    for name, features in (("original", clean), ("codec", compressed)):
        logits = features @ artifact["weights"].T + artifact["offsets"]
        probability = (1 / (1 + np.exp(-np.clip(logits, -700, 700)))).mean(axis=1)
        predictions = probability >= 0.50
        report[name] = {
            "accuracy": accuracy_score(labels_valid, predictions), "f1": f1_score(labels_valid, predictions),
            "roc_auc": roc_auc_score(labels_valid, probability),
            "false_positive_rate": float(predictions[np.asarray(labels_valid) == 0].mean()),
        }
    artifact["report"] = report
    return artifact


def save(artifact, output, update_manifest):
    output.parent.mkdir(exist_ok=True, parents=True)
    with TemporaryDirectory(dir=output.parent) as directory:
        candidate = Path(directory) / output.name
        joblib.dump(artifact, candidate, compress=3)
        if candidate.stat().st_size >= 2_000_000:
            raise ValueError("probe exceeds 2 MB")
        digest = hashlib.sha256(candidate.read_bytes()).hexdigest()
        candidate.replace(output)
    if update_manifest:
        with TemporaryDirectory(dir=MANIFEST.parent) as directory:
            candidate = Path(directory) / MANIFEST.name
            manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
            manifest[VI_PROBE] = {
                "format": VI_PROBE_FORMAT, "encoder_revision": artifact["encoder_revision"], "sha256": digest,
            }
            candidate.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
            candidate.replace(MANIFEST)
    print(json.dumps({**artifact["report"], "artifact_bytes": output.stat().st_size,
                      "sha256": digest, "output": str(output)}, ensure_ascii=False, indent=2), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--samples", type=int, default=900, help="total clips per class")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--batch-size", type=int)
    parser.add_argument("--cpu-threads", type=int, default=4)
    parser.add_argument("--download-workers", type=int, default=12)
    parser.add_argument("--fallback-hub", default="https://cdn-avatars.qwak.ai",
                        help="alternate public Hub endpoint")
    parser.add_argument("--onevoice-dir", type=Path, help="local OneVoice snapshot with metadata.csv and audio/")
    parser.add_argument("--bonafide-parquet", type=Path, nargs="+", help="local bonafide parquet shards")
    parser.add_argument("--output", type=Path, default=CHECKPOINTS / VI_PROBE)
    args = parser.parse_args()
    if args.samples < 40 or args.cpu_threads < 1 or args.download_workers < 1:
        parser.error("need at least 40 samples per class and positive worker counts")
    args.batch_size = args.batch_size if args.batch_size is not None else (2 if torch.cuda.is_available() else 4)
    if args.batch_size < 1:
        parser.error("--batch-size must be positive")
    if not shutil.which("ffmpeg"):
        parser.error("ffmpeg is required")
    args.hf_token = get_token()
    torch.set_num_threads(args.cpu_threads)
    torch.set_num_interop_threads(1)
    revision = json.loads(MANIFEST.read_text(encoding="utf-8"))[WHISPER]["revision"]
    rng = np.random.default_rng(args.seed)
    sampler = random.Random(args.seed)
    valid_count = round(args.samples * 0.20)
    fixture_count = min(12, (args.samples - valid_count) // 8)
    train_count = args.samples - valid_count - fixture_count

    # The deterministic split groups both VIVOS and OneVoice by the VIVOS agent ID.
    endpoint, calls, references = read_onevoice(args)
    agents = sorted({agent for _, agent in calls})
    sampler.shuffle(agents)
    heldout = set(agents[:max(1, round(len(agents) * 0.22))])
    sampler.shuffle(calls)
    # Exclusive creation avoids deleting a different run's cache.
    CACHE.mkdir(mode=0o700, exist_ok=False)
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            spoof_job = pool.submit(fetch_spoof, calls, endpoint, args, CACHE, heldout, train_count, valid_count)
            real, heldout, source = fetch_real(args, CACHE, heldout, set(agents), references, train_count, valid_count)
            clips = real + spoof_job.result()
        training = [clip for clip in clips if clip.group not in heldout]
        validation = [clip for clip in clips if clip.group in heldout]
        for split in (training, validation):
            match_spoof_durations(split, rng)
        training.extend(fixture_clips(fixture_count, CACHE))
        sampler.shuffle(training)
        assert not {clip.group for clip in training}.intersection(clip.group for clip in validation)
        artifact = train(args, training, validation, source, revision, rng)
        save(artifact, args.output, args.output.resolve() == CHECKPOINTS / VI_PROBE)
    finally:
        shutil.rmtree(CACHE)


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError, ValueError) as error:
        sys.exit(f"Huấn luyện thất bại: {error}")
