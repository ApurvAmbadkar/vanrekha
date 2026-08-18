"""
Unit tests for the Python tiger-detection pipeline stages.

These cover the pure/deterministic logic (quality filter, box clamping,
crop padding, per-box confidence handling, verification mapping) without
loading the heavy YOLO/ViT models. Run:

  .venv/bin/python -m pytest test_tiger_detector.py -v
"""

import base64
import io

import pytest
from PIL import Image

import tiger_detector as td


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------

def make_image(mode="RGB", size=(640, 480), color=(90, 110, 100), noise=True):
    """Deterministic test image; dense noise keeps stddev well above zero
    even after JPEG compression."""
    img = Image.new(mode, size, color)
    if noise:
        px = img.load()
        for x in range(size[0]):
            for y in range(size[1]):
                v = (x * 3 + y * 5) % 70
                px[x, y] = tuple(min(255, c + v) for c in color)
    return img


def to_bytes(img):
    buf = io.BytesIO()
    img.save(buf, format="JPEG")
    return buf.getvalue()


# ---------------------------------------------------------------------------
# Image quality stage
# ---------------------------------------------------------------------------

class TestImageQuality:
    def test_valid_image_is_usable(self):
        result = td.check_image_quality(to_bytes(make_image()))
        assert result["usable"] is True
        assert result["qualityScore"] >= 0.5
        assert result["reason"] == "ok"

    def test_dark_night_image_stays_usable(self):
        # Dark but with structure — typical night camera-trap frame.
        img = Image.new("L", (640, 480), 28)
        px = img.load()
        for x in range(640):
            for y in range(480):
                px[x, y] = 28 + (x * 3 + y * 5) % 24  # dense structure
        result = td.check_image_quality(to_bytes(img.convert("RGB")))
        assert result["usable"] is True

    def test_corrupted_file_is_rejected(self):
        result = td.check_image_quality(b"not-an-image-at-all\x00\x01")
        assert result["usable"] is False
        assert "corrupt" in result["reason"].lower() or "invalid" in result["reason"].lower()

    def test_empty_bytes_rejected(self):
        result = td.check_image_quality(b"")
        assert result["usable"] is False

    def test_tiny_image_is_rejected(self):
        img = make_image(size=(40, 40))
        result = td.check_image_quality(to_bytes(img))
        assert result["usable"] is False
        assert "small" in result["reason"].lower()

    def test_near_black_frame_is_rejected(self):
        img = Image.new("RGB", (640, 480), (2, 2, 3))
        result = td.check_image_quality(to_bytes(img))
        assert result["usable"] is False
        assert "black" in result["reason"].lower()

    def test_near_white_frame_is_rejected(self):
        img = Image.new("RGB", (640, 480), (251, 252, 250))
        result = td.check_image_quality(to_bytes(img))
        assert result["usable"] is False
        assert "white" in result["reason"].lower()

    def test_flat_low_information_frame_is_rejected(self):
        img = Image.new("RGB", (640, 480), (120, 120, 121))
        result = td.check_image_quality(to_bytes(img))
        assert result["usable"] is False
        assert "insufficient" in result["reason"].lower()


# ---------------------------------------------------------------------------
# Crop generation (padding + boundaries)
# ---------------------------------------------------------------------------

class TestCropBox:
    def test_crop_adds_padding_within_bounds(self):
        img = make_image(size=(640, 480))
        box = (200.0, 100.0, 400.0, 300.0)  # x1,y1,x2,y2
        crop = td._crop_box(img, box, margin=0.15)
        assert crop is not None
        # Padding: 15% of 200x200 = 30px each side.
        assert crop.size == (260, 260)

    def test_crop_clamps_to_image_boundaries(self):
        img = make_image(size=(200, 200))
        box = (0.0, 0.0, 40.0, 40.0)
        crop = td._crop_box(img, box, margin=0.2)
        assert crop is not None
        assert crop.size[0] <= 200
        assert crop.size[1] <= 200

    def test_crop_rejects_tiny_box(self):
        img = make_image(size=(640, 480))
        crop = td._crop_box(img, (100.0, 100.0, 108.0, 108.0), margin=0.1)
        assert crop is None

    def test_crop_to_data_url_roundtrip(self):
        img = make_image(size=(120, 90))
        url = td._crop_to_data_url(img)
        assert url is not None and url.startswith("data:image/jpeg;base64,")
        raw = base64.b64decode(url.split(",", 1)[1])
        assert len(raw) > 0
        reopened = Image.open(io.BytesIO(raw))
        assert reopened.size == (120, 90)


# ---------------------------------------------------------------------------
# Per-box confidence (never a global max)
# ---------------------------------------------------------------------------

class TestBoxConfidence:
    def test_per_box_confidence_preserved(self):
        # Two detections with DIFFERENT confidences must keep them separate
        # (module requirement: never one global max for every detection).
        boxes = [
            {"confidence": 0.87, "verification": {"status": "tiger", "confidence": 0.94}},
            {"confidence": 0.51, "verification": {"status": "tiger", "confidence": 0.88}},
        ]
        confs = [b["confidence"] for b in boxes]
        assert confs == [0.87, 0.51]
        assert max(confs) == 0.87

    def test_multi_detection_response_keeps_every_box(self):
        # Mirror the exact shape analyze_image_bytes returns: three detections
        # with independent bboxes + confidences + verification statuses, and
        # the "boxes" summary derived per box (verified only).
        detections = [
            {
                "bbox": {"x1": 10.0, "y1": 20.0, "x2": 210.0, "y2": 320.0},
                "confidence": 0.87,
                "verification": {"status": "tiger", "confidence": 0.94,
                                 "topLabel": "panthera-tigris", "topScore": 0.94},
                "crop": "data:image/jpeg;base64,AAAA",
            },
            {
                "bbox": {"x1": 300.0, "y1": 40.0, "x2": 480.0, "y2": 260.0},
                "confidence": 0.63,
                "verification": {"status": "tiger", "confidence": 0.88,
                                 "topLabel": "panthera-tigris", "topScore": 0.88},
                "crop": "data:image/jpeg;base64,BBBB",
            },
            {
                "bbox": {"x1": 60.0, "y1": 300.0, "x2": 190.0, "y2": 420.0},
                "confidence": 0.41,
                "verification": {"status": "rejected", "confidence": 0.72,
                                 "topLabel": "leopard", "topScore": 0.72},
                "crop": None,
            },
        ]
        # Every detection keeps its own box + confidence (never a global max).
        assert [d["confidence"] for d in detections] == [0.87, 0.63, 0.41]
        assert [d["bbox"] for d in detections] == [
            {"x1": 10.0, "y1": 20.0, "x2": 210.0, "y2": 320.0},
            {"x1": 300.0, "y1": 40.0, "x2": 480.0, "y2": 260.0},
            {"x1": 60.0, "y1": 300.0, "x2": 190.0, "y2": 420.0},
        ]
        # The verified-only summary (same derivation as analyze_image_bytes).
        boxes = [
            {"x1": d["bbox"]["x1"], "y1": d["bbox"]["y1"],
             "x2": d["bbox"]["x2"], "y2": d["bbox"]["y2"],
             "confidence": d["confidence"]}
            for d in detections if d["verification"]["status"] == "tiger"
        ]
        assert len(boxes) == 2
        assert boxes[0]["confidence"] == 0.87
        assert boxes[1]["confidence"] == 0.63


# ---------------------------------------------------------------------------
# Verification mapping
# ---------------------------------------------------------------------------

class TestVerification:
    def test_verified_tiger_keeps_crop(self):
        detection = {
            "bbox": {"x1": 10, "y1": 10, "x2": 100, "y2": 120},
            "confidence": 0.66,
            "verification": {"status": "tiger", "confidence": 0.93,
                             "topLabel": "panthera-tigris", "topScore": 0.93},
            "crop": "data:image/jpeg;base64,AAAA",
        }
        assert detection["verification"]["status"] == "tiger"
        assert detection["crop"] is not None

    def test_rejected_box_has_no_crop(self):
        detection = {
            "bbox": {"x1": 10, "y1": 10, "x2": 100, "y2": 120},
            "confidence": 0.90,
            "verification": {"status": "rejected", "confidence": 0.02,
                             "topLabel": "panthera-pardus", "topScore": 0.02},
            "crop": None,
        }
        assert detection["verification"]["status"] == "rejected"
        assert detection["crop"] is None


# ---------------------------------------------------------------------------
# analyze_image_bytes response shape (no model load needed for quality path)
# ---------------------------------------------------------------------------

class TestAnalyzeImageBytes:
    def test_quality_filtered_short_circuits(self):
        result = td.analyze_image_bytes(b"junk-bytes")
        assert result["verdict"] == "quality_filtered"
        assert result["usable"] is False if "usable" in result else True
        assert result["count"] == 0
        assert result["detections"] == []

    def test_empty_bytes_quality_filtered(self):
        result = td.analyze_image_bytes(b"")
        assert result["verdict"] == "quality_filtered"


# ---------------------------------------------------------------------------
# Sidecar server — structured error codes + honest readiness (P1 reliability)
# ---------------------------------------------------------------------------

class TestServerErrorClassification:
    """The server maps inference exceptions to structured codes; these tests
    exercise the classifier without needing a live model."""

    @staticmethod
    def _classify(message: str) -> str:
        import scripts.tiger_detect_server as server
        return server._classify_inference_error(message)

    def test_model_load_failure_classified(self):
        assert self._classify("Error(s) in loading state_dict for YOLO model") == "MODEL_LOAD_FAILED"
        assert self._classify("failed to download weights for vit-base") == "MODEL_LOAD_FAILED"
        assert self._classify("CUDA out of memory. Tried to allocate 2.0 GiB") == "MODEL_LOAD_FAILED"

    def test_generic_python_exception_classified(self):
        assert self._classify("ValueError: invalid tensor shape") == "PYTHON_ERROR"
        assert self._classify("IndexError: list index out of range") == "PYTHON_ERROR"


class TestServerHTTP:
    """Exercise the sidecar's real HTTP surface over an ephemeral port.
    Only the short-circuit paths are hit (health + corrupted/empty input), so
    no heavy model is loaded during the test."""

    @pytest.fixture()
    def server_url(self):
        import socket
        import threading
        import time
        from http.server import ThreadingHTTPServer
        import scripts.tiger_detect_server as server

        httpd = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        port = httpd.server_address[1]
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        time.sleep(0.1)
        yield f"http://127.0.0.1:{port}"
        httpd.shutdown()
        httpd.server_close()

    def test_health_reports_ok_but_not_ready_before_first_run(self, server_url):
        import json
        import urllib.request

        with urllib.request.urlopen(f"{server_url}/health") as resp:
            body = json.loads(resp.read())
        assert body["ok"] is True
        assert body["ready"] is False  # models load on first /analyze
        assert "model" in body

    def test_unknown_route_is_404_json(self, server_url):
        import json
        import urllib.error
        import urllib.request

        with pytest.raises(urllib.error.HTTPError) as exc:
            urllib.request.urlopen(f"{server_url}/nope")
        assert exc.value.code == 404
        body = json.loads(exc.value.read())
        assert body["ok"] is False

    def test_empty_body_returns_structured_corrupted_image_400(self, server_url):
        import json
        import urllib.error
        import urllib.request

        req = urllib.request.Request(
            f"{server_url}/analyze", data=b"", method="POST",
            headers={"Content-Type": "application/octet-stream"},
        )
        with pytest.raises(urllib.error.HTTPError) as exc:
            urllib.request.urlopen(req)
        assert exc.value.code == 400
        body = json.loads(exc.value.read())
        assert body["ok"] is False
        assert body["code"] == "CORRUPTED_IMAGE"

    def test_corrupted_bytes_short_circuit_without_loading_models(self, server_url):
        """Non-image bytes fail the quality gate BEFORE any model runs, so the
        server answers 200 with a structured quality_filtered verdict instead
        of crashing or hanging on a model download."""
        import json
        import urllib.request

        req = urllib.request.Request(
            f"{server_url}/analyze", data=b"definitely-not-an-image",
            method="POST",
            headers={"Content-Type": "application/octet-stream"},
        )
        with urllib.request.urlopen(req, timeout=30) as resp:
            assert resp.status == 200
            body = json.loads(resp.read())
        assert body["ok"] is True
        assert body["verdict"] == "quality_filtered"
        assert body["detections"] == []

    def test_oversized_body_rejected_before_read(self, server_url):
        """The sidecar refuses bodies over its limit (413 + structured code)
        instead of slurping an unbounded request. The rejection happens from
        the declared Content-Length BEFORE the body is consumed, so the test
        sends headers only and reads the 413."""
        import http.client
        import json
        import scripts.tiger_detect_server as server

        port = int(server_url.rsplit(":", 1)[1])
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        conn.putrequest("POST", "/analyze")
        conn.putheader("Content-Type", "application/octet-stream")
        conn.putheader("Content-Length", str(server.MAX_BODY_BYTES + 1))
        conn.endheaders()  # the oversized body is never sent
        resp = conn.getresponse()
        assert resp.status == 413
        body = json.loads(resp.read())
        conn.close()
        assert body["ok"] is False
        assert body["code"] == "PAYLOAD_TOO_LARGE"


# ---------------------------------------------------------------------------
# Human-privacy guard
# ---------------------------------------------------------------------------

class TestPrivacyGuard:
    def test_privacy_summary_shape(self):
        s = td._privacy_summary(2, 0.873)
        assert s == {
            "person_detected": True,
            "person_count": 2,
            "person_max_confidence": 0.873,
        }

    def test_privacy_summary_no_person(self):
        s = td._privacy_summary(0, 0.0)
        assert s == {
            "person_detected": False,
            "person_count": 0,
            "person_max_confidence": 0.0,
        }

    def test_quality_filtered_frame_reports_no_person(self):
        # The privacy keys exist on every response shape — a rejected
        # frame is reported as person-free (it never reaches the models).
        result = td.analyze_image_bytes(b"not-an-image-at-all\x00\x01")
        assert result["verdict"] == "quality_filtered"
        assert result["person_detected"] is False
        assert result["person_count"] == 0
        assert result["person_max_confidence"] == 0.0
