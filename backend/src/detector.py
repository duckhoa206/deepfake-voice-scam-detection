"""Expose the active detector as a per-frame fake probability."""

from functools import cache
from math import isfinite
from os import getenv
from pathlib import Path
from threading import Lock

from PIL import Image

from src.timing import measure


MODEL_ROOT = Path(__file__).resolve().parents[2] / "models"
CHECKPOINTS = Path(getenv("FACE_CHECKPOINT_ROOT", MODEL_ROOT / "checkpoints"))
B0_SPRINT = "b0-sprint"
CHECKPOINT = (
    CHECKPOINTS
    / "dima806"
    / "deepfake_vs_real_image_detection"
    / "29e4cf9efc543845610045f6ba7e88e5cf9d9301"
)
REQUIRED_FILES = ("config.json", "preprocessor_config.json", "model.safetensors")
LOAD_LOCK = Lock()


def face_model_name():
    return getenv("FACE_MODEL", "xception")


@cache
def _load_detector():
    face_model = face_model_name()
    if face_model == B0_SPRINT:
        from src.b0_sprint import load_detector

        checkpoint = MODEL_ROOT / "artifacts/rtfs-sprint/b0-rtfs-sprint.pth"
        return load_detector(checkpoint, CHECKPOINTS / "yunet/face_detection_yunet_2023mar.onnx")
    if face_model == "xception":
        from src.xception import load_detector

        return load_detector(CHECKPOINTS, padding=float(getenv("FACE_PADDING", "0")))
    if face_model != "dima806":
        raise ValueError(f"Unknown FACE_MODEL: {face_model}")

    face_input = getenv("FACE_INPUT", "full_frame")
    if face_input not in ("full_frame", "face_crop"):
        raise ValueError(f"Unknown FACE_INPUT: {face_input}")
    cropper = None
    if face_input == "face_crop":
        from src.face_crop import YuNetFaceCropper

        cropper = YuNetFaceCropper(
            CHECKPOINTS / "yunet/face_detection_yunet_2023mar.onnx",
            padding=float(getenv("FACE_PADDING", "0.15")),
        )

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

    def predict(image, timings=None):
        if cropper is not None:
            with measure(timings, "face_detect"):
                image = cropper.crop(image)
            if image is None:
                return None
        with torch.inference_mode():
            with measure(timings, "face_prepare"):
                inputs = processor(images=image.convert("RGB"), return_tensors="pt")
            with measure(timings, "face_infer"):
                return model(**inputs).logits.softmax(dim=-1)[0, 1].item()

    return predict


def predict_frame(pil_image: Image.Image, *, timings=None) -> float | None:
    """Return P(Fake), or None if the active detector can't use the frame."""
    # cache alone allows duplicate loads on concurrent first requests.
    with LOAD_LOCK:
        predict = _load_detector()

    score = predict(pil_image, timings)
    if score is not None and (not isfinite(score) or not 0.0 <= score <= 1.0):
        raise ValueError(f"Invalid fake probability: {score}")
    return score
