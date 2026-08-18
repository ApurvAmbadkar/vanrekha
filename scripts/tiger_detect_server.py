#!/usr/bin/env python3
"""
tiger_detect_server.py — persistent YOLO + ViT ensemble server.

The Next.js /analyze page calls this sidecar so browser uploads run the
real tiger detector (boxes included) without paying the model-load cost
on every request. Python is spawned once; the models load lazily on the
first /analyze call and stay warm.

Endpoints (bound to 127.0.0.1 only):
  GET  /health
       -> {"ok": true, "model": "..."}
  POST /analyze     (body: raw image bytes)
       -> JSON from tiger_detector.analyze_image_bytes():
          { verdict: "tiger"|"no_tiger", count, boxes: [{x1,y1,x2,y2,confidence}],
            annotated: data-URL or null, yolo_best, model }

Run:
  .venv/bin/python scripts/tiger_detect_server.py [--port 8791]
  TIGER_DETECT_PORT=8791 .venv/bin/python scripts/tiger_detect_server.py
"""

from __future__ import annotations

import argparse
import json
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

# Allow running from the project root or from scripts/.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from tiger_detector import analyze_image_bytes  # noqa: E402

DEFAULT_PORT = 8791

# Defense-in-depth: the Next.js app already rejects files over this size
# before they are sent, but the sidecar must never slurp an unbounded body.
MAX_BODY_BYTES = 10 * 1024 * 1024

_infer_lock = threading.Lock()

# True once a /analyze call completed successfully — until then the
# models have not loaded and /health reports ready: false honestly.
_models_ready = False

_MODEL_FAIL_HINTS = ("model", "weight", "download", "cuda", "mps",
                     "allocate", "out of memory", "oom")


def _classify_inference_error(message: str) -> str:
    """Return a structured error code for an inference exception."""
    lowered = message.lower()
    if any(hint in lowered for hint in _MODEL_FAIL_HINTS):
        return "MODEL_LOAD_FAILED"
    return "PYTHON_ERROR"


class Handler(BaseHTTPRequestHandler):
    server_version = "TigerDetect/1.0"

    def log_message(self, fmt, *args):  # quieter logs
        sys.stderr.write("[tiger-detect] %s\n" % (fmt % args))

    def _send_json(self, payload: dict, status: int = 200):
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.split("?")[0] == "/health":
            # ready reflects whether the models have ACTUALLY loaded, not
            # merely that the process is up (honest health checking).
            self._send_json({
                "ok": True,
                "model": "yolov8l-worldv2 + ViT 151-species",
                "ready": _models_ready,
            })
            return
        self._send_json({"ok": False, "error": "not found", "code": "NOT_FOUND"}, 404)

    def do_POST(self):
        if self.path.split("?")[0] != "/analyze":
            self._send_json({"ok": False, "error": "not found"}, 404)
            return

        try:
            length = int(self.headers.get("Content-Length", "0") or "0")
            if length <= 0:
                self._send_json({
                    "ok": False, "error": "empty body",
                    "code": "CORRUPTED_IMAGE",
                }, 400)
                return
            if length > MAX_BODY_BYTES:
                self._send_json({
                    "ok": False,
                    "error": f"request body too large ({length} bytes)",
                    "code": "PAYLOAD_TOO_LARGE",
                }, 413)
                return
            data = self.rfile.read(length)
        except Exception as err:  # pragma: no cover
            self._send_json({
                "ok": False, "error": f"read failed: {err}",
                "code": "CORRUPTED_IMAGE",
            }, 400)
            return

        try:
            with _infer_lock:  # serialize inference (models aren't thread-safe)
                result = analyze_image_bytes(data)
            global _models_ready
            _models_ready = True
            self._send_json({"ok": True, **result})
        except Exception as err:
            sys.stderr.write(f"[tiger-detect] inference error: {err}\n")
            self._send_json({
                "ok": False,
                "error": str(err),
                "code": _classify_inference_error(str(err)),
            }, 500)


def main() -> int:
    parser = argparse.ArgumentParser(description="Tiger detect sidecar")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT,
                        help=f"port to bind on 127.0.0.1 (default {DEFAULT_PORT})")
    parser.add_argument("--host", default="127.0.0.1",
                        help="bind host (keep loopback)")
    args = parser.parse_args()

    server = ThreadingHTTPServer((args.host, args.port), Handler)
    print(
        f"tiger-detect sidecar listening on http://{args.host}:{args.port} "
        f"(models load on first /analyze)",
        flush=True,
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
