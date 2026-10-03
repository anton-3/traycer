"""Run the Traycer detector on a still image and write an annotated copy.

    uv run python scripts/detect_still.py samples/mockup_tray_cam.jpg \
        [--out samples/out.jpg] [--classes a,b,c] [--conf 0.2] [--no-containment] [--device cpu]
"""
from __future__ import annotations

import argparse
import sys
import time
from datetime import datetime
from pathlib import Path

import cv2
import yaml

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from traycer_vision.annotate import annotate  # noqa: E402
from traycer_vision.config import load_config  # noqa: E402
from traycer_vision.detector import Detector  # noqa: E402


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("image")
    ap.add_argument("--out", default=None)
    ap.add_argument("--config", default=str(ROOT / "config.yaml"))
    ap.add_argument("--model", default=None, help="weights path (overrides config / TRAYCER_DETECTOR_MODEL)")
    ap.add_argument("--classes", default=None, help="comma-separated prompts (overrides config)")
    ap.add_argument("--conf", type=float, default=None, help="global conf floor; also clears per-class overrides")
    ap.add_argument("--no-containment", action="store_true")
    ap.add_argument("--device", default=None)
    ap.add_argument("--imgsz", type=int, default=None)
    ap.add_argument("--runs", type=int, default=5)
    args = ap.parse_args()

    cfg = load_config(args.config)  # honors TRAYCER_* env overrides
    if args.model:
        cfg["detector"]["model"] = args.model
    d = cfg["detector"]
    if args.classes:
        d["classes"] = [c.strip() for c in args.classes.split(",") if c.strip()]
    if args.conf is not None:
        d["conf"] = args.conf
        d["conf_per_class"] = {}
    if args.no_containment:
        d["containment"] = False
    if args.device:
        d["device"] = args.device
    if args.imgsz:
        d["imgsz"] = args.imgsz

    img = cv2.imread(args.image)
    if img is None:
        sys.exit(f"cannot read {args.image}")

    t0 = time.perf_counter()
    det = Detector(cfg)
    print(f"# loaded+warm in {(time.perf_counter() - t0) * 1e3:.0f} ms on {det.device}", file=sys.stderr)

    dets = det.predict(img)  # first real-size call
    times = []
    for _ in range(max(1, args.runs)):
        t = time.perf_counter()
        dets = det.predict(img)
        times.append((time.perf_counter() - t) * 1e3)

    for x in sorted(dets, key=lambda x: (x.bbox[0], x.bbox[1])):
        print(x.model_dump_json())
    print(f"# {len(dets)} detections; predict avg {sum(times) / len(times):.1f} ms over {len(times)} runs "
          f"(imgsz {det.imgsz}, {det.device}, frame {img.shape[1]}x{img.shape[0]})", file=sys.stderr)

    hud = {"source": "live", "fps": 1000.0 / (sum(times) / len(times)), "connected": True,
           "clock": datetime.now().strftime("%-I:%M:%S %p"), "camera_id": cfg.get("source", {}).get("camera_id", "phone-1")}
    out = annotate(img, dets, hud, cfg=cfg)
    out_path = args.out or str(Path(args.image).with_name(Path(args.image).stem + "_det.jpg"))
    cv2.imwrite(out_path, out)
    print(f"# wrote {out_path}", file=sys.stderr)


if __name__ == "__main__":
    main()
