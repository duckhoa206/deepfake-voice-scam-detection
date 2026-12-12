"""Run the DeepfakeBench Xception checkpoint on a single YuNet face crop."""

from os import getenv

import cv2
import numpy as np
import timm
import torch

from src.face_crop import YuNetFaceCropper
from src.timing import measure


def load_detector(checkpoints, *, padding=0.0):
    weights = torch.load(
        checkpoints / "deepfakebench/xception_best.pth", map_location="cpu", weights_only=True
    )
    # The checkpoint includes an adjustment layer that original-mode inference bypasses.
    state = {
        key.removeprefix("backbone."): tensor
        for key, tensor in weights.items()
        if not key.startswith("backbone.adjust_channel.")
    }
    state["fc.weight"] = state.pop("last_linear.weight")
    state["fc.bias"] = state.pop("last_linear.bias")
    model = timm.create_model("legacy_xception", pretrained=False, num_classes=2)
    model.load_state_dict(state)
    device_name = getenv("FACE_DEVICE", "auto")
    if device_name not in ("auto", "cpu", "cuda"):
        raise ValueError(f"Unknown FACE_DEVICE: {device_name}")
    if device_name == "auto":
        device_name = "cuda" if torch.cuda.is_available() else "cpu"
    device = torch.device(device_name)
    model.to(device).eval()

    cropper = YuNetFaceCropper(
        checkpoints / "yunet/face_detection_yunet_2023mar.onnx", padding=padding
    )

    @torch.inference_mode()
    def predict(image, timings=None):
        with measure(timings, "face_detect"):
            face = cropper.crop(image)
        if face is None:
            return None

        with measure(timings, "face_prepare"):
            crop = cv2.resize(np.asarray(face), (256, 256), interpolation=cv2.INTER_LINEAR)
            inputs = torch.from_numpy(crop).permute(2, 0, 1).unsqueeze(0).float() / 127.5 - 1
        with measure(timings, "face_infer"):
            return model(inputs.to(device)).softmax(dim=-1)[0, 1].item()

    return predict
