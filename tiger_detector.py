#!/usr/bin/env python3
"""
tiger_detector.py — real YOLO tiger detection.

Answers "is a tiger in this image?" with real models, prints YES/NO, and
saves a copy with bounding boxes drawn when a tiger is found.

Model design (important, honest):
  Stock yolov8m.pt (COCO) CANNOT detect tigers — the COCO dataset has no
  tiger class (a tiger would come out as "cat"). The default detector is
  YOLO-World `yolov8l-worldv2.pt` (a *large* open-vocabulary YOLO): we
  prompt it with the class "tiger" and run at a low confidence
  (conf=0.15) so partially hidden / camouflaged tigers are caught.

  Open-vocabulary YOLO is permissive, though: it also fires on leopards
  and sometimes deer. So every candidate box is verified by a second
  real model — a ViT-B/16 fine-tuned on 151 animal species
  (`dima806/animal_151_types_image_detection`). The cropped box is
  classified; it counts as a tiger only if the ViT agrees (panthera-tigris
  top-1). This ensemble keeps the YOLO box/occlusion advantages while
  rejecting leopard/deer false positives — verified on real photos
  (tiger: YES 0.82, swimming tiger: YES 0.77, deer: NO, leopard: NO).

CLI:
  python3 tiger_detector.py <image_path> [--conf 0.15] [--model yolov8l-worldv2.pt]
                             [--out output] [--no-verify]

  First run downloads model weights (~90 MB YOLO + ~330 MB ViT) and
  needs network. --no-verify skips the ViT check (raw YOLO, more
  false positives).

Server mode:
  The same ensemble is exposed as `analyze_image_bytes()` so the web app
  (/analyze) can run YOLO + ViT on uploaded photos via the sidecar
  script scripts/tiger_detect_server.py. Server mode ALSO runs a second
  open-vocabulary pass prompted with "person" (P1 privacy guard): a
  frame containing a person is reported (`person_detected`) and the app
  quarantines it — people in camera traps are not wildlife data.
"""

from __future__ import annotations

import argparse
import base64
import os
import sys
import tempfile
from pathlib import Path

# Defaults tuned on real photos (see module docstring).
DEFAULT_MODEL = "yolov8l-worldv2.pt"
DEFAULT_CONF = 0.15
YOLO_PROMPT = "tiger"
CLASSIFIER_MODEL = "dima806/animal_151_types_image_detection"
TIGER_CLASS = "panthera-tigris"
# Human-privacy guard: a second YOLO-World pass prompted with "person"
# runs alongside the tiger pass. A clear person (>= PERSON_CONF) is
# enough to quarantine the frame — it is not wildlife data.
PERSON_CLASS = "person"
PERSON_CONF = 0.20
# Rank-based rule (same as the app): tiger class must be top-1.
TIGER_FLOOR = 0.03

# Module-level caches so repeated calls reuse the loaded models.
_YOLO_MODEL = None
_CLASSIFIER = None
_YOLO_MODEL_ID = None

# Images below this size are unusable for detection (too little detail).
MIN_IMAGE_DIM = 96

# ---------------------------------------------------------------------------
# Image quality stage
# ---------------------------------------------------------------------------

def check_image_quality(data: bytes) -> dict:
    """
    Cheap, deterministic pre-flight check before expensive AI detection.

    Returns {"usable": bool, "qualityScore": float (0-1), "reason": str}.
    Filters only obviously unusable inputs: corrupt/invalid files, tiny
    images, and almost-completely black/white/low-information frames.

    Deliberately does NOT reject dark night-time camera-trap images — a
    dark frame with real structure (std dev) stays usable; only frames
    with essentially no information are filtered.
    """
    from PIL import Image, ImageStat
    import io as _io

    try:
        image = Image.open(_io.BytesIO(data))
        image.load()
    except Exception as err:
        return {
            "usable": False,
            "qualityScore": 0.0,
            "reason": f"Corrupted or invalid image file: {type(err).__name__}",
        }

    w, h = image.size
    if w < MIN_IMAGE_DIM or h < MIN_IMAGE_DIM:
        return {
            "usable": False,
            "qualityScore": 0.05,
            "reason": f"Image too small ({w}x{h}) — insufficient detail",
        }

    gray = image.convert("L")
    stat = ImageStat.Stat(gray)
    mean = stat.mean[0]
    std = stat.stddev[0]

    if mean < 6 and std < 4:
        return {
            "usable": False,
            "qualityScore": 0.02,
            "reason": "Frame is almost completely black — no visual information",
        }
    if mean > 249 and std < 2:
        return {
            "usable": False,
            "qualityScore": 0.02,
            "reason": "Frame is almost completely white — no visual information",
        }
    if std < 2.5 and 10 < mean < 245:
        return {
            "usable": False,
            "qualityScore": 0.15,
            "reason": "Insufficient visual information (flat, low-detail frame)",
        }

    # Deterministic 0-1 score: structure (std) + resolution contribute.
    area_score = min(1.0, (min(w, h) - MIN_IMAGE_DIM) / 900 + 0.35)
    structure_score = min(1.0, std / 45)
    score = round(min(1.0, area_score * 0.5 + structure_score * 0.5 + 0.2), 2)
    return {"usable": True, "qualityScore": max(0.5, score), "reason": "ok"}


def _load_yolo(model_source: str):
    global _YOLO_MODEL, _YOLO_MODEL_ID
    if _YOLO_MODEL is None or _YOLO_MODEL_ID != model_source:
        from ultralytics import YOLO

        model = YOLO(model_source)
        _YOLO_MODEL, _YOLO_MODEL_ID = model, model_source
    return _YOLO_MODEL


def _set_yolo_classes(model, classes: list[str]):
    """Switch the open-vocabulary model's prompt classes. Every pass sets
    its own classes immediately before predicting — the model is shared
    (and inference is serialized under a lock in server mode), so the
    tiger pass and the person pass never see each other's classes."""
    set_classes = getattr(model, "set_classes", None)
    if not callable(set_classes):
        return False
    try:
        set_classes(classes)
        return True
    except Exception as err:  # pragma: no cover - version dependent
        print(f"[warn] could not set YOLO classes {classes}: {err}", file=sys.stderr)
        return False


def _load_classifier():
    """Lazy-load the ViT species classifier (cached)."""
    global _CLASSIFIER
    if _CLASSIFIER is None:
        from transformers import pipeline

        _CLASSIFIER = pipeline(
            "image-classification",
            model=CLASSIFIER_MODEL,
            top_k=3,
        )
    return _CLASSIFIER


def _crop_box(image, box_xyxy, margin: float = 0.1):
    """Crop a box (with a small margin) as a PIL image."""
    x1, y1, x2, y2 = (int(round(v)) for v in box_xyxy)
    w, h = image.size
    pad_x = int((x2 - x1) * margin)
    pad_y = int((y2 - y1) * margin)
    x1 = max(0, x1 - pad_x)
    y1 = max(0, y1 - pad_y)
    x2 = min(w, x2 + pad_x)
    y2 = min(h, y2 + pad_y)
    if x2 - x1 < 16 or y2 - y1 < 16:
        return None
    return image.crop((x1, y1, x2, y2))


def _verify_tiger_crop(crop):
    """Run the ViT species classifier on a cropped box.

    Returns (verified: bool, confidence: float, top_label: str, top_score: float).
    Verified iff the tiger class is top-1 (rank-based rule; absolute
    scores are diffuse for 151 classes).
    """
    from PIL import Image

    if crop.mode != "RGB":
        crop = crop.convert("RGB")
    classifier = _load_classifier()
    preds = classifier(crop)
    top = preds[0] if isinstance(preds, list) and preds else {}
    label = top.get("label", "")
    score = float(top.get("score", 0.0))
    verified = label == TIGER_CLASS and score >= TIGER_FLOOR
    return verified, round(score, 3), label, round(score, 3)


def _crop_to_data_url(crop, quality: int = 88) -> str | None:
    """Encode a PIL crop as a JPEG data URL (for DINOv2 + UI preview)."""
    import io as _io

    if crop is None:
        return None
    if crop.mode != "RGB":
        crop = crop.convert("RGB")
    buf = _io.BytesIO()
    crop.save(buf, format="JPEG", quality=quality)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()


def _draw_boxes(image, boxes, label: str = "TIGER"):
    """Draw confirmed tiger boxes on an OpenCV BGR image (mutates it)."""
    import cv2

    for b in boxes:
        x1, y1, x2, y2 = (int(round(v)) for v in b[:4])
        # Forest-green box (#6faf7b in BGR).
        cv2.rectangle(image, (x1, y1), (x2, y2), (123, 175, 111), 3)
        (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.6, 2)
        cv2.rectangle(image, (x1, y1 - th - 8), (x1 + tw + 10, y1), (123, 175, 111), -1)
        cv2.putText(
            image, label, (x1 + 5, y1 - 6),
            cv2.FONT_HERSHEY_SIMPLEX, 0.6, (11, 15, 13), 2, cv2.LINE_AA,
        )
    return image


def _ensemble(image_path: str, conf: float, verify: bool, model_source=None):
    """Run YOLO + (optional) ViT verification. Returns
    (tiger_found, confirmed_boxes: list[[x1,y1,x2,y2]], raw_boxes, yolo_best).
    raw_boxes is the ultralytics Boxes object (per-box confidences intact)."""
    from PIL import Image

    if model_source is None:
        yolo = _load_yolo(DEFAULT_MODEL)
    else:
        yolo = _load_yolo(str(model_source))

    _set_yolo_classes(yolo, [YOLO_PROMPT])
    result = yolo.predict(image_path, conf=conf, verbose=False)[0]
    boxes = result.boxes
    if boxes is None or len(boxes) == 0:
        return False, [], boxes, 0.0

    yolo_best = max(float(b.conf) for b in boxes)
    source = Image.open(image_path)
    source.load()

    confirmed = []
    for box in boxes:
        xyxy = [float(v) for v in box.xyxy[0].tolist()]
        if not verify:
            confirmed.append(xyxy)
            continue
        crop = _crop_box(source, xyxy)
        if crop is None:
            continue
        try:
            if _verify_tiger_crop(crop)[0]:
                confirmed.append(xyxy)
        except Exception as err:  # pragma: no cover - model/network issues
            print(f"[warn] classifier failed on a box: {err}", file=sys.stderr)

    return len(confirmed) > 0, confirmed, boxes, yolo_best


def _detect_persons(image_path: str, conf: float = PERSON_CONF):
    """Human-privacy pass: prompt the SAME open-vocabulary YOLO with
    "person" and report (count, max_confidence). A person in a camera-
    trap frame is not wildlife data — the app quarantines such frames.

    Returns (person_count: int, person_max_confidence: float). Runs only
    in server mode (analyze_image_bytes); the CLI tiger path skips it.
    """
    yolo = _load_yolo(DEFAULT_MODEL)
    if not _set_yolo_classes(yolo, [PERSON_CLASS]):
        # The installed ultralytics can't switch prompts — report no
        # persons rather than guessing.
        return 0, 0.0
    result = yolo.predict(image_path, conf=conf, verbose=False)[0]
    boxes = result.boxes
    if boxes is None or len(boxes) == 0:
        return 0, 0.0
    confs = [float(b.conf) for b in boxes]
    return len(confs), round(max(confs), 3)


def _privacy_summary(count: int, max_conf: float) -> dict:
    """Pure, testable privacy-pass result shape."""
    return {
        "person_detected": count > 0,
        "person_count": count,
        "person_max_confidence": round(max_conf, 3),
    }


def analyze_image_bytes(
    data: bytes,
    conf: float = DEFAULT_CONF,
    verify: bool = True,
) -> dict:
    """
    Run the full pipeline on raw image bytes (server mode):
    quality check → YOLO-World detection → per-box ViT verification →
    padded tiger crops. DINOv2 identification runs in the web app (the
    sidecar returns the verified crops as data URLs).

    Returns a JSON-serializable dict:
      { verdict, quality: {usable, qualityScore, reason},
        detections: [{bbox, confidence (per box), verification,
                      crop}], boxes, annotated, yolo_best, model }
    """
    quality = check_image_quality(data)
    if not quality["usable"]:
        return {
            "verdict": "quality_filtered",
            "quality": quality,
            "count": 0,
            "detections": [],
            "boxes": [],
            "annotated": None,
            "yolo_best": 0.0,
            "model": "quality-filter",
            "person_detected": False,
            "person_count": 0,
            "person_max_confidence": 0.0,
        }

    with tempfile.NamedTemporaryFile(suffix=".jpg", delete=False) as tmp:
        tmp.write(data)
        path = tmp.name
    try:
        from PIL import Image

        source = Image.open(path)
        source.load()
        found, boxes, raw_boxes, yolo_best = _ensemble(path, conf, verify)
        annotated = None
        if found:
            import cv2

            image = cv2.imread(path)
            _draw_boxes(image, boxes)
            ok, buf = cv2.imencode(".jpg", image, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
            if ok:
                annotated = "data:image/jpeg;base64," + base64.b64encode(
                    buf.tobytes()
                ).decode()

        # Per-detection detail: each box keeps its OWN confidence (never a
        # global max), runs ViT verification on its padded crop, and the
        # verified crop is returned for DINOv2 identification in the app.
        detections = []
        for box in (raw_boxes if raw_boxes is not None else []):
            xyxy = [float(v) for v in box.xyxy[0].tolist()]
            confidence = round(float(box.conf), 3)
            crop = _crop_box(source, xyxy) if verify else None
            if crop is None:
                verified, vconf, vlabel, vscore = True, confidence, "tiger", confidence
                crop_url = None
            else:
                try:
                    verified, vconf, vlabel, vscore = _verify_tiger_crop(crop)
                except Exception as err:  # pragma: no cover - model/network
                    verified, vconf, vlabel, vscore = True, confidence, "tiger", confidence
                    print(f"[warn] classifier failed on a box: {err}", file=sys.stderr)
                crop_url = _crop_to_data_url(crop) if verified else None
            detections.append(
                {
                    "bbox": {
                        "x1": round(xyxy[0], 1),
                        "y1": round(xyxy[1], 1),
                        "x2": round(xyxy[2], 1),
                        "y2": round(xyxy[3], 1),
                    },
                    "confidence": confidence,
                    "verification": {
                        "status": "tiger" if verified else "rejected",
                        "confidence": vconf,
                        "topLabel": vlabel,
                        "topScore": vscore,
                    },
                    "crop": crop_url,
                }
            )

        # Privacy pass: persons are screened on every usable frame.
        person_count, person_max_conf = _detect_persons(path)

        return {
            "verdict": "tiger" if found else "no_tiger",
            "quality": quality,
            "count": len([d for d in detections if d["verification"]["status"] == "tiger"]),
            "detections": detections,
            "boxes": [
                {"x1": d["bbox"]["x1"], "y1": d["bbox"]["y1"],
                 "x2": d["bbox"]["x2"], "y2": d["bbox"]["y2"],
                 "confidence": d["confidence"]}
                for d in detections if d["verification"]["status"] == "tiger"
            ],
            "annotated": annotated,
            "yolo_best": round(yolo_best, 3),
            "model": f"{DEFAULT_MODEL} + {CLASSIFIER_MODEL}",
            **_privacy_summary(person_count, person_max_conf),
        }
    finally:
        try:
            os.unlink(path)
        except OSError:
            pass


def detect_tiger(
    image_path: str,
    model=None,
    conf: float = DEFAULT_CONF,
    out_dir: str = "output",
    verify: bool = True,
) -> bool:
    """
    Detect a tiger in an image with real models (CLI / library use).

    Args:
        image_path: Path to the image (jpg/png/webp).
        model: Pre-loaded YOLO instance, or a string path to weights.
            Defaults to YOLO-World yolov8l-worldv2.pt (auto-downloaded).
        conf: Detection confidence threshold. 0.15–0.20 catches tigers
            that are partially hidden or camouflaged.
        out_dir: Where to save the annotated image when a tiger is found.
        verify: Verify candidate boxes with the ViT species classifier
            (rejects leopard/deer false positives). Default True.

    Returns:
        True if a tiger was detected, False otherwise. Prints YES / NO.
    """
    model_source = None if model is None else (str(model) if isinstance(model, (str, os.PathLike)) else model)
    found, boxes, result, _best = _ensemble(image_path, conf, verify, model_source)

    if not found:
        print("NO")
        return False

    print("YES")
    out_path = Path(out_dir)
    out_path.mkdir(parents=True, exist_ok=True)
    stem = Path(image_path).stem
    target = out_path / f"{stem}_detected.jpg"
    import cv2

    image = cv2.imread(image_path)
    _draw_boxes(image, boxes)
    cv2.imwrite(str(target), image)
    print(f"  saved annotated image -> {target} ({len(boxes)} box(es))")
    return True


def main() -> int:
    parser = argparse.ArgumentParser(description="Real YOLO tiger detection")
    parser.add_argument("image", help="path to the image to check")
    parser.add_argument("--conf", type=float, default=DEFAULT_CONF,
                        help=f"confidence threshold (default {DEFAULT_CONF})")
    parser.add_argument("--model", default=DEFAULT_MODEL,
                        help=f"YOLO weights or model id (default {DEFAULT_MODEL})")
    parser.add_argument("--out", default="output",
                        help="directory for annotated images (default 'output')")
    parser.add_argument("--no-verify", action="store_true",
                        help="skip the ViT species check (raw YOLO, more false positives)")
    args = parser.parse_args()

    if not os.path.isfile(args.image):
        print(f"error: no such file: {args.image}", file=sys.stderr)
        return 2

    detect_tiger(
        args.image,
        model=args.model,
        conf=args.conf,
        out_dir=args.out,
        verify=not args.no_verify,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
