"""Analyze JPEG frames, PCM16 audio, or both."""

import base64
from dataclasses import asdict
import json
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler
from math import isfinite
from statistics import mean

from src.detector import B0_SPRINT, face_model_name, predict_frame
from src.media import check_media
from src.timing import measure
from src.voice_detector import analyze_voice


MAX_REQUEST_BYTES = 4 * 1024 * 1024
PEAK_SCORE_WEIGHT = 0.5
UNCERTAIN_RISK_THRESHOLD = 0.4
HIGH_RISK_THRESHOLD = 0.7
# models/artifacts/rtfs-sprint/validation-lock.json, winner.threshold
B0_SPRINT_CLIP_HIGH_THRESHOLD = 0.8256697605053585


def send_json(request, status, result, *, timings=None):
    body = json.dumps(result).encode("utf-8")
    request.send_response(status)
    request.send_header("Content-Type", "application/json")
    request.send_header("Content-Length", str(len(body)))
    request.send_header("Cache-Control", "no-store")
    if timings:
        request.send_header("Server-Timing", ", ".join(
            f"{stage};dur={elapsed:.1f}" for stage, elapsed in timings.items()
        ))
    request.end_headers()
    request.wfile.write(body)


def fuse_scores(face, voice, context, *, branches=None, reason_codes=(), evidence=(),
                face_high_threshold=HIGH_RISK_THRESHOLD):
    """Combine available branch scores and retain the branch outcomes."""
    scores = {"face": face, "voice": voice, "context": context}
    states = {}
    for name, score in scores.items():
        valid = score is not None and isfinite(score) and 0 <= score <= 1
        state = (branches or {}).get(name, "ok" if valid else "absent")
        if state == "ok" and not valid:
            state = "model_unavailable"
        states[name] = state
        scores[name] = score if state == "ok" else None

    score = max((value for value in scores.values() if value is not None), default=None)
    if score is None:
        status = ("model_unavailable" if "model_unavailable" in states.values()
                  else "insufficient_quality")
        risk_level = None
    else:
        status = "analyzed"
        if any(
            value is not None and value >= (face_high_threshold if name == "face" else HIGH_RISK_THRESHOLD)
            for name, value in scores.items()
        ):
            risk_level = "high"
        elif score >= UNCERTAIN_RISK_THRESHOLD:
            risk_level = "uncertain"
        else:
            risk_level = "low"

    return {
        "status": status,
        "risk_level": risk_level,
        "score": score,
        "face_fake_score": scores["face"],
        "voice_fake_score": scores["voice"],
        "scam_intent_score": scores["context"],
        "branches": states,
        "reason_codes": list(reason_codes) if states["context"] == "ok" else [],
        "evidence": [asdict(item) for item in evidence] if states["context"] == "ok" else [],
    }


def _score_face(request, frames, timings=None, *, min_scored_frames=1):
    scores = []
    try:
        for frame in frames:
            score = predict_frame(frame, timings=timings)
            if score is not None:
                scores.append(score)
    except Exception as exc:
        request.log_error("Detector unavailable: %s", exc)
        return None, "model_unavailable"
    if len(scores) < min_scored_frames:
        return None, "insufficient_quality"
    score = (1 - PEAK_SCORE_WEIGHT) * mean(scores) + PEAK_SCORE_WEIGHT * max(scores)
    return score, "ok"


def _analyze(request, payload, timings=None):
    if not isinstance(payload, dict):
        raise ValueError("expected a JSON object")
    if "media_type" not in payload and isinstance(payload.get("frames"), list):
        media_type = "image" if len(payload["frames"]) == 1 else "video"
        payload = {**payload, "media_type": media_type}
    media_type = payload.get("media_type")
    b0_clip = media_type == "video" and face_model_name() == B0_SPRINT
    face_high_threshold = B0_SPRINT_CLIP_HIGH_THRESHOLD if b0_clip else HIGH_RISK_THRESHOLD
    min_scored_frames = 2 if b0_clip else 1
    has_audio = "audio_wav" in payload
    enhance_context = payload.get("enhance_context", False)
    if "enhance_context" in payload and (media_type != "audio" or type(enhance_context) is not bool):
        raise ValueError("expected a boolean enhance_context on audio requests")
    if (media_type == "audio" and ("frames" in payload or not has_audio)
            or has_audio and media_type not in ("audio", "video")
            or "source_sample_rate_hz" in payload and not has_audio):
        raise ValueError("invalid media fields")
    frames = None
    if media_type != "audio":
        with measure(timings, "jpeg"):
            frames = check_media(payload, return_frames=True)
    if has_audio:
        encoded_wav = payload["audio_wav"]
        if not isinstance(encoded_wav, str) or not encoded_wav:
            raise ValueError("expected a base64 WAV")
        source_rate = payload.get("source_sample_rate_hz")
        if "source_sample_rate_hz" in payload and type(source_rate) is not int:
            raise ValueError("expected an integer source sample rate")
        wav = base64.b64decode(encoded_wav, validate=True)
        voice = analyze_voice(wav, source_sample_rate_hz=source_rate, enhance_context=enhance_context)
        with measure(timings, "face_total"):
            face_score, face_state = (None, "absent") if frames is None else _score_face(
                request, frames, timings, min_scored_frames=min_scored_frames,
            )
        result = fuse_scores(
            face_score, voice.voice_fake_score, voice.scam_intent_score,
            branches={"face": face_state, **voice.branches},
            reason_codes=voice.reason_codes, evidence=voice.evidence,
            face_high_threshold=face_high_threshold,
        )
        result["voice_signal_score"] = voice.voice_signal_score
        if enhance_context:
            result["context_audio"] = voice.context_audio
        return result

    with measure(timings, "face_total"):
        face_score, face_state = _score_face(request, frames, timings, min_scored_frames=min_scored_frames)
    result = fuse_scores(
        face_score, None, None, branches={"face": face_state}, face_high_threshold=face_high_threshold,
    )
    if result["status"] == "analyzed":
        return {key: result[key] for key in ("status", "score", "risk_level")}
    return {"status": result["status"]}


def handle_analysis(request):
    if request.headers.get_content_type() != "application/json":
        send_json(request, HTTPStatus.UNSUPPORTED_MEDIA_TYPE, {"status": "invalid_media"})
        return

    try:
        length = int(request.headers.get("Content-Length", ""))
        if length > MAX_REQUEST_BYTES:
            send_json(request, HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"status": "payload_too_large"})
            return
        if length <= 0 or request.headers.get("Transfer-Encoding"):
            raise ValueError("invalid request length")
        body = request.rfile.read(length)
        if len(body) != length:
            raise ValueError("incomplete request body")
        timings = {}
        with measure(timings, "api"):
            result = _analyze(request, json.loads(body), timings)
    except (ValueError, RecursionError, TimeoutError):
        send_json(request, HTTPStatus.BAD_REQUEST, {"status": "invalid_media"})
        return

    status = HTTPStatus.SERVICE_UNAVAILABLE if result["status"] == "model_unavailable" else HTTPStatus.OK
    send_json(request, status, result, timings=timings)


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        handle_analysis(self)
