"""Run the local Python backend."""

import argparse
from http import HTTPStatus
from http.server import ThreadingHTTPServer
from urllib.parse import urlsplit

from api.analyze import handle_analysis
from api.health import handler as HealthHandler


class LocalHandler(HealthHandler):
    def do_POST(self):
        if urlsplit(self.path).path != "/api/analyze":
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        handle_analysis(self)


def main():
    parser = argparse.ArgumentParser(description="Run the local AI-Scam backend.")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()

    with ThreadingHTTPServer(("127.0.0.1", args.port), LocalHandler) as server:
        print(f"Backend: http://127.0.0.1:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("\nServer stopped.")


if __name__ == "__main__":
    main()
