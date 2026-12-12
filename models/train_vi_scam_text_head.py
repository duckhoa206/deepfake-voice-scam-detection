#!/usr/bin/env python3
"""Train the Vietnamese scam intent probe using the local multilingual E5 checkpoint."""

import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import csv
from dataclasses import dataclass
import hashlib
from itertools import islice
import json
from pathlib import Path
import re
import sys
from time import perf_counter
from tempfile import NamedTemporaryFile
import unicodedata

import joblib
import numpy as np
import requests
from scipy.optimize import minimize
from scipy.special import expit, logit
from scipy.sparse.csgraph import connected_components
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, average_precision_score, f1_score, precision_score
from sklearn.metrics import precision_recall_curve, recall_score, roc_auc_score
from sklearn.model_selection import StratifiedGroupKFold, StratifiedKFold
from threadpoolctl import threadpool_limits
from tqdm import tqdm

MODELS_DIR = Path(__file__).resolve().parent
P0_DEV_PATH = MODELS_DIR / "vi_scam_v3_p0_dev.tsv"
sys.path.insert(0, str(MODELS_DIR.parent / "backend"))
from src import voice_detector as voice

SMS_PATH = "/datasets/trannguyenthaituan/vietnamese_sms_dataset/raw/a90e2bd/full_dataset.csv"
SMS_URLS = (
    f"https://huggingface.co{SMS_PATH}",
    f"https://cdn-avatars.qwak.ai{SMS_PATH}",
)
VIVOS_URL = "https://s3.amazonaws.com/datasets.huggingface.co/vivos/train/prompts.txt"
SEED = 42
CURATED = "hội thoại biên soạn"
SMS = "SMS Hugging Face"
VIVOS = "VIVOS"

_PRIVATE = re.compile(
    r"https?://\S+|www\.\S+|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:vn|com|net|org|vip|top|xyz)(?:/\S*)?"
    r"|\[[a-z_]+\]", re.IGNORECASE,
)
# The source label 1 includes general spam. Keep rows with a plausible fraud request.
_FRAUD_CUE = re.compile(
    r"\b(?:otp|ma xac thuc|mat khau|khoa tai khoan|phong toa|xac minh|dang nhap|"
    r"cap nhat (?:thong tin|sinh trac hoc)|chuyen khoan|chuyen tien|nop phi|dong coc|"
    r"viec nhe luong cao|lam nhiem vu|bao lo|cam ket loi nhuan|lai suat cao|lenh bat|rua tien)\b",
)


@dataclass(frozen=True)
class Example:
    text: str
    topic: str
    source: str

    @property
    def label(self) -> int:
        return int(self.topic != "normal")


def fold(text: str) -> str:
    decomposed = unicodedata.normalize("NFD", text).replace("đ", "d")
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch))


def transcript(text: str) -> str:
    text = unicodedata.normalize("NFC", text)
    return " ".join(word for word in voice._SEMANTIC_TOKEN.findall(text) if word[0].isalnum() or word == ",")


def curated_examples():
    train, validation = [], []
    with (MODELS_DIR / "vi_scam_text_examples.tsv").open(encoding="utf-8") as file:
        for row in csv.DictReader(file, delimiter="\t"):
            split = {"train": train, "validation": validation}[row["split"]]
            split.append(Example(row["text"], row["topic"], CURATED))
    for split in (train, validation):
        if {row.topic for row in split} != {*voice.SCAM_TEXT_TOPICS, "normal"}:
            raise ValueError("curated split is missing scam topics or normal")
    return sorted(train, key=lambda row: -row.label), validation


def download(url, parser):
    # Stop streaming once the dataset slice is consumed, including CSV records
    # that span several physical lines.
    with requests.get(url, stream=True, timeout=(3, 3)) as response:
        response.raise_for_status()
        lines = (line.decode("utf-8-sig") for line in response.iter_lines())
        return parser(lines)


def sms_examples(lines) -> list[Example]:
    reader = csv.DictReader(lines)
    if not {"message", "label"} <= set(reader.fieldnames or ()):
        raise ValueError("unsupported SMS schema")
    rows = []
    # Rows are ordered by label in this CSV. Stream to both classes and cap
    # the retained examples instead of taking an all-benign prefix.
    for row in tqdm(islice(reader, 12000), desc="SMS", unit="dòng"):
        label = row["label"].strip()
        text = transcript(_PRIVATE.sub(" ", row["message"]))
        if len(text.split()) < 6:
            continue
        if label == "0":
            rows.append(Example(text, "normal", SMS))
        elif label == "1" and _FRAUD_CUE.search(fold(text.lower())):
            rows.append(Example(text, "scam", SMS))
    if {row.label for row in rows} != {0, 1}:
        raise ValueError("SMS dataset has no usable examples for both classes")
    normal = [row for row in rows if not row.label]
    rng = np.random.default_rng(SEED)
    return [row for row in rows if row.label] + [normal[i] for i in rng.permutation(len(normal))[:384]]


def vivos_examples(lines) -> list[Example]:
    texts = [transcript(line.partition(" ")[2]) for line in tqdm(islice(lines, 400), total=400, desc="VIVOS", unit="dòng")]
    texts = sorted({text for text in texts if 6 <= len(text.split()) <= 35})
    if not texts:
        raise ValueError("no VIVOS transcripts")
    rng = np.random.default_rng(SEED)
    return [Example(texts[i], "normal", VIVOS) for i in rng.permutation(len(texts))[:160]]


def fetch_examples(urls, parser, source: str) -> list[Example]:
    for url in urls:
        try:
            rows = download(url, parser)
        except (requests.RequestException, ValueError, KeyError) as error:
            tqdm.write(f"{source}: {type(error).__name__} ({url})")
        else:
            tqdm.write(f"{source}: {len(rows)} dòng phù hợp ({url})")
            return rows
    tqdm.write(f"{source}: dùng dữ liệu hội thoại biên soạn làm dự phòng.")
    return []


def split_external(rows: list[Example], curated: list[Example]):
    def key(row):
        return " ".join(fold(transcript(row.text).lower()).replace(",", " ").split())

    curated_keys = {key(row) for row in curated}
    unique = {}
    conflicting = set()
    for row in rows:
        normalized = key(row)
        if normalized in curated_keys:
            continue
        previous = unique.setdefault(normalized, row)
        if previous.label != row.label:
            conflicting.add(normalized)
    keys = sorted(unique.keys() - conflicting)
    rows = [unique[normalized] for normalized in keys]
    if not rows:
        return [], []

    # Group template variants after stripping identifiers and accents. Related
    # messages stay together even when their corpus labels disagree.
    features = TfidfVectorizer(analyzer="char", ngram_range=(3, 5), min_df=1).fit_transform(keys)
    similarity = (features @ features.T).tocsr()
    similarity.data[similarity.data < 0.85] = 0
    similarity.eliminate_zeros()
    _, groups = connected_components(similarity, directed=False)
    strata = [f"{row.source}:{row.label}" for row in rows]
    splitter = StratifiedGroupKFold(n_splits=5, shuffle=True, random_state=SEED)
    train, validation = next(splitter.split(keys, strata, groups))
    return [rows[i] for i in train], [rows[i] for i in validation]


def encode(tokenizer, model, texts, batch_size):
    # Bucket by length to avoid padding whole batches to the longest SMS.
    order = sorted(range(len(texts)), key=lambda i: len(texts[i]))
    vectors = np.empty((len(texts), model.config.hidden_size), dtype=np.float32)
    for start in tqdm(range(0, len(order), batch_size), desc="Mã hóa E5", unit="batch"):
        indices = order[start:start + batch_size]
        vectors[indices] = voice._embed(tokenizer, model, [texts[i] for i in indices]).numpy()
    return vectors


def fit_probe(train_x, train_y, topics, reference_anchors):
    count = len(topics)
    sample_weights = np.ones(len(train_y))
    sample_weights[:count] = 4.0
    classifier = LogisticRegression(C=30, class_weight="balanced", max_iter=1000)
    external = np.arange(count, len(train_y))
    features = np.empty((count, len(voice.SCAM_TEXT_TOPICS), 3), dtype=np.float32)
    folds = StratifiedKFold(n_splits=5, shuffle=True, random_state=SEED)
    for anchors, heldout in folds.split(train_x[:count], topics):
        fit = np.concatenate((anchors, external))
        classifier.fit(train_x[fit], train_y[fit], sample_weight=sample_weights[fit])
        anchor_topics = tuple(topics[i] for i in anchors)
        features[heldout] = voice._intent_features(
            train_x[heldout], train_x[anchors], voice._intent_centroids(train_x[anchors], anchor_topics),
            anchor_topics, classifier.coef_[0], classifier.intercept_[0],
        )
    calibrations = [
        fit_calibration(features[:, i], np.equal(topics, topic).astype(int))
        for i, topic in enumerate(voice.SCAM_TEXT_TOPICS)
    ]
    weights, offsets = zip(*calibrations)
    classifier.fit(train_x, train_y, sample_weight=sample_weights)
    return voice._TextProbe(
        train_x[:count], reference_anchors, voice._intent_centroids(train_x[:count], topics), topics,
        classifier.coef_[0].astype(np.float32), float(classifier.intercept_[0]),
        np.asarray(weights, dtype=np.float32), np.asarray(offsets, dtype=np.float32),
    )


def fit_calibration(features, labels):
    sample_weights = len(labels) / (2 * np.bincount(labels)[labels])

    def loss(parameters):
        weights, offset = parameters[:-1], parameters[-1]
        logits = features @ weights + offset
        cost = sample_weights @ (np.logaddexp(0, logits) - labels * logits) + weights @ weights / 2
        error = sample_weights * (expit(logits) - labels)
        return cost, np.r_[features.T @ error + weights, error.sum()]

    result = minimize(loss, [0.5, 0.5, 0.5, 0.0], jac=True, method="L-BFGS-B",
                      bounds=[(0, None)] * 3 + [(None, None)])
    if not result.success:
        raise RuntimeError(f"could not calibrate intent ({result.message})")
    weights, offset = result.x[:-1], result.x[-1]
    # Choose the operating point using only out-of-fold predictions.
    logits = features @ weights + offset
    precision, recall, cutoffs = precision_recall_curve(labels, logits)
    f_half = 1.25 * precision[:-1] * recall[:-1] / np.maximum(0.25 * precision[:-1] + recall[:-1], 1e-12)
    return weights, offset + logit(voice.SCAM_TEXT_HIGH) - cutoffs[f_half.argmax()]


def measures(labels, probabilities, threshold):
    predictions = probabilities >= threshold
    result = {
        "size": len(labels),
        "scam": int(labels.sum()),
        "accuracy": accuracy_score(labels, predictions),
    }
    if len(set(labels)) == 2:
        result.update(
            precision=precision_score(labels, predictions, zero_division=0),
            recall=recall_score(labels, predictions, zero_division=0),
            f1=f1_score(labels, predictions, zero_division=0),
            roc_auc=roc_auc_score(labels, probabilities),
            average_precision=average_precision_score(labels, probabilities),
        )
    return result


def report(rows, labels, probabilities, hybrid_scores):
    metrics = {"probe_all": measures(labels, probabilities, 0.50)}
    for source in (SMS, VIVOS, CURATED):
        mask = np.array([row.source == source for row in rows])
        if mask.any():
            metrics[f"probe_{source}"] = measures(labels[mask], probabilities[mask], 0.50)
    mask = np.array([row.source == CURATED for row in rows])
    metrics["hybrid_heldout_dialogue"] = measures(labels[mask], hybrid_scores[mask], voice.SCAM_TEXT_HIGH)
    print(f"{'Validation':<28} {'N':>5} {'Scam':>5} {'Acc':>7} {'Prec':>7} {'Recall':>7} {'F1':>7} {'ROC AUC':>8} {'AP':>7}")
    for name, values in metrics.items():
        scores = " ".join(f"{values[key]:7.3f}" if key in values else f"{'—':>7}" for key in
                          ("accuracy", "precision", "recall", "f1", "roc_auc", "average_precision"))
        print(f"{name:<28} {values['size']:5} {values['scam']:5} {scores}")
    return metrics


def save(output, artifact):
    output.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=output.parent, delete=False) as file:
        temporary = Path(file.name)
    try:
        joblib.dump(artifact, temporary, compress=3)
        if temporary.stat().st_size >= 1_000_000:
            raise ValueError("text probe exceeds 1 MB")
        digest = hashlib.sha256(temporary.read_bytes()).hexdigest()
        temporary.chmod(0o644)  # The Docker backend loads checkpoints as an unprivileged user.
        temporary.replace(output)
    finally:
        temporary.unlink(missing_ok=True)
    if output.resolve() == (voice.CHECKPOINTS / voice.SCAM_TEXT_PROBE).resolve():
        manifest = json.loads(voice.MANIFEST.read_text(encoding="utf-8"))
        manifest[voice.SCAM_TEXT_PROBE] = {
            "format": voice.SCAM_TEXT_FORMAT,
            "encoder_revision": artifact["encoder_revision"],
            "sha256": digest,
        }
        voice.MANIFEST.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"{output} ({output.stat().st_size:,} bytes, SHA-256 {digest})")


def main():
    import torch

    started = perf_counter()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--offline", action="store_true", help="Chỉ dùng hội thoại biên soạn")
    parser.add_argument("--v3", action="store_true", help="Huấn luyện probe hành vi thử nghiệm trên CUDA")
    parser.add_argument("--batch-size", type=int, default=voice.E5_BATCH_SIZE)
    parser.add_argument("--threads", type=int, default=2)
    parser.add_argument("--output", type=Path, help="Đường dẫn checkpoint, mặc định theo phiên bản")
    args = parser.parse_args()
    if min(args.batch_size, args.threads) < 1:
        parser.error("--batch-size and --threads must be positive")
    torch.set_num_threads(args.threads)
    torch.set_num_interop_threads(1)
    if args.v3:
        from vi_scam_behavior import train

        train(args)
        return
    curated_train, curated_validation = curated_examples()
    external = []
    if not args.offline:
        with ThreadPoolExecutor(max_workers=2) as pool:
            sms = pool.submit(fetch_examples, SMS_URLS, sms_examples, SMS)
            vivos = pool.submit(fetch_examples, (VIVOS_URL,), vivos_examples, VIVOS)
            external = sms.result() + vivos.result()
    train, validation = split_external(external, curated_train + curated_validation)
    train = curated_train + train
    validation = curated_validation + validation
    print("Train:", dict(Counter((row.source, row.label) for row in train)))
    print("Validation:", dict(Counter((row.source, row.label) for row in validation)))
    if torch.cuda.is_available():
        torch.cuda.reset_peak_memory_stats()
    tokenizer, model = voice._load_e5()
    gpu = model.device.type == "cuda"
    device_name = torch.cuda.get_device_name(model.device) if gpu else "CPU"
    print(f"Thiết bị E5: {device_name} ({model.device}); batch_size={args.batch_size}; max_length={voice.E5_MAX_LENGTH}",
          flush=True)
    train_texts = [voice._text_views(transcript(row.text))[1] for row in train]
    validation_views = [view for row in validation for view in voice._text_views(transcript(row.text))]
    vectors = encode(tokenizer, model, train_texts + validation_views + voice._reference_texts(), args.batch_size)
    validation_end = len(train) + len(validation_views)
    train_x, validation_x = vectors[:len(train)], vectors[len(train):validation_end]
    train_y = np.array([row.label for row in train])
    validation_y = np.array([row.label for row in validation])
    topics = tuple(row.topic for row in curated_train)
    with threadpool_limits(limits=args.threads):
        probe = fit_probe(train_x, train_y, topics, vectors[validation_end:])
    probabilities = expit(validation_x[1::2] @ probe.weights + probe.offset)
    semantic_scores = voice._score_dual_view(validation_x, probe).max(axis=1)
    hybrid_scores = []
    for row, semantic in zip(validation, semantic_scores):
        segments = [voice._Segment(row.text, 0, 1)]
        lexical, _ = voice._score_context(segments)
        hybrid_scores.append(max(lexical or 0, semantic if list(voice._semantic_clauses(segments)) else 0))
    metrics = report(validation, validation_y, probabilities, np.asarray(hybrid_scores))
    revision = json.loads(voice.MANIFEST.read_text(encoding="utf-8"))[voice.EMBEDDING]["revision"]
    save(args.output or voice.CHECKPOINTS / voice.SCAM_TEXT_PROBE, {
        "format": voice.SCAM_TEXT_FORMAT,
        "encoder_revision": revision,
        "weights": probe.weights,
        "offset": probe.offset,
        "calibration_weights": probe.calibration_weights,
        "calibration_offsets": probe.calibration_offsets,
        "anchors": probe.anchors,
        "reference_anchors": probe.reference_anchors,
        "topics": probe.topics,
        "training_counts": dict(Counter((row.source, row.label) for row in train)),
        "validation": metrics,
    })
    if gpu:
        allocated = torch.cuda.max_memory_allocated(model.device) / 2**20
        reserved = torch.cuda.max_memory_reserved(model.device) / 2**20
        print(f"VRAM đỉnh khi mã hóa tập huấn luyện: {allocated:.1f} MiB cấp phát, {reserved:.1f} MiB giữ trước")
    print(f"Tổng thời gian: {perf_counter() - started:.2f} s")


if __name__ == "__main__":
    main()
