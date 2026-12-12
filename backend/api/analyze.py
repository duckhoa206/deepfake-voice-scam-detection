"""Receive image frames and report whether analysis can proceed."""

import json
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler

from src.media import check_media


MAX_REQUEST_BYTES = 4 * 1024 * 1024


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
        usable = check_media(json.loads(request.rfile.read(length)))
    except (ValueError, RecursionError):
        send_json(request, HTTPStatus.BAD_REQUEST, {"status": "invalid_media"})
        return

    if not usable:
        send_json(request, HTTPStatus.OK, {"status": "insufficient_quality"})
        return

    send_json(request, HTTPStatus.SERVICE_UNAVAILABLE, {"status": "model_unavailable"})


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        handle_analysis(self)
