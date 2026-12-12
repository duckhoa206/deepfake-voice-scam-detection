"""Expose the active detector as a per-frame fake probability."""

from functools import cache
from math import isfinite
from os import getenv
from pathlib import Path
from threading import Lock

from PIL import Image


CHECKPOINTS = Path(__file__).resolve().parents[2] / "models" / "checkpoints"
CHECKPOINT = (
    CHECKPOINTS
    / "dima806"
    / "deepfake_vs_real_image_detection"
    / "29e4cf9efc543845610045f6ba7e88e5cf9d9301"
)
REQUIRED_FILES = ("config.json", "preprocessor_config.json", "model.safetensors")
LOAD_LOCK = Lock()


@cache
def _load_detector():
    face_model = getenv("FACE_MODEL", "dima806")
    if face_model == "xception":
        from src.xception import load_detector

        return load_detector(CHECKPOINTS)
    if face_model != "dima806":
        raise ValueError(f"Unknown FACE_MODEL: {face_model}")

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

    def predict(image):
        with torch.inference_mode():
            inputs = processor(images=image.convert("RGB"), return_tensors="pt")
            return model(**inputs).logits.softmax(dim=-1)[0, 1].item()

    return predict


def predict_frame(pil_image: Image.Image) -> float | None:
    """Return P(Fake), or None if the active detector can't use the frame."""
    # cache alone allows duplicate loads on concurrent first requests.
    with LOAD_LOCK:
        predict = _load_detector()

    score = predict(pil_image)
    if score is not None and (not isfinite(score) or not 0.0 <= score <= 1.0):
        raise ValueError(f"Invalid fake probability: {score}")
    return score
