"""Health endpoint shared by the local backend and Vercel."""

from http import HTTPStatus
from http.server import BaseHTTPRequestHandler
from urllib.parse import urlsplit


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if urlsplit(self.path).path != "/api/health":
            self.send_error(HTTPStatus.NOT_FOUND)
            return

        body = b'{"status": "ok"}'
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)
