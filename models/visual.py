"""Offline visual baseline for the dima806 ViT checkpoint."""

import math
from pathlib import Path
from threading import Lock
from typing import Literal

from PIL import Image, ImageOps
from safetensors import SafetensorError


class ModelUnavailableError(RuntimeError):
    """The visual model or face detector could not be initialized."""


class FaceCropError(ValueError):
    """The frame has no single face to score in crop mode."""

    def __init__(self, reason: Literal["no_face", "multiple_faces"]) -> None:
        super().__init__(reason)
        self.reason = reason


class VisualDetector:
    """Load a local checkpoint once, then score PIL images in one input mode."""

    def __init__(
        self,
        checkpoint_dir: str | Path,
        *,
        mode: Literal["full_frame", "face_crop"] = "full_frame",
        device: str = "cpu",
    ) -> None:
        if mode not in ("full_frame", "face_crop"):
            raise ValueError(f"Unsupported visual input mode: {mode}")

        checkpoint = Path(checkpoint_dir)
        for filename in ("config.json", "preprocessor_config.json", "model.safetensors"):
            if not (checkpoint / filename).is_file():
                raise ModelUnavailableError(f"Missing checkpoint file: {checkpoint / filename}")

        try:
            import torch
            from transformers import AutoImageProcessor, AutoModelForImageClassification

            self._device = torch.device(device)
            if self._device.type not in ("cpu", "cuda"):
                raise ValueError(f"Unsupported visual device: {self._device}")
            if self._device.type == "cuda" and not torch.cuda.is_available():
                raise ValueError("CUDA is unavailable in the current PyTorch runtime")
            self._processor = AutoImageProcessor.from_pretrained(
                checkpoint, local_files_only=True, trust_remote_code=False, use_fast=False
            )
            model, loading_info = AutoModelForImageClassification.from_pretrained(
                checkpoint,
                local_files_only=True,
                trust_remote_code=False,
                use_safetensors=True,
                output_loading_info=True,
            )
            if loading_info["missing_keys"] or loading_info["mismatched_keys"]:
                raise ValueError("Incomplete model weights")
            labels = model.config.id2label
            if not isinstance(labels, dict) or labels.keys() != {0, 1}:
                raise ValueError("Expected two classifier labels at indices 0 and 1")
            if not all(isinstance(label, str) for label in labels.values()):
                raise ValueError("Classifier labels must be strings")
            labels = {index: label.strip().casefold() for index, label in labels.items()}
            if set(labels.values()) != {"real", "fake"}:
                raise ValueError(f"Expected Real and Fake classifier labels, got {labels}")
            self._fake_index = next(index for index, label in labels.items() if label == "fake")
            self._model = model.to(self._device).eval()
        except (AttributeError, ImportError, OSError, RuntimeError, TypeError, ValueError, SafetensorError) as error:
            raise ModelUnavailableError(f"Cannot load visual model from {checkpoint}") from error

        self._torch = torch
        self._face_cropper = _FaceCropper() if mode == "face_crop" else None

    def predict(self, pil_image: Image.Image) -> float:
        """Return the Fake softmax score, raising FaceCropError on unusable crops."""
        if pil_image.width == 0 or pil_image.height == 0:
            raise ValueError("Image dimensions must be positive")
        image = ImageOps.exif_transpose(pil_image).convert("RGB")
        if self._face_cropper is not None:
            image = self._face_cropper.crop(image)

        inputs = self._processor(images=image, return_tensors="pt").to(self._device)
        with self._torch.inference_mode():
            logits = self._model(**inputs).logits
            if logits.shape != (1, 2):
                raise RuntimeError(f"Expected two logits for one image, got {tuple(logits.shape)}")
            score = float(logits.softmax(dim=-1)[0, self._fake_index].item())
        if not math.isfinite(score):
            raise RuntimeError("Visual model returned a non-finite score")
        return score


class _FaceCropper:
    def __init__(self) -> None:
        try:
            import cv2
            import numpy as np
        except ImportError as error:
            raise ModelUnavailableError("Cannot import the OpenCV face detector") from error

        cascade_path = Path(cv2.data.haarcascades) / "haarcascade_frontalface_default.xml"
        try:
            self._cascade = cv2.CascadeClassifier(str(cascade_path))
        except (cv2.error, SystemError) as error:
            raise ModelUnavailableError(f"Cannot load face cascade: {cascade_path}") from error
        if self._cascade.empty():
            raise ModelUnavailableError(f"Cannot load face cascade: {cascade_path}")
        self._array = np.asarray
        self._lock = Lock()

    def crop(self, image: Image.Image) -> Image.Image:
        gray = self._array(image.convert("L"))
        # A shared OpenCV classifier reuses mutable detection buffers.
        with self._lock:
            faces = self._cascade.detectMultiScale(
                gray, scaleFactor=1.1, minNeighbors=5, minSize=(30, 30)
            )
        if len(faces) == 0:
            raise FaceCropError("no_face")
        if len(faces) > 1:
            raise FaceCropError("multiple_faces")

        x, y, width, height = map(int, faces[0])
        pad_x, pad_y = round(width * 0.2), round(height * 0.2)
        return image.crop((
            max(0, x - pad_x),
            max(0, y - pad_y),
            min(image.width, x + width + pad_x),
            min(image.height, y + height + pad_y),
        ))
