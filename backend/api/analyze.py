"""Validate submitted JPEG frames and analyze their deepfake risk."""

import json
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler
from statistics import mean

from src.detector import predict_frame
from src.media import check_media


MAX_REQUEST_BYTES = 4 * 1024 * 1024
PEAK_SCORE_WEIGHT = 0.5
UNCERTAIN_RISK_THRESHOLD = 0.4
HIGH_RISK_THRESHOLD = 0.7


def send_json(request, status, result):
    body = json.dumps(result).encode("utf-8")
    request.send_response(status)
    request.send_header("Content-Type", "application/json")
    request.send_header("Content-Length", str(len(body)))
    request.send_header("Cache-Control", "no-store")
    request.end_headers()
    request.wfile.write(body)


def handle_analysis(request):
    if request.headers.get_content_type() != "application/json":
        send_json(request, HTTPStatus.UNSUPPORTED_MEDIA_TYPE, {"status": "invalid_media"})
        return

    try:
        length = int(request.headers.get("Content-Length", ""))
        if length <= 0:
            raise ValueError("invalid request length")
        if length > MAX_REQUEST_BYTES:
            send_json(request, HTTPStatus.REQUEST_ENTITY_TOO_LARGE, {"status": "payload_too_large"})
            return
        frames = check_media(json.loads(request.rfile.read(length)), return_frames=True)
    except (ValueError, RecursionError):
        send_json(request, HTTPStatus.BAD_REQUEST, {"status": "invalid_media"})
        return

    if not frames:
        send_json(request, HTTPStatus.OK, {"status": "insufficient_quality"})
        return

    try:
        scores = [predict_frame(frame) for frame in frames]
    except Exception as exc:
        request.log_error("Detector unavailable: %s", exc)
        send_json(request, HTTPStatus.SERVICE_UNAVAILABLE, {"status": "model_unavailable"})
        return

    score = (1 - PEAK_SCORE_WEIGHT) * mean(scores) + PEAK_SCORE_WEIGHT * max(scores)
    if score >= HIGH_RISK_THRESHOLD:
        risk_level = "high"
    elif score >= UNCERTAIN_RISK_THRESHOLD:
        risk_level = "uncertain"
    else:
        risk_level = "low"

    send_json(request, HTTPStatus.OK, {
        "status": "analyzed",
        "score": score,
        "risk_level": risk_level,
    })


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        handle_analysis(self)
