"""Verify visual adapter contracts using only generated images and weights."""

import json
import tempfile
import unittest
from pathlib import Path
from shutil import copyfile
from unittest.mock import patch

import torch
from PIL import Image
from transformers import ViTConfig, ViTForImageClassification, ViTImageProcessor

from models.visual import FaceCropError, ModelUnavailableError, VisualDetector, _FaceCropper


class VisualDetectorTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        directory = tempfile.TemporaryDirectory()
        cls.addClassCleanup(directory.cleanup)
        cls.checkpoint = Path(directory.name)
        config = ViTConfig(
            image_size=16,
            patch_size=8,
            hidden_size=16,
            intermediate_size=32,
            num_hidden_layers=1,
            num_attention_heads=2,
            id2label={0: "Fake", 1: "Real"},
        )
        model = ViTForImageClassification(config)
        with torch.no_grad():
            model.classifier.weight.zero_()
            model.classifier.bias.copy_(torch.tensor([2.0, 0.0]))
        model.save_pretrained(cls.checkpoint)
        processor = ViTImageProcessor(size={"height": 16, "width": 16})
        processor.save_pretrained(cls.checkpoint)

        cls.standard_checkpoint = cls.checkpoint / "standard"
        model.config.id2label = {0: "Real", 1: "Fake"}
        model.config.label2id = {"Real": 0, "Fake": 1}
        model.save_pretrained(cls.standard_checkpoint)
        processor.save_pretrained(cls.standard_checkpoint)

    def test_returns_score_for_fake_even_when_label_order_is_reversed(self):
        detector = VisualDetector(self.checkpoint)
        score = detector.predict(Image.new("L", (96, 96)))
        self.assertIsInstance(score, float)
        self.assertAlmostEqual(score, 0.880797, places=6)

    def test_returns_score_for_fake_at_the_upstream_label_index(self):
        detector = VisualDetector(self.standard_checkpoint)
        score = detector.predict(Image.new("RGB", (96, 96)))
        self.assertAlmostEqual(score, 0.119203, places=6)

    def test_missing_checkpoint_has_explicit_error(self):
        with self.assertRaises(ModelUnavailableError):
            VisualDetector(self.checkpoint / "missing")

    def test_unavailable_cuda_has_explicit_error(self):
        with patch.object(torch.cuda, "is_available", return_value=False):
            with self.assertRaises(ModelUnavailableError):
                VisualDetector(self.checkpoint, device="cuda")

    def test_corrupt_safetensors_have_explicit_error(self):
        with tempfile.TemporaryDirectory() as directory:
            checkpoint = Path(directory)
            for name in ("config.json", "preprocessor_config.json"):
                copyfile(self.checkpoint / name, checkpoint / name)
            (checkpoint / "model.safetensors").write_bytes(b"broken")
            with self.assertRaises(ModelUnavailableError):
                VisualDetector(checkpoint)

    def test_non_string_label_has_explicit_error(self):
        with tempfile.TemporaryDirectory() as directory:
            checkpoint = Path(directory)
            for name in ("preprocessor_config.json", "model.safetensors"):
                copyfile(self.checkpoint / name, checkpoint / name)
            config = json.loads((self.checkpoint / "config.json").read_text(encoding="utf-8"))
            config["id2label"]["0"] = None
            (checkpoint / "config.json").write_text(json.dumps(config), encoding="utf-8")
            with self.assertRaises(ModelUnavailableError):
                VisualDetector(checkpoint)

    def test_non_object_model_config_has_explicit_error(self):
        with tempfile.TemporaryDirectory() as directory:
            checkpoint = Path(directory)
            for name in ("preprocessor_config.json", "model.safetensors"):
                copyfile(self.checkpoint / name, checkpoint / name)
            (checkpoint / "config.json").write_text("[]", encoding="utf-8")
            with self.assertRaises(ModelUnavailableError):
                VisualDetector(checkpoint)

    def test_non_object_processor_config_has_explicit_error(self):
        with tempfile.TemporaryDirectory() as directory:
            checkpoint = Path(directory)
            for name in ("config.json", "model.safetensors"):
                copyfile(self.checkpoint / name, checkpoint / name)
            for content in ("[]", "null"):
                with self.subTest(content=content):
                    (checkpoint / "preprocessor_config.json").write_text(content, encoding="utf-8")
                    with self.assertRaises(ModelUnavailableError):
                        VisualDetector(checkpoint)

    def test_corrupt_cascade_has_explicit_error(self):
        with tempfile.TemporaryDirectory() as directory:
            cascade = Path(directory) / "haarcascade_frontalface_default.xml"
            cascade.write_text("invalid cascade", encoding="utf-8")
            with patch("cv2.data.haarcascades", directory):
                with self.assertRaises(ModelUnavailableError):
                    _FaceCropper()

    def test_blank_image_in_crop_mode_has_no_score(self):
        detector = VisualDetector(self.checkpoint, mode="face_crop")
        with self.assertRaises(FaceCropError) as result:
            detector.predict(Image.new("RGB", (96, 96)))
        self.assertEqual(result.exception.reason, "no_face")

    def test_valid_crop_can_be_scored(self):
        detector = VisualDetector(self.checkpoint, mode="face_crop")
        with (
            patch.object(detector._face_cropper, "_cascade") as cascade,
            patch.object(detector, "_processor", wraps=detector._processor) as processor,
        ):
            cascade.detectMultiScale.return_value = [(0, 0, 40, 40)]
            score = detector.predict(Image.new("RGB", (96, 96)))
        self.assertEqual(processor.call_args.kwargs["images"].size, (48, 48))
        self.assertAlmostEqual(score, 0.880797, places=6)

    def test_padded_crop_stays_in_image_bounds(self):
        cropper = _FaceCropper()
        image = Image.new("RGB", (96, 96), "white")
        with patch.object(cropper, "_cascade") as cascade:
            cascade.detectMultiScale.return_value = [(0, 0, 40, 40)]
            crop = cropper.crop(image)
        self.assertEqual(crop.size, (48, 48))
        self.assertEqual(crop.getpixel((0, 0)), (255, 255, 255))

    def test_multiple_faces_have_explicit_error(self):
        cropper = _FaceCropper()
        with patch.object(cropper, "_cascade") as cascade:
            cascade.detectMultiScale.return_value = [(0, 0, 40, 40), (50, 50, 40, 40)]
            with self.assertRaises(FaceCropError) as result:
                cropper.crop(Image.new("RGB", (96, 96)))
        self.assertEqual(result.exception.reason, "multiple_faces")
