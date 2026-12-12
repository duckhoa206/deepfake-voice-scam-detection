import unittest
from unittest.mock import patch

import numpy as np
from PIL import Image

try:
    from src.face_crop import YuNetFaceCropper
except ImportError:
    YuNetFaceCropper = None


@unittest.skipIf(YuNetFaceCropper is None, "YuNet crop requires optional OpenCV")
class FaceCropTest(unittest.TestCase):
    def setUp(self):
        self.patch = patch("src.face_crop.cv2.FaceDetectorYN.create")
        self.detector = self.patch.start().return_value
        self.addCleanup(self.patch.stop)
        self.image = Image.fromarray(np.arange(100 * 100 * 3, dtype=np.uint8).reshape(100, 100, 3))

    def test_crop_matches_padded_rgb_pixels(self):
        self.detector.detect.return_value = None, np.array([[20, 30, 40, 20]], dtype=float)
        crop = YuNetFaceCropper("yunet.onnx").crop(self.image)
        np.testing.assert_array_equal(np.asarray(crop), np.asarray(self.image)[27:53, 14:66])
        self.detector.setInputSize.assert_called_once_with((100, 100))

    def test_padding_is_clipped_to_image_edges(self):
        self.detector.detect.return_value = None, np.array([[-5, -5, 100, 100]], dtype=float)
        crop = YuNetFaceCropper("yunet.onnx", padding=.3).crop(self.image)
        np.testing.assert_array_equal(np.asarray(crop), np.asarray(self.image))

    def test_unusable_faces_have_no_crop(self):
        for faces in (None, np.zeros((2, 4)), np.array([[200, 200, 20, 20]]),
                      np.array([[0, 0, -10, 20]]), np.array([[0, 0, np.nan, 20]])):
            with self.subTest(faces=faces):
                self.detector.detect.return_value = None, faces
                self.assertIsNone(YuNetFaceCropper("yunet.onnx").crop(self.image))

    def test_invalid_padding_is_rejected(self):
        for padding in (-.1, float("nan"), float("inf")):
            with self.subTest(padding=padding), self.assertRaises(ValueError):
                YuNetFaceCropper("yunet.onnx", padding=padding)
