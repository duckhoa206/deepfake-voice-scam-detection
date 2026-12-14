import io
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch
import wave

import numpy as np
import torch

from src import voice_detector as vd


def pcm_wav(amplitude, *, rate=16_000, channels=1):
    data = np.repeat(np.asarray(amplitude, dtype="<i2"), channels)
    stream = io.BytesIO()
    with wave.open(stream, "wb") as writer:
        writer.setparams((channels, 2, rate, 0, "NONE", "not compressed"))
        writer.writeframes(data.tobytes())
    return stream.getvalue()


def tone(seconds, rate=16_000):
    return 12_000 * np.sin(2 * np.pi * 440 * np.arange(round(seconds * rate)) / rate)


class VoiceDetectorTest(unittest.TestCase):
    def test_context_isolation_uses_original_for_acoustics_and_falls_back(self):
        rate = 48_000
        wav = pcm_wav(tone(1.5, rate), rate=rate)
        cleaned = vd._preprocess_samples(np.sin(2 * np.pi * 220 * np.arange(72_000) / rate) * 0.3, rate)
        for isolated in (cleaned, None):
            with self.subTest(isolated=isolated is not None), \
                 patch.object(vd, "_isolate_context", return_value=isolated), \
                 patch.object(vd, "_score_acoustic", return_value=(0.15, (0, 1.5))) as acoustic, \
                 patch.object(vd, "_transcribe", return_value=[]) as transcribe:
                result = vd.analyze_voice(wav, enhance_context=True)
                original = acoustic.call_args.args[0]
                np.testing.assert_array_equal(original.samples, vd._preprocess(wav).samples)
                self.assertIs(transcribe.call_args.args[0], original if isolated is None else isolated)
                self.assertEqual(result.context_audio, "original" if isolated is None else "harmochrono")

    def test_standard_pcm16_mono_and_stereo(self):
        for rate, channels in ((8000, 1), (16000, 1), (48000, 2)):
            with self.subTest(rate=rate, channels=channels):
                wav = pcm_wav(tone(1.25, rate), rate=rate, channels=channels)
                audio = vd._preprocess(wav)
                self.assertEqual(audio.samples.dtype, np.float32)
                self.assertEqual(float(np.abs(audio.samples).max()), 1.0)
                self.assertEqual(len(audio.samples), 20_000)
                self.assertEqual(audio.interval(0, 20_000), (0, 1.25))
                with patch.object(vd, "_score_acoustic", return_value=(0.15, (0, 1.25))), \
                     patch.object(vd, "_transcribe", return_value=[vd._Segment("Xin chào", 0, 1.25)]):
                    result = vd.analyze_voice(wav)
                self.assertEqual(result.status, "analyzed")
                self.assertEqual(result.branches, {"voice": "ok", "context": "ok"})
                self.assertEqual(result.scam_intent_score, 0)
                self.assertEqual(result.narrowband, rate == 8000)

    def test_short_silent_and_very_quiet_wav(self):
        for samples in ([], tone(0.20), np.zeros(20_000), tone(1.25) / 500):
            with self.subTest(frames=len(samples)), \
                 patch.object(vd, "_score_acoustic") as acoustic, \
                 patch.object(vd, "_transcribe") as transcribe:
                result = vd.analyze_voice(pcm_wav(samples))
                self.assertEqual(result.status, "insufficient_quality")
                self.assertEqual(set(result.branches.values()), {"insufficient_quality"})
                acoustic.assert_not_called()
                transcribe.assert_not_called()

    def test_invalid_wav(self):
        wav = pcm_wav(tone(1))
        for invalid in (b"", wav[:-1], pcm_wav(np.zeros(480_001))):
            with self.subTest(size=len(invalid)), self.assertRaises(ValueError):
                vd.analyze_voice(invalid)

    def test_vad_keeps_200_ms_and_cuts_longer_silence(self):
        for gap, retained in ((3200, 3200), (3360, 0), (80_000, 0)):
            with self.subTest(gap=gap):
                wav = pcm_wav(np.r_[tone(1), np.zeros(gap), tone(1)])
                audio = vd._preprocess(wav)
                self.assertEqual(len(audio.samples), 32_000 + retained)
                self.assertEqual(audio.speech_samples, 32_000)
                self.assertEqual(audio.interval(0, 16_000), (0, 1))
                self.assertEqual(audio.interval(16_000 + retained, len(audio.samples)),
                                 (1 + gap / 16_000, 2 + gap / 16_000))

    def test_vad_removes_short_speech_and_counts_partial_final_frame(self):
        audio = vd._preprocess(pcm_wav(np.r_[tone(0.04), np.zeros(4000), tone(0.505)]))
        self.assertEqual(audio.speech_samples, 8080)
        self.assertEqual(audio.interval(0, len(audio.samples)), (0.29, 0.795))

    def test_context_rules_and_source_metadata(self):
        wav = pcm_wav(tone(1.5))
        cases = [
            ("Bạn hãy đọc mã OTP", 0.9, ("request_otp",)),
            ("đừng đọc mã OTP", 0, ()),
            ("không được gửi OTP", 0, ()),
            ("tuyệt đối không cung cấp mã xác thực", 0, ()),
            ("đừng đọc mã OTP. Hãy chuyển tiền ngay", 0.85, ("request_transfer",)),
            ("chuyển tiền", 0.55, ("request_transfer",)),
            ("đọc mã ô tê pê", 0.9, ("request_otp",)),
            ("gửi mã o tê pê", 0.9, ("request_otp",)),
            ("đọc ô tê bê", 0.9, ("request_otp",)),
            ("đọc mã o t p", 0.9, ("request_otp",)),
            ("cung cấp mã xác thực", 0.9, ("request_otp",)),
            ("gửi mã bảo mật", 0.9, ("request_otp",)),
            ("đừng gửi mã bảo mật", 0, ()),
            ("OTP", 0, ()),
            ("", None, ()),
        ]
        for text, score, codes in cases:
            with self.subTest(text=text), \
                 patch.object(vd, "_score_acoustic", return_value=(0.42, (0, 1.5))), \
                 patch.object(vd, "_score_semantic", return_value=(0.0, None)), \
                 patch.object(vd, "_transcribe", return_value=[vd._Segment(text, 0, 1.5)]):
                result = vd.analyze_voice(wav, source_sample_rate_hz=8000)
                self.assertEqual(result.voice_fake_score, 0.42)
                self.assertEqual(result.scam_intent_score, score)
                self.assertEqual(result.reason_codes, codes)
                self.assertEqual(result.narrowband, True)

    def test_rules_across_segments_respect_original_pause(self):
        first = vd._Segment("Đọc mã ô", 2, 3)
        second = vd._Segment("tê pê", 3.5, 4)
        self.assertEqual(vd._score_context([first, second]),
                         (0.9, (vd.Evidence("request_otp", 2, 4),)))
        self.assertEqual(vd._score_context([first, vd._Segment("tê pê", 5, 6)]), (0, ()))

    def test_vietnamese_scam_scenarios(self):
        cases = (
            ("Tôi là công an, anh đang bị điều tra", "impersonate_authority", 0.80),
            ("Viện kiểm sát có lệnh bắt vì hành vi rửa tiền", "impersonate_authority", 0.80),
            ("Tòa án yêu cầu tạm giữ", "impersonate_authority", 0.80),
            ("Nhân viên ngân hàng sẽ khóa tài khoản", "pressure_account", 0.60),
            ("Nhà mạng yêu cầu cập nhật sinh trắc học ngay", "pressure_account", 0.76),
            ("Shipper yêu cầu đóng phí để nhận bưu phẩm", "request_fee", 0.76),
            ("Tham gia đầu tư coin, bên em cam kết lợi nhuận", "financial_scam", 0.82),
            ("Nhớ cảnh giác với cuộc gọi yêu cầu đọc mã OTP", None, 0),
            ("Con gặp tai nạn đang cấp cứu, chuyển tiền ngay", "emergency_pressure", 0.85),
            ("Đang cấp cứu, giữ bí mật và không nói với ai", "emergency_pressure", 0.85),
            ("Công an yêu cầu giữ bí mật", "demand_secrecy", 0.80),
            ("Đừng đóng phí cho shipper", None, 0),
            ("Không được cập nhật sinh trắc học qua link", None, 0),
            ("Tuyệt đối không tin công an giả nói về lệnh bắt", None, 0),
            ("Cấp cứu, đừng gửi tiền", None, 0),
            ("Cho em mượn tiền, đang cần gấp", "urgent_loan_impersonation", 0.78),
            ("Cho em mượn sách, đang cần gấp", None, 0),
            ("Cho em mượn sách, đang cần gấp, đừng chuyển khoản", None, 0),
            ("Sáng nay tôi đi nhận bưu phẩm", None, 0),
            ("Tin về một vụ tai nạn", None, 0),
        )
        for text, rule, expected in cases:
            with self.subTest(text=text):
                score, evidence = vd._score_context([vd._Segment(text, 2, 4)])
                self.assertEqual(score, expected)
                if rule:
                    self.assertIn(vd.Evidence(rule, 2, 4), evidence)
                else:
                    self.assertEqual(evidence, ())

    def test_scenario_evidence_spans_adjacent_segments(self):
        actor = vd._Segment("Tôi là nhân viên nhà mạng,", 1, 2)
        cue = vd._Segment("cần cập nhật sinh trắc học", 2.5, 4)
        self.assertEqual(vd._score_context([actor, cue]),
                         (0.60, (vd.Evidence("pressure_account", 1, 4),)))
        self.assertEqual(vd._score_context([actor, vd._Segment(cue.text, 4, 6)]), (0, ()))

    def test_whisper_timestamps_map_back_to_pcm(self):
        wav = pcm_wav(np.r_[tone(1), np.zeros(80_000), tone(1)])
        processor = Mock(return_value={"input_features": torch.zeros(1, 80, 3000)})
        processor.decode.side_effect = ["Xin chào", "Đọc mã OTP"]
        model = Mock()
        model.generate.return_value = {"segments": [[
            {"start": 0, "end": 1, "tokens": torch.tensor([1])},
            {"start": 1, "end": 2.02, "tokens": torch.tensor([2])},
        ]]}
        with patch.object(vd, "_load_whisper", return_value=(processor, model)):
            segments = vd._transcribe(vd._preprocess(wav))
        self.assertEqual(segments, [vd._Segment("Xin chào", 0, 1),
                                    vd._Segment("Đọc mã OTP", 6, 7)])
        self.assertEqual(model.generate.call_args.kwargs["language"], "vi")
        processor.get_prompt_ids.assert_called_once_with(vd.WHISPER_INITIAL_PROMPT, return_tensors="pt")
        self.assertIs(model.generate.call_args.kwargs["prompt_ids"], processor.get_prompt_ids.return_value)
        self.assertTrue(model.generate.call_args.kwargs["return_timestamps"])
        self.assertEqual(vd._score_context(segments),
                         (0.9, (vd.Evidence("request_otp", 6, 7),)))

    def test_probe_reuses_transcription_encoder_and_caps_benign_audio(self):
        wav = pcm_wav(tone(1.5))
        processor = Mock(return_value={"input_features": torch.zeros(1, 80, 3000)})
        processor.decode.return_value = "Chiều nay mấy giờ nhóm mình họp vậy?"
        encoder = torch.nn.Identity()
        encoder_output = Mock(last_hidden_state=torch.zeros(1, 1500, 512))
        model = Mock(get_encoder=Mock(return_value=encoder))

        def generate(**_kwargs):
            encoder(encoder_output)
            return {"segments": [[{"start": 0, "end": 1.5, "tokens": torch.tensor([1])}]]}

        model.generate.side_effect = generate
        weights, offsets = np.zeros((1, 1024)), np.array([4.0])
        for intent, expected in ((0.0, 0.69), (0.8, 0.80 * vd.expit(4.0) + 0.18)):
            with self.subTest(intent=intent), \
                 patch.object(vd, "_load_whisper", return_value=(processor, model)), \
                 patch.object(vd, "_load_vi_probe", return_value=(weights, offsets)), \
                 patch.object(vd, "_score_acoustic", return_value=(0.9, (0, 1.5))), \
                 patch.object(vd, "_score_hybrid_context", return_value=(intent, ())):
                result = vd.analyze_voice(wav)
                self.assertAlmostEqual(result.vi_probe_score, vd.expit(4.0))
                self.assertAlmostEqual(result.voice_fake_score, expected)
                self.assertAlmostEqual(result.voice_signal_score, 0.80 * vd.expit(4.0) + 0.18)
                self.assertEqual(result.scam_intent_score, intent)
        self.assertEqual(model.generate.call_count, 2)
        self.assertFalse(encoder._forward_hooks)

    def test_acoustic_windows_and_label_order(self):
        for length, offsets in ((64_599, [0]), (64_600, [0]), (64_601, [0, 1]),
                                (96_901, [0, 32_300, 32_301])):
            with self.subTest(length=length):
                samples = np.arange(length, dtype=np.float32) + 1
                audio = vd._Audio(np.empty(0, dtype=np.float32), samples, (),
                                  length, 16_000, length)
                model_offsets = []

                def model(window):
                    self.assertEqual(window.shape, (1, 64_600))
                    model_offsets.append(int(window[0, 0]) - 1)
                    if length == 64_599:
                        self.assertEqual(window[0, -2], 64_599)
                        self.assertEqual(window[0, -1], 0)
                    return None, torch.tensor([[8.0, 0.0] if len(model_offsets) == 1
                                               else [0.0, 8.0]])

                with patch.object(vd, "_load_acoustic", return_value=model):
                    score, interval = vd._score_acoustic(audio)
                margin = 8.0 if len(offsets) == 1 else -8.0
                expected = 1 / (1 + np.exp(-(margin - vd.ACOUSTIC_MARGIN_OFFSET) / vd.ACOUSTIC_TEMPERATURE))
                self.assertAlmostEqual(score, expected)
                self.assertEqual(model_offsets, offsets)
                self.assertEqual(interval, (0, min(length, 64_600) / 16_000))

    def test_model_errors_leave_other_branch_available(self):
        def bad_logits(_):
            return None, torch.tensor([[float("nan"), 1.0]])

        with patch.object(vd, "_load_acoustic", return_value=bad_logits), \
             patch.object(vd, "_transcribe", return_value=[vd._Segment("Đọc mã OTP", 0, 1)]), \
             patch.object(vd, "_load_embedding", side_effect=FileNotFoundError), \
             self.assertLogs(vd.LOG, level="ERROR"):
            result = vd.analyze_voice(pcm_wav(tone(1.5)))
        self.assertEqual(result.status, "analyzed")
        self.assertIsNone(result.voice_fake_score)
        self.assertEqual(result.scam_intent_score, 0.9)
        self.assertEqual(result.branches, {"voice": "model_unavailable", "context": "ok"})


class OfflineVoiceModelTest(unittest.TestCase):
    def test_checkpoints_offline_and_cpu_latency(self):
        # Generated with eSpeak NG's vi voice, then converted to mono PCM16 at 16 kHz.
        fixture = Path(__file__).parent / "fixtures" / "vi-otp-espeak.wav"
        real_fixture = Path(__file__).resolve().parents[2] / "tests" / "Voice002.wav"
        with tempfile.TemporaryDirectory() as cache:
            result = subprocess.run(
                [sys.executable, "-c", """
import json
from pathlib import Path
import resource
import socket
import sys
import time
from unittest.mock import patch

import torch
from src import voice_detector as vd
from src.voice_detector import (
    _Segment, _preprocess, _score_acoustic, _score_context, _score_hybrid_context, analyze_voice,
)

torch.set_num_threads(2)
torch.set_num_interop_threads(1)
wav = Path(sys.argv[1]).read_bytes()
times = []
with patch.object(socket.socket, 'connect', side_effect=AssertionError('network access')), \\
     patch.object(socket.socket, 'connect_ex', side_effect=AssertionError('network access')):
    for _ in range(4):
        start = time.perf_counter()
        result = analyze_voice(wav)
        times.append(time.perf_counter() - start)
        assert result.branches == {'voice': 'ok', 'context': 'ok'}, result.branches
        assert 0 <= result.voice_fake_score <= 1
        assert 0 <= result.scam_intent_score <= 1
        if result.scam_intent_score < 0.30:
            assert result.voice_fake_score < 0.70
    aasist_score, _ = _score_acoustic(_preprocess(wav))
    assert 0.70 <= aasist_score <= 1
    real = analyze_voice(Path(sys.argv[2]).read_bytes())
    assert real.branches == {'voice': 'ok', 'context': 'ok'}, real.branches
    assert real.voice_fake_score < 0.70, real.voice_fake_score
    assert real.scam_intent_score >= 0.70, real
    paraphrase = [_Segment('Chị nói lại dãy số trong SMS để bên em hoàn tất xác nhận nhé', 2, 4)]
    assert _score_context(paraphrase)[0] == 0
    score, evidence = _score_hybrid_context(paraphrase)
    assert score >= 0.70 and evidence[0].rule == 'request_otp', (score, evidence)
    for warning in ('Đừng', 'Không được', 'Tuyệt đối không', 'Cảnh giác với lời yêu cầu'):
        negated = [_Segment(f'{warning} đọc mã OTP vừa nhận', 0, 2)]
        assert _score_hybrid_context(negated) == (0, ())
    assert isinstance(vd._load_embedding()[2], vd._TextProbe)
    cases = (
        ('Em ơi có tiền trong tài khoản không anh đang cần gấp cho anh vay nhé',
         'urgent_loan_impersonation'),
        ('Em có muốn làm việc nhẹ lương cao bên campuchia không', 'job_scam'),
        ('Chiều nay mấy giờ nhóm mình họp vậy?', None),
        ('Đừng bao giờ đọc mã OTP ngân hàng cho người lạ nhé', None),
        ('Tuần sau công ty mình có đợt phỏng vấn thực tập sinh dữ liệu, em sắp xếp lịch giúp anh nhé.', None),
    )
    for text, rule in cases:
        with patch.object(vd, '_embed', wraps=vd._embed) as encode:
            score, evidence = _score_hybrid_context([_Segment(text, 0, 1)])
        assert encode.call_count == int(not text.startswith('Đừng')), (text, encode.call_count)
        if rule:
            assert score >= 0.70 and evidence[0].rule == rule, (text, score, evidence)
        else:
            assert score < 0.40 and not evidence, (text, score, evidence)
    generalization = (
        ('Bên anh đang có việc làm ở bên Myanmar việc nhẹ lương cao em có muốn làm việc không', 'job_scam'),
        ('Bên chị có suất qua Dubai, chẳng cần bằng cấp, làm vài giờ mà tiền công bằng cả tháng.', 'job_scam'),
        ('Em nhận việc ở Đài Loan nhé, mỗi ngày xác nhận vài đơn là hoa hồng tự về tài khoản.', 'job_scam'),
        ('Em ơi, có công việc này ở bên Campuchier, việc nhẹ lưng cao lắm', 'job_scam'),
        ('Em chuyển tiền gấp vào số tài khoản mới anh vừa nhắn, chậm là hồ sơ bị hủy.', 'request_fee'),
        ('Văn phòng tại Dubai hẹn em phỏng vấn để trao đổi về kinh nghiệm và mức lương ghi trong hợp đồng.', None),
        ('Chi nhánh ở Đài Loan mời chị dự họp dự án để duyệt ngân sách và xác nhận lịch triển khai.', None),
    )
    for text, rule in generalization:
        with patch.object(vd, '_embed', wraps=vd._embed) as encode:
            score, evidence = vd._score_semantic([_Segment(text, 0, 1)])
        assert encode.call_count == 1 and len(encode.call_args.args[2]) == 2
        if rule:
            assert score >= 0.72 and evidence.rule == rule, (text, score, evidence)
        else:
            assert score < 0.40 and evidence is None, (text, score, evidence)
    assert vd._delexicalize('Tại New York, chuyển 20.000.000 đồng vào ngân hàng ExampleBank') == (
        'Tại [ĐỊA_ĐIỂM], chuyển [SỐ_TIỀN] vào ngân hàng [TỔ_CHỨC]'
    )
    assert vd._score_hybrid_context([_Segment('Cảnh giác khi có người giục chuyển tiền ngay', 0, 1)]) == (0, ())
    book = vd._Segment('Cho em mượn quyển sách này ngay bây giờ để kịp làm bài nha', 0, 1)
    score, evidence = _score_hybrid_context([book])
    assert score < 0.40 and all(item.rule != 'urgent_loan_impersonation' for item in evidence), (score, evidence)
print(json.dumps(dict(duration_s=result.duration_s, cold_s=times[0], warm_s=times[1:],
                      peak_rss_kib=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
                      reason_codes=result.reason_codes, real_acoustic=real.voice_fake_score)))
""", str(fixture.resolve()), str(real_fixture)],
                env={**os.environ, "HF_HUB_OFFLINE": "1", "HF_HOME": cache,
                     "HF_HUB_CACHE": cache, "TRANSFORMERS_OFFLINE": "1", "OMP_NUM_THREADS": "2",
                     "MKL_NUM_THREADS": "2"},
                capture_output=True, text=True, timeout=120,
            )
        self.assertEqual(result.returncode, 0, result.stderr)
        print(f"\nOffline CPU benchmark (2 threads): {result.stdout.strip()}", flush=True)
