"""Measure CPU classification of two JPEG frames using a pinned Hugging Face model."""

import argparse
import base64
import json
import sys
from dataclasses import dataclass
from hashlib import file_digest
from io import BytesIO
from pathlib import Path
from statistics import mean
from tempfile import TemporaryDirectory
from time import perf_counter
from urllib.parse import urlencode
from urllib.request import urlopen

import torch
from huggingface_hub import snapshot_download
from PIL import Image
from transformers import AutoImageProcessor, AutoModelForImageClassification


MODELS_DIR = Path(__file__).resolve().parent
ROOT = MODELS_DIR.parent
sys.path.insert(0, str(ROOT / "backend"))
from src.media import check_media  # noqa: E402


@dataclass(frozen=True)
class Candidate:
    repo_id: str
    revision: str
    labels: dict[int, str]
    sha256: dict[str, str]

    @property
    def checkpoint(self):
        return MODELS_DIR / "checkpoints" / self.repo_id / self.revision


CANDIDATES = {
    "dima806": Candidate(
        repo_id="dima806/deepfake_vs_real_image_detection",
        revision="29e4cf9efc543845610045f6ba7e88e5cf9d9301",
        labels={0: "Real", 1: "Fake"},
        sha256={
            "config.json": "11bf93504ca2fed8f285127f407b235739873a85d4ec182939a6f8faebb62d3d",
            "preprocessor_config.json": "a34861a24e781942424ad790b82bc99348404a2e64ea882de88c40905851698d",
            "model.safetensors": "b38e7d3de2be44b224cb4cffe881a0c4b75f7283c5d4a2017fbadd58bd41fdef",
        },
    ),
    "prithiv": Candidate(
        repo_id="prithivMLmods/Deep-Fake-Detector-v2-Model",
        revision="c67048e784ca5784020428ae2aa206c3a4d4ea7d",
        labels={0: "Realism", 1: "Deepfake"},
        sha256={
            "config.json": "b2a87a8b9c4fedab5ba35c3cd4cb3b3ba927c595c356a4897c7bd7713ea25565",
            "preprocessor_config.json": "445c77049d082004aa07593344d5e1f521f1198228bf586196f70ce7ae021414",
            "model.safetensors": "88ac0939285009e3700cfc9b9a0912b14b092d200ef0df86efe4f2cf190ea4de",
        },
    ),
}
SCORE_LABELS = {"Real": "Real", "Fake": "Fake", "Realism": "Real", "Deepfake": "Fake"}


def download_mirror(candidate, missing):
    candidate.checkpoint.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=candidate.checkpoint) as staging:
        for name in missing:
            query = urlencode({"Revision": "master", "FilePath": name})
            url = f"https://modelscope.cn/api/v1/models/{candidate.repo_id}/repo?{query}"
            path = Path(staging) / name
            with urlopen(url, timeout=30) as response, path.open("wb") as output:
                while chunk := response.read(1024 * 1024):
                    output.write(chunk)
            with path.open("rb") as artifact:
                if file_digest(artifact, "sha256").hexdigest() != candidate.sha256[name]:
                    raise ValueError(f"SHA-256 mismatch for {name} from ModelScope")
            path.replace(candidate.checkpoint / name)


def load_model(candidate, offline, source):
    checkpoint = candidate.checkpoint
    missing = [name for name in candidate.sha256 if not (checkpoint / name).is_file()]
    if missing:
        if offline:
            raise FileNotFoundError(f"Missing checkpoint files in {checkpoint}: {', '.join(missing)}")
        if source == "modelscope":
            download_mirror(candidate, missing)
        else:
            snapshot_download(
                repo_id=candidate.repo_id, revision=candidate.revision,
                local_dir=checkpoint, allow_patterns=missing,
            )

    processor = AutoImageProcessor.from_pretrained(checkpoint, use_fast=False, local_files_only=True)
    model = AutoModelForImageClassification.from_pretrained(
        checkpoint, local_files_only=True, use_safetensors=True
    ).to("cpu").eval()
    if model.config.id2label != candidate.labels:
        raise ValueError(f"Unexpected id2label: {model.config.id2label}")
    return processor, model


def decode_frame(payload):
    if not check_media(payload):
        raise ValueError("JPEG frame has insufficient quality")
    # check_media validates and discards the image. Decode the validated frame for inference.
    jpeg = base64.b64decode(payload["frames"][0], validate=True)
    with Image.open(BytesIO(jpeg), formats=["JPEG"]) as image:
        return image.convert("RGB")


@torch.inference_mode()
def classify(model, processor, payload):
    inputs = processor(images=decode_frame(payload), return_tensors="pt")
    probabilities = model(**inputs).logits.softmax(dim=-1)[0]
    return {
        SCORE_LABELS[label]: probabilities[index].item()
        for index, label in model.config.id2label.items()
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", choices=tuple(CANDIDATES), default="dima806")
    parser.add_argument("--real", type=Path, default=ROOT / "data" / "benchmark-real.jpg")
    parser.add_argument("--fake", type=Path, default=ROOT / "data" / "benchmark-fake.jpg")
    parser.add_argument("--threads", type=int, default=4, help="PyTorch CPU threads")
    parser.add_argument("--warmup", type=int, default=3, help="Warmup passes per sample")
    parser.add_argument("--runs", type=int, default=15, help="Timed passes per sample")
    parser.add_argument(
        "--source",
        choices=("huggingface", "modelscope"),
        default="huggingface",
        help="Download source when checkpoint files are missing",
    )
    parser.add_argument("--offline", action="store_true", help="Require a complete local checkpoint")
    args = parser.parse_args()
    if args.threads < 1 or args.runs < 1 or args.warmup < 0:
        parser.error("threads and runs must be positive, and warmup must be nonnegative")

    payloads = {}
    for label, path in (("Real", args.real), ("Fake", args.fake)):
        try:
            frame = base64.b64encode(path.read_bytes()).decode("ascii")
            payload = {"media_type": "image", "frames": [frame]}
            decode_frame(payload)
        except (OSError, ValueError) as exc:
            parser.error(f"{path}: {exc}")
        payloads[label] = payload

    torch.set_num_threads(args.threads)
    candidate = CANDIDATES[args.model]
    processor, model = load_model(candidate, args.offline, args.source)
    results = []
    for expected, payload in payloads.items():
        for _ in range(args.warmup):
            classify(model, processor, payload)
        times = []
        for _ in range(args.runs):
            start = perf_counter()
            scores = classify(model, processor, payload)
            times.append((perf_counter() - start) * 1000)
        results.append({
            "expected": expected,
            "predicted": max(scores, key=scores.__getitem__),
            "scores": scores,
            "mean_ms_per_frame": mean(times),
        })

    print(json.dumps({
        "model": candidate.repo_id,
        "revision": candidate.revision,
        "checkpoint": str(candidate.checkpoint),
        "id2label": model.config.id2label,
        "device": "cpu",
        "torch": torch.__version__,
        "cpu_threads": args.threads,
        "warmup_per_sample": args.warmup,
        "runs_per_sample": args.runs,
        "samples": results,
        "mean_ms_per_frame": mean(sample["mean_ms_per_frame"] for sample in results),
    }, indent=2))


if __name__ == "__main__":
    main()
