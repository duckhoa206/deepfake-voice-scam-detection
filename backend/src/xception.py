"""Run the DeepfakeBench Xception checkpoint on a single YuNet face crop."""

from math import ceil, floor
from threading import Lock

import cv2
import numpy as np
import timm
import torch


def load_detector(checkpoints):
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
    model.eval()

    yunet = cv2.FaceDetectorYN.create(
        str(checkpoints / "yunet/face_detection_yunet_2023mar.onnx"), "", (320, 320), 0.8
    )
    face_lock = Lock()

    @torch.inference_mode()
    def predict(image):
        rgb = np.asarray(image.convert("RGB"))
        bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
        with face_lock:
            yunet.setInputSize(image.size)
            _, faces = yunet.detect(bgr)
        if faces is None or len(faces) != 1:
            return None

        x, y, width, height = map(float, faces[0][:4])
        left = max(0, floor(x - 0.15 * width))
        top = max(0, floor(y - 0.15 * height))
        right = min(image.width, ceil(x + 1.15 * width))
        bottom = min(image.height, ceil(y + 1.15 * height))
        if right <= left or bottom <= top:
            return None

        crop = cv2.resize(rgb[top:bottom, left:right], (256, 256), interpolation=cv2.INTER_LINEAR)
        inputs = torch.from_numpy(crop).permute(2, 0, 1).unsqueeze(0).float() / 127.5 - 1
        return model(inputs).softmax(dim=-1)[0, 1].item()

    return predict
