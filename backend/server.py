"""Run the Python backend on a local or deployed CPU host."""

import argparse
import logging
import os
from http import HTTPStatus
from http.server import ThreadingHTTPServer
from threading import BoundedSemaphore
from time import perf_counter
from urllib.parse import urlsplit

from api.analyze import handle_analysis, send_json
from api.health import handler as HealthHandler
from src.detector import _load_detector
from src.voice_detector import _load_acoustic, _load_embedding, _load_whisper


LOG = logging.getLogger(__name__)


def prewarm_checkpoints():
    for name, load in (("face", _load_detector), ("voice", _load_acoustic),
                       ("whisper", _load_whisper), ("embedding", _load_embedding)):
        started = perf_counter()
        try:
            load()
        except Exception:
            LOG.exception("Could not prewarm %s checkpoint", name)
        else:
            LOG.info("Prewarmed %s checkpoint in %.2f s", name, perf_counter() - started)


class AnalysisServer(ThreadingHTTPServer):
    def __init__(self, address, max_concurrency):
        self.analysis_slots = BoundedSemaphore(max_concurrency)
        super().__init__(address, LocalHandler)


class LocalHandler(HealthHandler):
    timeout = 15

    def do_POST(self):
        if urlsplit(self.path).path != "/api/analyze":
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        if not self.server.analysis_slots.acquire(blocking=False):
            send_json(self, HTTPStatus.SERVICE_UNAVAILABLE, {"status": "busy"})
            return
        try:
            handle_analysis(self)
        finally:
            self.server.analysis_slots.release()


def main():
    parser = argparse.ArgumentParser(description="Run the AI-Scam backend.")
    parser.add_argument("--port", type=int, default=os.getenv("PORT", "8000"))
    args = parser.parse_args()
    host = os.getenv("HOST", "127.0.0.1")
    max_concurrency = int(os.getenv("MAX_CONCURRENCY", "1"))
    if max_concurrency < 1:
        parser.error("MAX_CONCURRENCY must be at least 1")

    logging.basicConfig(level=logging.INFO)
    with AnalysisServer((host, args.port), max_concurrency) as server:
        if os.getenv("PREWARM_MODELS", "1") == "1":
            prewarm_checkpoints()
        print(f"Backend: http://{host}:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("\nServer stopped.")


if __name__ == "__main__":
    main()
