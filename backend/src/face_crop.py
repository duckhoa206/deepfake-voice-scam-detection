"""Crop one YuNet face with padding, preserving the RGB image for classifiers."""

from math import ceil, floor, isfinite
from threading import Lock

import cv2
import numpy as np


class YuNetFaceCropper:
    def __init__(self, checkpoint, *, padding=0.15):
        if not isfinite(padding) or padding < 0:
            raise ValueError("Face padding must be finite and nonnegative")
        self.padding = padding
        self.detector = cv2.FaceDetectorYN.create(str(checkpoint), "", (320, 320), 0.8)
        self.lock = Lock()

    def crop(self, image):
        image = image.convert("RGB")
        bgr = cv2.cvtColor(np.asarray(image), cv2.COLOR_RGB2BGR)
        with self.lock:
            for scale in (1.0, 0.5, 1.5):
                size = tuple(max(1, round(edge * scale)) for edge in image.size)
                probe = bgr if scale == 1.0 else cv2.resize(bgr, size)
                self.detector.setInputSize(size)
                _, faces = self.detector.detect(probe)
                if faces is None or len(faces) == 0:
                    continue
                if len(faces) != 1:
                    return None
                x, y, width, height = map(float, faces[0][:4])
                break
            else:
                return None
        scale_x, scale_y = image.width / size[0], image.height / size[1]
        x, width = x * scale_x, width * scale_x
        y, height = y * scale_y, height * scale_y
        if not all(isfinite(value) for value in (x, y, width, height)) or width <= 0 or height <= 0:
            return None
        left = max(0, floor(x - self.padding * width))
        top = max(0, floor(y - self.padding * height))
        right = min(image.width, ceil(x + (1 + self.padding) * width))
        bottom = min(image.height, ceil(y + (1 + self.padding) * height))
        if right <= left or bottom <= top:
            return None
        return image.crop((left, top, right, bottom))
