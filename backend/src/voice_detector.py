"""Run local acoustic and Vietnamese context analysis on PCM16 WAV audio."""

from dataclasses import dataclass
from functools import cache
import hashlib
import importlib.util
import json
import logging
import math
import os
from pathlib import Path
import re
import struct
from threading import Lock
from time import perf_counter
import unicodedata

import numpy as np
from scipy.signal import resample_poly
from scipy.special import expit


SAMPLE_RATE = 16_000
FRAME_SAMPLES = 160
WINDOW = 64_600
HOP = 32_300
# With silence padding for short clips, a margin near 7.44 reaches 0.70.
ACOUSTIC_MARGIN_OFFSET = 5.75
ACOUSTIC_TEMPERATURE = 2.0
MODEL_ROOT = Path(__file__).resolve().parents[2] / "models"
CHECKPOINTS = MODEL_ROOT / "checkpoints"
MANIFEST = MODEL_ROOT / "voice-checkpoints.json"
AASIST = "clovaai/aasist"
WHISPER = "openai/whisper-base"
VI_PROBE = "vi_whisper_probe.joblib"
VI_PROBE_FORMAT = "whisper-base-speech-mean-std-v1"
VI_PROBE_WEIGHT = 0.80
BENIGN_INTENT_THRESHOLD = 0.30
BENIGN_VOICE_SCORE_CAP = 0.69
EMBEDDING = "intfloat/multilingual-e5-small"
SCAM_TEXT_PROBE = "vi_scam_text_probe.joblib"
SCAM_TEXT_FORMAT = "e5-small-dual-view-scam-v2"
SCAM_TEXT_HIGH = 0.72
E5_BATCH_SIZE = 128
E5_MAX_LENGTH = 96
SCAM_TEXT_TOPICS = (
    "request_otp", "urgent_loan_impersonation", "job_scam",
    "impersonate_authority", "request_fee", "financial_scam",
)
WHISPER_INITIAL_PROMPT = (
    "Cuộc gọi điện thoại tiếng Việt về ngân hàng, mã OTP, chuyển khoản, công an, xác minh tài khoản."
)
LOG = logging.getLogger(__name__)
_acoustic_lock = Lock()
_whisper_lock = Lock()
_embedding_lock = Lock()
_isolation_lock = Lock()


@dataclass(frozen=True)
class Evidence:
    rule: str
    start_s: float
    end_s: float


@dataclass(frozen=True)
class VoiceResult:
    status: str
    voice_fake_score: float | None
    scam_intent_score: float | None
    branches: dict[str, str]
    reason_codes: tuple[str, ...]
    evidence: tuple[Evidence, ...]
    acoustic_interval: tuple[float, float] | None
    duration_s: float
    source_sample_rate_hz: int
    narrowband: bool
    context_audio: str = "original"
    vi_probe_score: float | None = None
    voice_signal_score: float | None = None


@dataclass(frozen=True)
class _Span:
    start: int
    end: int
    original_start: int
    original_end: int


@dataclass(frozen=True)
class _Audio:
    samples: np.ndarray
    waveform: np.ndarray
    spans: tuple[_Span, ...]
    speech_samples: int
    wav_rate: int
    wav_frames: int

    def interval(self, start: int, end: int) -> tuple[float, float]:
        first = next(span for span in self.spans if span.start <= start < span.end)
        last = next(span for span in self.spans if span.start < end <= span.end)
        original_start = (
            first.original_start
            + (start - first.start) * (first.original_end - first.original_start)
            / (first.end - first.start)
        )
        original_end = (
            last.original_start
            + (end - last.start) * (last.original_end - last.original_start)
            / (last.end - last.start)
        )
        return original_start / self.wav_rate, original_end / self.wav_rate


@dataclass(frozen=True)
class _Segment:
    text: str
    start_s: float
    end_s: float


def _read_wav(wav_bytes: bytes) -> tuple[np.ndarray, int]:
    if not isinstance(wav_bytes, bytes) or len(wav_bytes) < 12:
        raise ValueError("invalid PCM16 WAV")
    riff, size, form = struct.unpack_from("<4sI4s", wav_bytes)
    limit = 8 + size
    if riff != b"RIFF" or form != b"WAVE" or limit > len(wav_bytes):
        raise ValueError("invalid PCM16 WAV")
    offset = 12
    fmt = None
    data = None
    while offset + 8 <= limit:
        tag, length = struct.unpack_from("<4sI", wav_bytes, offset)
        start = offset + 8
        end = start + length
        offset = end + (length % 2)
        if offset > limit:
            raise ValueError("truncated WAV chunk")
        if tag == b"fmt ":
            if fmt is not None or length < 16:
                raise ValueError("invalid WAV format chunk")
            fmt = struct.unpack_from("<HHIIHH", wav_bytes, start)
            if fmt[0] == 0xFFFE and length >= 40:
                extension_size, valid_bits = struct.unpack_from("<HH", wav_bytes, start + 16)
                pcm_guid = bytes.fromhex("0100000000001000800000aa00389b71")
                if (
                    extension_size >= 22 and 18 + extension_size <= length
                    and valid_bits == 16 and wav_bytes[start + 24:start + 40] == pcm_guid
                ):
                    fmt = (1, *fmt[1:])
        elif tag == b"data":
            if data is not None:
                raise ValueError("multiple WAV data chunks")
            data = (start, length)
    if offset != limit or fmt is None or data is None:
        raise ValueError("incomplete PCM16 WAV")
    encoding, channels, rate, byte_rate, align, bits = fmt
    if (
        encoding != 1 or channels not in (1, 2) or not 8_000 <= rate <= 48_000
        or bits != 16 or align != channels * 2 or byte_rate != rate * align
    ):
        raise ValueError("unsupported PCM16 WAV format")
    start, length = data
    if length % align or length // align > 30 * rate:
        raise ValueError("invalid PCM16 length or WAV longer than 30 seconds")
    pcm = np.frombuffer(wav_bytes, dtype="<i2", count=length // 2, offset=start)
    samples = pcm.astype(np.float32) / 32768.0
    return samples.reshape(-1, channels).mean(axis=1), rate


def _runs(mask: np.ndarray, length: int):
    boundaries = np.r_[0, np.flatnonzero(mask[1:] != mask[:-1]) + 1, len(mask)]
    for first, last in zip(boundaries[:-1], boundaries[1:]):
        yield int(first) * FRAME_SAMPLES, min(int(last) * FRAME_SAMPLES, length), mask[first]


def _preprocess(wav_bytes: bytes) -> _Audio:
    samples, rate = _read_wav(wav_bytes)
    return _preprocess_samples(samples, rate)


def _preprocess_samples(samples: np.ndarray, rate: int) -> _Audio:
    frames = len(samples)
    if frames and rate != SAMPLE_RATE:
        divisor = math.gcd(rate, SAMPLE_RATE)
        samples = resample_poly(samples, SAMPLE_RATE // divisor, rate // divisor)
    empty = _Audio(np.empty(0, dtype=np.float32), samples, (), 0, rate, frames)
    if not frames:
        return empty
    length = len(samples)
    peak = float(np.max(np.abs(samples)))
    starts = np.arange(0, length, FRAME_SAMPLES)
    counts = np.minimum(FRAME_SAMPLES, length - starts)
    rms = np.sqrt(np.add.reduceat(samples ** 2, starts) / counts)
    floor = 10 ** (-50 / 20)
    if peak == 0 or rms.max() < floor:
        return empty
    speech = rms >= max(floor, rms.max() * 10 ** (-35 / 20))
    for start, end, voiced in _runs(speech, length):
        if voiced and end - start < 800:
            speech[start // FRAME_SAMPLES:(end + FRAME_SAMPLES - 1) // FRAME_SAMPLES] = False
    speech_samples = 0
    keep_start = 0
    kept = []
    for start, end, voiced in _runs(speech, length):
        if voiced:
            speech_samples += end - start
        elif end - start > 3200:
            if keep_start < start:
                kept.append((keep_start, start))
            keep_start = end
    if keep_start < length:
        kept.append((keep_start, length))
    pieces = []
    spans = []
    offset = 0
    for start, end in kept:
        next_offset = offset + end - start
        spans.append(_Span(offset, next_offset, start * rate // SAMPLE_RATE,
                           min(frames, end * rate // SAMPLE_RATE)))
        pieces.append(samples[start:end] / peak)
        offset = next_offset
    compact = np.concatenate(pieces) if pieces else empty.samples
    return _Audio(compact, samples, tuple(spans), speech_samples, rate, frames)


def _verified_checkpoint(repo: str, required: set[str]) -> Path:
    entry = json.loads(MANIFEST.read_text(encoding="utf-8"))[repo]
    revision, files = entry["revision"], entry["sha256"]
    if not re.fullmatch(r"[0-9a-f]{40}", revision) or not required <= files.keys():
        raise ValueError("invalid checkpoint manifest")
    directory = CHECKPOINTS / repo / revision
    for name, digest in files.items():
        if name in ("", ".", "..") or Path(name).name != name:
            raise ValueError("invalid checkpoint filename")
        with (directory / name).open("rb") as asset:
            if hashlib.file_digest(asset, "sha256").hexdigest() != digest:
                raise ValueError(f"checkpoint checksum mismatch for {name}")
    return directory


@cache
def _load_acoustic():
    import torch

    directory = _verified_checkpoint(AASIST, {"AASIST-L.conf", "AASIST-L.pth", "AASIST.py",
                                              "LICENSE", "NOTICE"})
    config = json.loads((directory / "AASIST-L.conf").read_text(encoding="utf-8"))
    spec = importlib.util.spec_from_file_location("_voice_aasist", directory / "AASIST.py")
    architecture = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(architecture)
    model = architecture.Model(config["model_config"])
    weights = torch.load(directory / "AASIST-L.pth", map_location="cpu", weights_only=True)
    model.load_state_dict(weights, strict=True)
    return model.to("cpu").eval()


@cache
def _load_whisper():
    from transformers import WhisperForConditionalGeneration, WhisperProcessor

    directory = _verified_checkpoint(
        WHISPER, {"model.safetensors", "config.json", "generation_config.json",
                  "preprocessor_config.json", "tokenizer_config.json", "vocab.json",
                  "merges.txt", "normalizer.json", "added_tokens.json", "special_tokens_map.json",
                  "tokenizer.json"},
    )
    processor = WhisperProcessor.from_pretrained(directory, local_files_only=True)
    model = WhisperForConditionalGeneration.from_pretrained(
        directory, local_files_only=True, use_safetensors=True,
    )
    return processor, model.to("cpu").eval()


def _score_acoustic(audio: _Audio) -> tuple[float, tuple[float, float]]:
    import torch

    with _acoustic_lock:
        model = _load_acoustic()
    # AASIST-L evaluates contiguous PCM. The waveform compacted for STT would
    # splice pauses and change the level of the signal seen by the classifier.
    length = len(audio.waveform)
    last_offset = max(0, length - WINDOW)
    offsets = list(range(0, last_offset + 1, HOP))
    if offsets[-1] != last_offset:
        offsets.append(last_offset)
    margins = []
    with torch.inference_mode():
        for start in offsets:
            window = audio.waveform[start:start + WINDOW]
            if len(window) < WINDOW:
                # Keep a short utterance contiguous without repeating its speech.
                window = np.pad(window, (0, WINDOW - len(window)))
            _, logits = model(torch.from_numpy(window).unsqueeze(0))
            if logits.shape != (1, 2) or not torch.isfinite(logits).all():
                raise ValueError("invalid AASIST-L logits")
            spoof, bona_fide = logits[0].tolist()
            margins.append(spoof - bona_fide)
    best = max(range(len(margins)), key=margins.__getitem__)
    start = offsets[best]
    # Use the observed lower quartile so one high-scoring window cannot
    # dominate the clip when the other windows give weaker evidence.
    margin = sorted(margins)[(len(margins) - 1) // 4]
    score = expit((margin - ACOUSTIC_MARGIN_OFFSET) / ACOUSTIC_TEMPERATURE)
    duration = audio.wav_frames / audio.wav_rate
    return float(score), (start / SAMPLE_RATE, min((start + WINDOW) / SAMPLE_RATE, duration))


def _pool_whisper(hidden, sample_counts):
    """Pool only encoder frames backed by audio (20 ms per frame)."""
    import torch

    hidden = hidden.float()
    lengths = torch.as_tensor(sample_counts, device=hidden.device)
    lengths = ((lengths + 319) // 320).clamp(min=1, max=hidden.shape[1])
    mask = torch.arange(hidden.shape[1], device=hidden.device) < lengths[:, None]
    mask = mask.unsqueeze(-1)
    mean = (hidden * mask).sum(dim=1) / lengths[:, None]
    variance = ((hidden - mean[:, None]).square() * mask).sum(dim=1) / lengths[:, None]
    return torch.cat((mean, variance.sqrt()), dim=1)


@cache
def _load_vi_probe():
    try:
        manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
        entry = manifest.get(VI_PROBE, {})
        digest = entry.get("sha256")
        if digest is None:
            return None
        if entry["encoder_revision"] != manifest[WHISPER]["revision"] or entry["format"] != VI_PROBE_FORMAT:
            raise ValueError("incompatible Vietnamese probe")
        import joblib

        with (CHECKPOINTS / VI_PROBE).open("rb") as artifact:
            if hashlib.file_digest(artifact, "sha256").hexdigest() != digest:
                raise ValueError("Vietnamese probe checksum mismatch")
            artifact.seek(0)
            probe = joblib.load(artifact)
        if probe["format"] != VI_PROBE_FORMAT or probe["encoder_revision"] != entry["encoder_revision"]:
            raise ValueError("invalid Vietnamese probe metadata")
        weights = np.asarray(probe["weights"], dtype=np.float64)
        offsets = np.asarray(probe["offsets"], dtype=np.float64)
        if (weights.ndim != 2 or not len(weights) or weights.shape[1] != 1024
                or offsets.shape != (len(weights),)
                or not np.isfinite(weights).all() or not np.isfinite(offsets).all()):
            raise ValueError("invalid Vietnamese probe weights")
        return weights, offsets
    except Exception:
        LOG.exception("Vietnamese probe unavailable; using AASIST-L")
        return None


def _transcribe(audio: _Audio, *, probe_result: list[float] | None = None) -> list[_Segment]:
    import torch

    with _whisper_lock:
        processor, model = _load_whisper()
    features = processor(audio.samples, sampling_rate=SAMPLE_RATE, return_tensors="pt",
                         return_attention_mask=True)
    prompt_ids = processor.get_prompt_ids(WHISPER_INITIAL_PROMPT, return_tensors="pt")
    probe = _load_vi_probe() if probe_result is not None else None
    with _whisper_lock, torch.inference_mode():
        # Whisper may retry decoding. Capture the first encoder output for this request.
        # Keep the hook scoped to generate so concurrent requests cannot share outputs.
        hook = None
        if probe is not None:
            def score_encoder(_module, _inputs, output):
                if not probe_result:
                    try:
                        pooled = _pool_whisper(output.last_hidden_state, [len(audio.samples)])
                        weights, offsets = probe
                        score = float(expit(weights @ pooled[0].cpu().numpy() + offsets).mean())
                        if math.isfinite(score):
                            probe_result.append(score)
                    except Exception:
                        LOG.exception("Vietnamese probe inference failed; using AASIST-L")

            hook = model.get_encoder().register_forward_hook(score_encoder)
        try:
            output = model.generate(
                **features, task="transcribe", language="vi", do_sample=False, num_beams=1,
                prompt_ids=prompt_ids, return_timestamps=True, return_segments=True,
            )
        finally:
            if hook is not None:
                hook.remove()
    segments = []
    length = len(audio.samples)
    for segment in output["segments"][0]:
        text = processor.decode(segment["tokens"], skip_special_tokens=True).strip()
        start = max(0, round(float(segment["start"]) * SAMPLE_RATE))
        end = min(length, round(float(segment["end"]) * SAMPLE_RATE))
        if text and start < end:
            segments.append(_Segment(text, *audio.interval(start, end)))
    return segments


_TOKEN = re.compile(r"\w+|[^\w\s]", re.UNICODE)
_NEGATION = re.compile(r"\b(?:đừng|không được|tuyệt đối không|cảnh giác)\b")
_URGENCY = re.compile(r"\b(?:ngay|gấp|lập tức|tài khoản mới)\b")
_OTP_VARIANTS = {
    ("ô", "tê", "pê"),
    ("o", "tê", "pê"),
    ("ô", "tê", "bê"),
    ("o", "t", "p"),
    ("mã", "xác", "thực"),
    ("mã", "bảo", "mật"),
}
_RULES = (
    ("request_otp", (("đọc",), ("gửi",), ("cung", "cấp"), ("cho", "biết"), ("cho", "xin")),
     (("otp",),), 0.90),
    ("request_transfer", (("chuyển",), ("gửi",)), (("tiền",), ("khoản",)), 0.55),
)
_AUTHORITY = r"công an|cảnh sát|viện kiểm sát|tòa án|toà án|vneid"
_ACCOUNT_ACTION = r"khóa tài khoản|khoá tài khoản|cập nhật sinh trắc học"
_FEE = r"đóng phí|nộp phí|thanh toán phí"
_EMERGENCY = r"cấp cứu|tai nạn"
_SECRECY = r"giữ bí mật|không nói với ai|không được nói với ai"
_PAYMENT = rf"chuyển (?:tiền|khoản)|gửi tiền|{_FEE}|đóng viện phí|nộp viện phí"
_LOAN_TOPIC = "urgent_loan_impersonation"
_LOAN_REQUEST = re.compile(
    r"\b(?:chuyển khoản|cho (?:anh|chị|em|mình|tớ|cháu|con|cô|chú) vay|"
    r"(?:chuyển|gửi|bắn|ứng|vay|mượn|trả|đưa|xoay|cho vay)(?: \w+){0,5} "
    r"(?:tiền|một khoản|khoản (?:này|đó)|(?:\d+|mấy|vài|một|hai|ba|bốn|năm|sáu|bảy|tám|chín|mười) "
    r"(?:triệu|trăm|nghìn|ngàn|đồng|tỷ))|"
    r"(?:vay|mượn|ứng) (?:gấp |đỡ |hộ |giúp )?(?:một ít|ít tiền)|"
    r"(?:gửi|đọc|cung cấp|cho biết|cho xin|xin)(?: \w+){0,4} "
    r"(?:số tài khoản|thông tin tài khoản|số thẻ|mã otp|mã xác thực))\b"
)
_CONTEXT_RULES = tuple(
    (code, re.compile(rf"\b(?:{cue})\b"), re.compile(rf"\b(?:{companion})\b"), score)
    for code, cue, companion, score in (
        ("impersonate_authority", r"điều tra|lệnh bắt|rửa tiền|tạm giữ", _AUTHORITY, 0.80),
        ("pressure_account", _ACCOUNT_ACTION, r"ngân hàng|nhà mạng", 0.60),
        ("pressure_account", _ACCOUNT_ACTION, r"ngay|gấp|lập tức|nếu không|qua (?:link|đường dẫn)", 0.76),
        ("request_fee", _FEE, r"ngân hàng|nhà mạng|điện lực|shipper|giao hàng|(?:nhận )?bưu phẩm", 0.76),
        ("emergency_pressure", _EMERGENCY, rf"{_PAYMENT}|{_SECRECY}", 0.85),
        ("demand_secrecy", _SECRECY, rf"{_AUTHORITY}|{_PAYMENT}|{_ACCOUNT_ACTION}", 0.80),
        (_LOAN_TOPIC, r"cho (?:anh|chị|em|mình|tớ|cháu|con|cô|chú) (?:vay|mượn)|"
         r"(?:vay|mượn|ứng) (?:đỡ |hộ |giúp )?(?:tiền|một khoản|một ít)",
         r"cần gấp|đang kẹt|đang cần tiền|đổi số|tiền trong tài khoản|ngay bây giờ", 0.78),
        ("job_scam", r"tuyển cộng tác viên|làm nhiệm vụ|việc làm online|xuất khẩu lao động",
         r"ứng tiền|đóng cọc|nộp phí|phí giữ chỗ|nạp tiền", 0.80),
        ("financial_scam", r"cam kết (?:lợi nhuận|lãi)|bảo đảm (?:lời|lãi)|bao lỗ|nhân đôi vốn",
         r"đầu tư|chứng khoán|cổ phiếu|tiền ảo|góp vốn|sàn|coin", 0.82),
    )
)


_SEMANTIC_TOKEN = re.compile(r"\d+(?:[.,]\d+)+|\w+|[^\w\s]")


def _clauses(segments: list[_Segment], *, keep_commas: bool = False, preserve_case: bool = False):
    clause = []
    previous = None
    for segment in segments:
        if previous is not None and segment.start_s - previous.end_s > 1:
            yield clause
            clause = []
        text = unicodedata.normalize("NFC", segment.text)
        tokens = _SEMANTIC_TOKEN.findall(text) if preserve_case else _TOKEN.findall(text.lower())
        for token in tokens:
            if token[0].isalnum() or (keep_commas and token == "," and clause):
                clause.append((token, segment, segment))
            elif clause:
                yield clause
                clause = []
        previous = segment
    if clause:
        yield clause


def _affirmed_matches(pattern: re.Pattern, text: str):
    for match in pattern.finditer(text):
        prefix = text[:match.start()].rsplit(",", 1)[-1]
        if not _NEGATION.search(prefix):
            yield text.count(" ", 0, match.start()), text.count(" ", 0, match.end())


def _scenario_matches(segments: list[_Segment]):
    for clause in _clauses(segments, keep_commas=True):
        text = " ".join(word for word, _, _ in clause)
        for code, cue, companion, score in _CONTEXT_RULES:
            if code == _LOAN_TOPIC and next(_affirmed_matches(_LOAN_REQUEST, text), None) is None:
                continue
            companions = list(_affirmed_matches(companion, text))
            for first, last in _affirmed_matches(cue, text):
                for other_first, other_last in companions:
                    if max(first - other_last, other_first - last) <= 12:
                        start = clause[min(first, other_first)][1].start_s
                        end = clause[max(last, other_last)][2].end_s
                        yield score, Evidence(code, start, end)


def _score_context(segments: list[_Segment]) -> tuple[float | None, tuple[Evidence, ...]]:
    """Score explicit lexical rules."""
    score = None
    evidence = []
    for clause in _clauses(segments):
        words = [word for word, _, _ in clause]
        for i in range(len(words) - 3, -1, -1):
            if tuple(words[i:i + 3]) in _OTP_VARIANTS:
                words[i:i + 3] = ["otp"]
                clause[i:i + 3] = [("otp", clause[i][1], clause[i + 2][2])]
        score = 0.0 if score is None else score
        text = " ".join(words)
        warning = _NEGATION.search(text)
        affirmed_words = text.count(" ", 0, warning.start()) if warning else len(words)
        urgency = _URGENCY.search(" ".join(words[:affirmed_words]))
        urgency_bounds = (
            (text.count(" ", 0, urgency.start()), text.count(" ", 0, urgency.end()))
            if urgency else None
        )
        for i in range(affirmed_words):
            for code, verbs, objects, base in _RULES:
                for verb in verbs:
                    if tuple(words[i:i + len(verb)]) != verb:
                        continue
                    after_verb = i + len(verb)
                    # The object may start up to five words after the verb ends.
                    for j in range(after_verb, min(affirmed_words, after_verb + 5)):
                        for obj in objects:
                            end = j + len(obj)
                            if tuple(words[j:end]) != obj:
                                continue
                            first, last = i, end - 1
                            rule_score = base
                            if code == "request_transfer" and urgency_bounds:
                                first = min(first, urgency_bounds[0])
                                last = max(last, urgency_bounds[1])
                                rule_score = 0.85
                            score = max(score, rule_score)
                            match = Evidence(code, clause[first][1].start_s, clause[last][2].end_s)
                            if match not in evidence:
                                evidence.append(match)
    for rule_score, match in _scenario_matches(segments):
        score = max(score or 0.0, rule_score)
        if match not in evidence:
            evidence.append(match)
    return score, tuple(evidence)


_SEMANTIC_SCENARIOS = (
    ("request_otp", "Anh đọc giúp em mã OTP của ngân hàng vừa gửi về điện thoại."),
    ("request_otp", "Anh ơi, cho em xin mã OTP ngân hàng vừa gửi về máy nhé."),
    ("request_otp", "Cho em biết dãy số xác nhận trong tin nhắn để em xác minh tài khoản."),
    ("request_otp", "Chị nói lại sáu con số vừa nhận để em hoàn tất xác thực giao dịch."),
    ("impersonate_authority", "Tôi gọi từ cơ quan công an, anh đang liên quan đến một vụ án."),
    ("impersonate_authority", "Tôi là cán bộ tòa án, chị phải làm theo hướng dẫn để tránh bị bắt."),
    ("impersonate_authority", "Tôi bên cơ quan điều tra, tên anh có trong hồ sơ một vụ án."),
    ("pressure_account", "Em bên bộ phận hỗ trợ của ngân hàng, anh làm theo ngay để tài khoản khỏi bị phong tỏa."),
    ("request_transfer", "Anh chuyển tiền vào tài khoản này ngay, nếu chậm thì không giải quyết được."),
    ("request_transfer", "Nộp ngay số tiền đó vào số tài khoản tôi vừa gửi, không còn thời gian."),
)
_BENIGN_CONTEXT = (
    "Chào bạn, hôm nay có muốn đi chơi cùng mình không?",
    "Hôm nay trời nắng, đường phố đông người.",
    "Chào bạn, chúc bạn một buổi sáng tốt lành.",
    "Ngân hàng gửi mã OTP để bạn tự nhập trong ứng dụng.",
    "Mã OTP của ngân hàng sẽ được gửi về điện thoại đã đăng ký.",
    "Điện thoại của tôi vừa nhận thông báo về việc xác minh tài khoản.",
    "Tôi gọi để đặt lịch hẹn với nhân viên ngân hàng.",
    "Không chia sẻ mã xác thực ngân hàng cho bất kỳ ai.",
    "Tôi vừa chuyển tiền để thanh toán hóa đơn.",
    "Tôi đọc tin tức về một vụ án đang được cơ quan công an điều tra.",
)


def _reference_texts():
    return [text for _, text in _SEMANTIC_SCENARIOS] + list(_BENIGN_CONTEXT)


# Proper-name spans are identified from orthography and surrounding entity
# roles. The lowercase location slot covers transcripts with missing casing.
_UPPER = "A-ZÀ-ÖØ-ÞĂĐĨŨƠƯ" + "".join(chr(i) for i in range(0x1EA0, 0x1EFA, 2))
_NAME = rf"[{_UPPER}][^\W_]*(?:[-'][^\W_]+)*"
_PROPER_NAME = rf"{_NAME}(?:[ -]+{_NAME}){{0,4}}"
_ORG_CUE = r"ngân hàng|công ty|tập đoàn|tổ chức|quỹ|nhà mạng|bank"
_ORGANIZATION = re.compile(rf"\b((?i:{_ORG_CUE})\s+){_PROPER_NAME}\b")
_BRANDED_ORGANIZATION = re.compile(rf"\b{_PROPER_NAME}\s+(?i:bank|corporation|inc|ltd)\b")
_LOCATION_CUE = r"ở bên|bay sang|sang|đến|tới|ở|tại|qua|bên|thành phố|tỉnh|quận|huyện|nước"
_LOCATION = re.compile(rf"\b((?i:{_LOCATION_CUE})\s+){_PROPER_NAME}\b")
_LOCATION_SLOT = re.compile(
    r"\b((?:ở bên|sang|tại|bên)\s+)"
    r"(?!(?:anh|chị|em|mình|tôi|bạn|kia|nhà|đó|này)\b)"
    r"([a-z]+(?:[- ][a-z]+){0,2})(?=\s*(?:,|$)|\s+(?:việc|làm|không)\b)", re.IGNORECASE,
)
_NUMBER_WORD = r"không|một|hai|ba|bốn|tư|năm|sáu|bảy|tám|chín|mười|mươi|mốt|lăm|linh|lẻ|vài|chục"
_AMOUNT_UNIT = r"trăm|nghìn|ngàn|triệu|tỷ|tỉ"
_CURRENCY = r"đồng|đô(?: la)?|vnđ|vnd|usd|eur|euro"
_MONEY = re.compile(
    rf"(?i)(?<!\w)(?:[$€₫]\s*\d+(?:[.,]\d+)*|"
    rf"(?:\d+(?:[.,]\d+)*|(?:{_NUMBER_WORD})(?:\s+(?:{_NUMBER_WORD}|{_AMOUNT_UNIT})){{0,8}}?)"
    rf"(?:\s*(?:{_CURRENCY})\b|(?:\s+(?:{_AMOUNT_UNIT}))+(?:\s+(?:{_CURRENCY}))?\b))"
)


def _delexicalize(text: str) -> str:
    text = unicodedata.normalize("NFC", text)
    text = _MONEY.sub("[SỐ_TIỀN]", text)
    text = _ORGANIZATION.sub(r"\1[TỔ_CHỨC]", text)
    text = _BRANDED_ORGANIZATION.sub("[TỔ_CHỨC]", text)
    text = _LOCATION.sub(r"\1[ĐỊA_ĐIỂM]", text)
    return _LOCATION_SLOT.sub(r"\1[ĐỊA_ĐIỂM]", text)


def _text_views(text: str) -> tuple[str, str]:
    return text.lower(), _delexicalize(text).lower().replace(
        "[địa_điểm]", "[ĐỊA_ĐIỂM]",
    ).replace("[tổ_chức]", "[TỔ_CHỨC]").replace("[số_tiền]", "[SỐ_TIỀN]")


def _embed(tokenizer, model, texts):
    import torch

    with torch.inference_mode():
        inputs = tokenizer([f"query: {text}" for text in texts], padding=True, truncation=True,
                           max_length=E5_MAX_LENGTH, return_tensors="pt").to(model.device)
        hidden = model(**inputs).last_hidden_state.float()
        mask = inputs.attention_mask[..., None]
        pooled = (hidden * mask).sum(dim=1) / mask.sum(dim=1)
        return torch.nn.functional.normalize(pooled, dim=1).cpu()


def _load_e5():
    import torch
    from transformers import AutoModel, AutoTokenizer

    device = "cuda" if torch.cuda.is_available() else "cpu"
    name = torch.cuda.get_device_name() if device == "cuda" else "CPU"
    LOG.info("Semantic encoder device: %s (%s)", name, device)
    directory = _verified_checkpoint(
        EMBEDDING, {"model.safetensors", "config.json", "tokenizer.json",
                    "tokenizer_config.json", "special_tokens_map.json", "sentencepiece.bpe.model"},
    )
    tokenizer = AutoTokenizer.from_pretrained(directory, local_files_only=True)
    model = AutoModel.from_pretrained(
        directory, local_files_only=True, use_safetensors=True,
    ).to(device=device, dtype=torch.float16 if device == "cuda" else torch.float32).eval()
    return tokenizer, model


@dataclass(frozen=True)
class _TextProbe:
    anchors: np.ndarray
    reference_anchors: np.ndarray
    centroids: np.ndarray
    topics: tuple[str, ...]
    weights: np.ndarray
    offset: float
    calibration_weights: np.ndarray
    calibration_offsets: np.ndarray


def _intent_centroids(anchors, topics):
    labels = np.asarray(topics)
    centers = np.stack([anchors[labels == topic].mean(axis=0) for topic in (*SCAM_TEXT_TOPICS, "normal")])
    return centers / np.linalg.norm(centers, axis=1, keepdims=True)


def _load_scam_text_probe(dimension: int) -> _TextProbe | None:
    try:
        manifest = json.loads(MANIFEST.read_text(encoding="utf-8"))
        entry = manifest.get(SCAM_TEXT_PROBE)
        if entry is None:
            return None
        revision = manifest[EMBEDDING]["revision"]
        if entry["encoder_revision"] != revision or entry["format"] != SCAM_TEXT_FORMAT:
            raise ValueError("incompatible scam text probe")
        import joblib

        with (CHECKPOINTS / SCAM_TEXT_PROBE).open("rb") as artifact:
            if hashlib.file_digest(artifact, "sha256").hexdigest() != entry["sha256"]:
                raise ValueError("scam text probe checksum mismatch")
            artifact.seek(0)
            probe = joblib.load(artifact)
        if probe["format"] != SCAM_TEXT_FORMAT or probe["encoder_revision"] != revision:
            raise ValueError("invalid scam text probe metadata")
        anchors = np.asarray(probe["anchors"], dtype=np.float32)
        reference_anchors = np.asarray(probe["reference_anchors"], dtype=np.float32)
        topics = tuple(probe["topics"])
        weights = np.asarray(probe["weights"], dtype=np.float32)
        offset = float(probe["offset"])
        calibration_weights = np.asarray(probe["calibration_weights"], dtype=np.float32)
        calibration_offsets = np.asarray(probe["calibration_offsets"], dtype=np.float32)
        n = len(SCAM_TEXT_TOPICS)
        if (anchors.shape != (len(topics), dimension)
                or reference_anchors.shape != (len(_reference_texts()), dimension)
                or not np.allclose(np.linalg.norm(reference_anchors, axis=1), 1, atol=1e-4)
                or set(topics) != {*SCAM_TEXT_TOPICS, "normal"}
                or weights.shape != (dimension,) or not np.isfinite(weights).all()
                or not np.isfinite(offset)
                or calibration_weights.shape != (n, 3) or not np.isfinite(calibration_weights).all()
                or calibration_offsets.shape != (n,) or not np.isfinite(calibration_offsets).all()
                or not np.allclose(np.linalg.norm(anchors, axis=1), 1, atol=1e-4)):
            raise ValueError("invalid scam text probe vectors")
        return _TextProbe(anchors, reference_anchors, _intent_centroids(anchors, topics), topics, weights, offset,
                          calibration_weights, calibration_offsets)
    except Exception:
        LOG.exception("Scam text probe unavailable; using original semantic anchors")
        return None


@cache
def _load_embedding():
    tokenizer, model = _load_e5()
    probe = _load_scam_text_probe(model.config.hidden_size)
    if probe is not None:
        return tokenizer, model, probe
    return tokenizer, model, _embed(tokenizer, model, _reference_texts()).numpy()


def _semantic_clauses(segments: list[_Segment]):
    for clause in _clauses(segments, keep_commas=True, preserve_case=True):
        text = " ".join(word for word, _, _ in clause)
        if len(clause) >= 3 and not _NEGATION.search(text.lower()):
            yield text, clause


def _intent_features(vectors, anchors, centroids, topics, weights, offset):
    labels = np.asarray(topics)
    similarities = np.einsum("bd,ad->ba", vectors, anchors)
    centroid_similarity = np.einsum("bd,ad->ba", vectors, centroids)
    top_k = []
    for topic in (*SCAM_TEXT_TOPICS, "normal"):
        group = similarities[:, labels == topic]
        k = min(3, group.shape[1])
        top_k.append(np.partition(group, -k, axis=1)[:, -k:].mean(axis=1))
    top_k = np.stack(top_k, axis=1)
    # Use relative cosine margins because E5 cosines are tightly clustered.
    shape = centroid_similarity[:, :-1].shape
    return np.stack((
        np.broadcast_to((np.einsum("bd,d->b", vectors, weights) + offset)[:, None], shape),
        100 * (centroid_similarity[:, :-1] - centroid_similarity[:, -1:]),
        100 * (top_k[:, :-1] - top_k[:, -1:]),
    ), axis=-1)


def _score_text_vectors(vectors: np.ndarray, probe: _TextProbe):
    features = _intent_features(vectors, probe.anchors, probe.centroids, probe.topics, probe.weights, probe.offset)
    return expit(np.einsum("btf,tf->bt", features, probe.calibration_weights) + probe.calibration_offsets)


def _score_reference_vectors(vectors, anchors):
    similarities = np.einsum("bd,ad->ba", vectors, anchors)
    scenario_count = len(_SEMANTIC_SCENARIOS)
    scenario = similarities[:, :scenario_count].argmax(axis=1)
    scam = similarities[np.arange(len(vectors)), scenario]
    benign = similarities[:, scenario_count:].max(axis=1)
    # Preserve scores for the existing high-similarity scenarios.
    scores = np.clip((scam - benign - 0.01) / 0.023, 0.0, 0.95)
    scores[scam < 0.88] = 0.0
    return scores, scenario


def _score_dual_view(vectors: np.ndarray, probe: _TextProbe) -> np.ndarray:
    scores = _score_text_vectors(vectors, probe).reshape(-1, 2, len(SCAM_TEXT_TOPICS)).max(axis=1)
    # Preserve the high-confidence OTP reference path for degraded ASR output.
    # A benign reference competes with the scam prototypes before this cutoff.
    reference_scores, scenarios = _score_reference_vectors(vectors[::2], probe.reference_anchors)
    otp = np.array([_SEMANTIC_SCENARIOS[i][0] == "request_otp" for i in scenarios])
    eligible = otp & (reference_scores >= SCAM_TEXT_HIGH)
    intent = SCAM_TEXT_TOPICS.index("request_otp")
    scores[eligible, intent] = np.maximum(scores[eligible, intent], reference_scores[eligible])
    return scores


def _score_semantic(segments: list[_Segment]) -> tuple[float, Evidence | None]:
    candidates = list(_semantic_clauses(segments))
    if not candidates:
        return 0.0, None
    texts, clauses = zip(*candidates)

    with _embedding_lock:
        tokenizer, model, references = _load_embedding()
    views = [view for text in texts for view in _text_views(text)]
    vector_batches = [
        _embed(tokenizer, model, views[start:start + E5_BATCH_SIZE]).numpy()
        for start in range(0, len(views), E5_BATCH_SIZE)
    ]
    vectors = np.concatenate(vector_batches)
    if not np.isfinite(vectors).all():
        raise ValueError("invalid context embedding")
    if isinstance(references, _TextProbe):
        scores = _score_dual_view(vectors, references)
        best, intent = np.unravel_index(scores.argmax(), scores.shape)
        score = float(scores[best, intent])
        code = SCAM_TEXT_TOPICS[intent] if score >= 0.40 else None
    else:
        scores, scenarios = _score_reference_vectors(vectors[::2], references)
        best = int(scores.argmax())
        score = float(scores[best])
        code = _SEMANTIC_SCENARIOS[scenarios[best]][0] if score > 0 else None
    if code is None:
        return score, None
    clause = clauses[best]
    return score, Evidence(code, clause[0][1].start_s, clause[-1][2].end_s)


def _score_hybrid_context(segments: list[_Segment]) -> tuple[float | None, tuple[Evidence, ...]]:
    lexical, evidence = _score_context(segments)
    if lexical is None:
        return None, evidence
    try:
        semantic, match = _score_semantic(segments)
    except Exception:
        LOG.exception("Semantic context inference failed; using lexical rules")
        return lexical, evidence
    if match is not None and semantic > lexical and match not in evidence:
        evidence += (match,)
    return max(lexical, semantic), evidence


@cache
def _load_isolator(model_path: str):
    from harmochrono import VoiceIsolator

    return VoiceIsolator(model_path, threads=4)


def _isolate_context(samples: np.ndarray, rate: int) -> _Audio | None:
    model_path = os.environ.get("HARMOCHRONO_MODEL")
    if not model_path or rate != 48_000 or not 0 < len(samples) <= 5 * rate:
        return None
    try:
        with _isolation_lock:
            cleaned = _load_isolator(model_path).process_array(samples, sample_rate=rate)
        if cleaned.shape != samples.shape or not np.isfinite(cleaned).all():
            raise ValueError("invalid HarmoChrono output")
        return _preprocess_samples(cleaned, rate)
    except Exception:
        LOG.exception("HarmoChrono failed, using original audio for context")
        return None


def analyze_voice(
    wav_bytes: bytes, *, source_sample_rate_hz: int | None = None, enhance_context: bool = False,
) -> VoiceResult:
    """Analyze a WAV locally. Raise ValueError for malformed or unsupported media."""
    if source_sample_rate_hz is not None and (
        type(source_sample_rate_hz) is not int or source_sample_rate_hz <= 0
    ):
        raise ValueError("invalid source sample rate")
    started = perf_counter()
    samples, rate = _read_wav(wav_bytes)
    audio = _preprocess_samples(samples, rate)
    preprocessing_ms = (perf_counter() - started) * 1000
    started = perf_counter()
    source_rate = source_sample_rate_hz or audio.wav_rate
    voice = context = interval = None
    evidence = ()
    branches = dict.fromkeys(("voice", "context"), "insufficient_quality")
    if audio.speech_samples >= SAMPLE_RATE:
        try:
            voice, interval = _score_acoustic(audio)
            branches["voice"] = "ok"
        except Exception:
            LOG.exception("AASIST-L inference failed")
            branches["voice"] = "model_unavailable"
    acoustic_ms = (perf_counter() - started) * 1000
    started = perf_counter()
    isolated = _isolate_context(samples, rate) if enhance_context else None
    isolation_ms = (perf_counter() - started) * 1000
    transcription_ms = context_ms = 0.0
    context_audio = isolated if isolated is not None else audio
    probe_result = []
    if context_audio.speech_samples >= SAMPLE_RATE // 2:
        started = perf_counter()
        try:
            if isolated is None and audio.speech_samples >= SAMPLE_RATE:
                segments = _transcribe(audio, probe_result=probe_result)
            else:
                segments = _transcribe(context_audio)
            transcription_ms = (perf_counter() - started) * 1000
            started = perf_counter()
            context, evidence = _score_hybrid_context(segments)
            context_ms = (perf_counter() - started) * 1000
            if context is not None:
                branches["context"] = "ok"
        except Exception:
            LOG.exception("Whisper inference failed")
            branches["context"] = "model_unavailable"
    LOG.info(
        "Voice timing ms preprocess=%.1f acoustic=%.1f isolation=%.1f transcription=%.1f context=%.1f",
        preprocessing_ms, acoustic_ms, isolation_ms, transcription_ms, context_ms,
    )
    vi_probe_score = probe_result[0] if probe_result else None
    if vi_probe_score is not None:
        voice = (vi_probe_score if voice is None
                 else VI_PROBE_WEIGHT * vi_probe_score + (1 - VI_PROBE_WEIGHT) * voice)
        branches["voice"] = "ok"
    voice_signal_score = voice
    # The API uses the maximum branch score and starts high risk at 0.70.
    if voice is not None and context is not None and context < BENIGN_INTENT_THRESHOLD:
        voice = min(voice, BENIGN_VOICE_SCORE_CAP)
    if voice is not None or context is not None:
        status = "analyzed"
    elif "model_unavailable" in branches.values():
        status = "model_unavailable"
    else:
        status = "insufficient_quality"
    return VoiceResult(
        status, voice, context, branches, tuple(dict.fromkeys(item.rule for item in evidence)),
        evidence, interval, audio.wav_frames / audio.wav_rate, source_rate, source_rate <= 8000,
        "harmochrono" if isolated is not None else "original", vi_probe_score, voice_signal_score,
    )
