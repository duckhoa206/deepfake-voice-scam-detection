import unittest
from unittest.mock import patch

import cv2

from models.benchmark_window_capture import VideoSample, sample_video


class CaptureFixture:
    def __init__(self, frames):
        self.frames = iter(frames)
        self.timestamp = 0
        self.released = False

    def isOpened(self):
        return True

    def read(self):
        item = next(self.frames, None)
        if item is None:
            return False, None
        self.timestamp, frame = item
        return True, frame

    def get(self, prop):
        if prop == cv2.CAP_PROP_FPS:
            return 10
        return self.timestamp

    def release(self):
        self.released = True


class WindowCaptureTests(unittest.TestCase):
    def test_selects_frames_by_time_and_stops_at_decoded_end(self):
        capture = CaptureFixture([(0, "first"), (300, "middle"), (500, "on_tick"), (900, "last")])
        with patch("models.benchmark_window_capture.cv2.VideoCapture", return_value=capture):
            self.assertEqual(
                list(sample_video("fixture.mp4", interval_ms=250)),
                [VideoSample(0, 0, 0, False, "first"), VideoSample(250, 0, 0, False, "first"),
                 VideoSample(500, 500, 2, False, "on_tick"), VideoSample(750, 500, 2, False, "on_tick")],
            )
        self.assertTrue(capture.released)

    def test_marks_estimated_presentation_time(self):
        capture = CaptureFixture([(0, "first"), (0, "missing_pts"), (220, "last")])
        with patch("models.benchmark_window_capture.cv2.VideoCapture", return_value=capture):
            self.assertEqual(
                list(sample_video("fixture.mp4", interval_ms=100)),
                [VideoSample(0, 0, 0, False, "first"), VideoSample(100, 100, 1, True, "missing_pts"),
                 VideoSample(200, 100, 1, True, "missing_pts"), VideoSample(300, 220, 2, False, "last")],
            )
