"""Expose the active detector as a per-frame fake probability."""

from functools import cache
from math import isfinite
from pathlib import Path
from threading import Lock

from PIL import Image


CHECKPOINT = (
    Path(__file__).resolve().parents[2]
    / "models"
    / "checkpoints"
    / "dima806"
    / "deepfake_vs_real_image_detection"
    / "29e4cf9efc543845610045f6ba7e88e5cf9d9301"
)
REQUIRED_FILES = ("config.json", "preprocessor_config.json", "model.safetensors")
LOAD_LOCK = Lock()


@cache
def _load_detector():
    for name in REQUIRED_FILES:
        if not (CHECKPOINT / name).is_file():
            raise FileNotFoundError(CHECKPOINT / name)

    import torch
    from transformers import AutoImageProcessor, AutoModelForImageClassification

    processor = AutoImageProcessor.from_pretrained(
        CHECKPOINT, use_fast=False, local_files_only=True
    )
    model = AutoModelForImageClassification.from_pretrained(
        CHECKPOINT, local_files_only=True, use_safetensors=True
    ).to("cpu").eval()
    if model.config.id2label != {0: "Real", 1: "Fake"}:
        raise ValueError(f"Unexpected id2label: {model.config.id2label}")
    return torch.inference_mode, processor, model


def predict_frame(pil_image: Image.Image) -> float:
    """Return P(Fake) for one image using the cached CPU detector."""
    # cache alone allows duplicate loads on concurrent first requests.
    with LOAD_LOCK:
        inference_mode, processor, model = _load_detector()

    with inference_mode():
        inputs = processor(images=pil_image.convert("RGB"), return_tensors="pt")
        score = model(**inputs).logits.softmax(dim=-1)[0, 1].item()

    if not isfinite(score) or not 0.0 <= score <= 1.0:
        raise ValueError(f"Invalid fake probability: {score}")
    return score
