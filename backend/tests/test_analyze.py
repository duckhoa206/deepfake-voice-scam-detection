import json
import unittest
from email.message import Message
from io import BytesIO
from unittest.mock import Mock, patch

from api.analyze import MAX_REQUEST_BYTES, fuse_scores, handle_analysis
from src.voice_detector import Evidence, VoiceResult


class AnalyzeTest(unittest.TestCase):
    def request(self, payload, *, content_type="application/json", length=None):
        body = json.dumps(payload).encode()
        request = self.last_request = Mock(headers=Message(), rfile=BytesIO(body), wfile=BytesIO())
        request.headers["Content-Type"] = content_type
        request.headers["Content-Length"] = str(len(body) if length is None else length)
        handle_analysis(request)
        return int(request.send_response.call_args.args[0]), json.loads(request.wfile.getvalue())

    def test_fusion_table_and_thresholds(self):
        cases = (
            ((None, 0.12, 0.90), 0.90, "high"),
            ((0.15, 0.84, 0), 0.84, "high"),
            ((0.78, None, None), 0.78, "high"),
            ((0.20, 0.35, 0.55), 0.55, "uncertain"),
            ((None, None, None), None, None),
            ((0.40, 0, 0), 0.40, "uncertain"),
            ((0, 0.70, 0), 0.70, "high"),
            ((None, None, 0), 0, "low"),
        )
        for points, score, risk in cases:
            with self.subTest(points=points):
                result = fuse_scores(*points)
                self.assertEqual((result["score"], result["risk_level"]), (score, risk))

    def test_invalid_requests(self):
        for payload, kwargs, expected in (
            ({"media_type": "audio", "audio_wav": "!"}, {}, (400, "invalid_media")),
            ({"media_type": "audio", "audio_wav": "YWJj"}, {}, (400, "invalid_media")),
            ({"media_type": "video", "audio_wav": "YWJj"}, {}, (400, "invalid_media")),
            ({"media_type": "audio", "audio_wav": []}, {}, (400, "invalid_media")),
            ({"media_type": "audio", "audio_wav": "YWJj", "enhance_context": "true"}, {}, (400, "invalid_media")),
            ({}, {"content_type": "text/plain"}, (415, "invalid_media")),
            ({}, {"length": MAX_REQUEST_BYTES + 1}, (413, "payload_too_large")),
        ):
            with self.subTest(payload=payload, kwargs=kwargs):
                status, result = self.request(payload, **kwargs)
                self.assertEqual((status, result["status"]), expected)

    @patch("api.analyze.analyze_voice")
    def test_audio_context_enhancement_is_reported_when_requested(self, analyze_voice):
        analyze_voice.return_value = VoiceResult(
            "analyzed", 0.2, 0.9, {"voice": "ok", "context": "ok"},
            (), (), None, 4, 48000, False, "harmochrono", voice_signal_score=0.2,
        )
        status, result = self.request({"media_type": "audio", "audio_wav": "YWJj", "enhance_context": True})
        self.assertEqual(status, 200)
        self.assertEqual(result["context_audio"], "harmochrono")
        self.assertEqual(result["voice_signal_score"], 0.2)
        analyze_voice.assert_called_once_with(b"abc", source_sample_rate_hz=None, enhance_context=True)

    @patch("api.analyze.analyze_voice")
    @patch("api.analyze.check_media")
    @patch("api.analyze.predict_frame", side_effect=RuntimeError("face checkpoint missing"))
    def test_video_can_fall_back_to_context(self, predict, check_media, analyze_voice):
        payload = {"media_type": "video", "frames": ["jpeg", "jpeg"], "audio_wav": "YWJj"}
        check_media.return_value = [object(), object()]
        analyze_voice.return_value = VoiceResult(
            "analyzed", None, 0.9, {"voice": "model_unavailable", "context": "ok"},
            ("request_otp",), (Evidence("request_otp", 0, 2),), None, 2, 16000, False,
        )
        status, result = self.request(payload)
        self.assertEqual(status, 200)
        self.assertEqual(result["score"], 0.9)
        self.assertEqual(result["branches"], {
            "face": "model_unavailable", "voice": "model_unavailable", "context": "ok",
        })
        self.assertEqual(result["evidence"], [{"rule": "request_otp", "start_s": 0, "end_s": 2}])
        self.assertEqual(result["reason_codes"], ["request_otp"])

        analyze_voice.return_value = VoiceResult(
            "model_unavailable", None, None,
            {"voice": "model_unavailable", "context": "model_unavailable"},
            (), (), None, 2, 16000, False,
        )
        status, result = self.request(payload)
        self.assertEqual(status, 503)
        self.assertEqual(result["status"], "model_unavailable")
        self.assertIsNone(result["score"])

    @patch("api.analyze.check_media", return_value=[object()])
    @patch("api.analyze.predict_frame", return_value=0.78)
    def test_frames_only_preserves_response(self, predict, check_media):
        self.assertEqual(self.request({"frames": ["jpeg"]}), (
            200, {"status": "analyzed", "score": 0.78, "risk_level": "high"},
        ))
        check_media.assert_called_once_with({"media_type": "image", "frames": ["jpeg"]},
                                            return_frames=True)
        headers = dict(call.args for call in self.last_request.send_header.call_args_list)
        self.assertRegex(headers["Server-Timing"], r"jpeg;dur=\d+\.\d+")
        self.assertRegex(headers["Server-Timing"], r"face_total;dur=\d+\.\d+")
        self.assertRegex(headers["Server-Timing"], r"api;dur=\d+\.\d+")

    @patch("api.analyze.check_media", return_value=[object(), object()])
    @patch("api.analyze.predict_frame", side_effect=[None, 0.0, None, None])
    def test_face_scoring_ignores_frames_without_usable_faces(self, predict, check_media):
        payload = {"media_type": "video", "frames": ["jpeg", "jpeg"]}
        self.assertEqual(self.request(payload), (
            200, {"status": "analyzed", "score": 0.0, "risk_level": "low"},
        ))
        self.assertEqual(self.request(payload), (200, {"status": "insufficient_quality"}))

    @patch("api.analyze.face_model_name", return_value="b0-sprint")
    @patch("api.analyze.check_media", return_value=[object(), object()])
    @patch("api.analyze.predict_frame")
    def test_b0_keeps_live_threshold_and_applies_locked_clip_threshold(self, predict, check_media, model):
        predict.side_effect = [0.8, 0.8, 0.8, 0.8, 0.9, 0.8256698, 0.8256698, 0.8, None]
        image = {"media_type": "image", "frames": ["jpeg"]}
        clip = {"media_type": "video", "frames": ["jpeg", "jpeg"]}

        check_media.return_value = [object()]
        self.assertEqual(self.request(image), (200, {"status": "analyzed", "score": 0.8, "risk_level": "high"}))
        check_media.return_value = [object(), object()]
        self.assertEqual(self.request(clip), (200, {"status": "analyzed", "score": 0.8, "risk_level": "uncertain"}))
        self.assertEqual(self.request(clip), (200, {"status": "analyzed", "score": 0.875, "risk_level": "high"}))
        self.assertEqual(self.request(clip)[1]["risk_level"], "high")
        self.assertEqual(self.request(clip), (200, {"status": "insufficient_quality"}))

    def test_clip_face_threshold_does_not_raise_voice_or_context_threshold(self):
        result = fuse_scores(0.8, 0.71, None, face_high_threshold=0.825670)
        self.assertEqual((result["score"], result["risk_level"]), (0.8, "high"))
