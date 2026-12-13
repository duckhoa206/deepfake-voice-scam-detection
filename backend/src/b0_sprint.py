"""Run the EfficientNet-B0 RTFS sprint checkpoint on one YuNet face crop."""

from hashlib import file_digest
from os import getenv

import torch
from torch import nn
from torchvision.models import EfficientNet_B0_Weights, efficientnet_b0

from src.face_crop import YuNetFaceCropper
from src.timing import measure


CHECKPOINT_SHA256 = "1567cd346eb7686215d47ac8f05c4d418509b3cb5dcecde8bafddaf8946ae8b9"


def load_detector(checkpoint, yunet_checkpoint):
    device_name = getenv("FACE_DEVICE", "auto")
    if device_name not in ("auto", "cpu", "cuda"):
        raise ValueError(f"Unknown FACE_DEVICE: {device_name}")
    if device_name == "auto":
        device_name = "cuda" if torch.cuda.is_available() else "cpu"
    device = torch.device(device_name)

    with checkpoint.open("rb") as stream:
        if file_digest(stream, "sha256").hexdigest() != CHECKPOINT_SHA256:
            raise ValueError("B0 sprint checkpoint checksum mismatch")
        stream.seek(0)
        state = torch.load(stream, map_location="cpu", weights_only=True)
    backbone = efficientnet_b0(weights=None)
    backbone.classifier = nn.Identity()
    backbone.load_state_dict(state["backbone"], strict=True)
    head = nn.Sequential(
        nn.Dropout(0.20),
        nn.Linear(1280, 64),
        nn.LayerNorm(64),
        nn.GELU(),
        nn.Dropout(0.30),
        nn.Linear(64, 1),
    )
    head.load_state_dict(state["head"], strict=True)
    model = nn.Sequential(backbone, head).to(device).eval()
    preprocess = EfficientNet_B0_Weights.DEFAULT.transforms()
    cropper = YuNetFaceCropper(yunet_checkpoint, padding=0)

    @torch.inference_mode()
    def predict(image, timings=None):
        with measure(timings, "face_detect"):
            face = cropper.crop(image)
        if face is None:
            return None
        with measure(timings, "face_prepare"):
            inputs = preprocess(face).unsqueeze(0).to(device)
        with measure(timings, "face_infer"):
            return model(inputs).sigmoid().item()

    return predict
