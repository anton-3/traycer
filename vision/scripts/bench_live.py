"""Benchmark Detector.track throughput.

    uv run python scripts/bench_live.py [video.mp4 | image.jpg] [--frames 100] [--device mps|cpu] [--imgsz 640]

With an image (default samples/mockup_tray_cam.jpg) the frame is repeated --frames times.
Frames are resized to source.max_side first, like the live pipeline does.
"""
from __future__ import annotations

import argparse
import statistics
import sys
import time
from pathlib import Path

import cv2
import yaml

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from traycer_vision.annotate import annotate  # noqa: E402
from traycer_vision.detector import Detector  # noqa: E402

VIDEO_EXT = {".mp4", ".mov", ".avi", ".mkv", ".m4v", ".webm"}


def frames(src: str, n: int, max_side: int):
    def fit(f):
        if max_side and max(f.shape[:2]) > max_side:
            s = max_side / max(f.shape[:2])
            f = cv2.resize(f, (int(f.shape[1] * s), int(f.shape[0] * s)), interpolation=cv2.INTER_AREA)
        return f

    if Path(src).suffix.lower() in VIDEO_EXT:
        cap = cv2.VideoCapture(src)
        i = 0
        while i < n:
            ok, f = cap.read()
            if not ok:
                cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                ok, f = cap.read()
                if not ok:
                    break
            yield fit(f)
            i += 1
        cap.release()
    else:
        img = cv2.imread(src)
        if img is None:
            sys.exit(f"cannot read {src}")
        img = fit(img)
        for _ in range(n):
            yield img


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("source", nargs="?", default=str(ROOT / "samples/mockup_tray_cam.jpg"))
    ap.add_argument("--frames", type=int, default=100)
    ap.add_argument("--device", default=None)
    ap.add_argument("--imgsz", type=int, default=None)
    ap.add_argument("--config", default=str(ROOT / "config.yaml"))
    args = ap.parse_args()

    cfg = yaml.safe_load(open(args.config))
    if args.device:
        cfg["detector"]["device"] = args.device
    if args.imgsz:
        cfg["detector"]["imgsz"] = args.imgsz
    max_side = int(cfg.get("source", {}).get("max_side", 0) or 0)

    det = Detector(cfg)
    hud = {"source": "live", "fps": None, "connected": True, "clock": "12:00:00 PM", "camera_id": "bench"}
    track_ms, ann_ms, n_dets = [], [], []
    shape = None
    t_all = time.perf_counter()
    for f in frames(args.source, args.frames, max_side):
        shape = f.shape
        t0 = time.perf_counter()
        dets = det.track(f)
        t1 = time.perf_counter()
        annotate(f, dets, hud, cfg=cfg)
        t2 = time.perf_counter()
        track_ms.append((t1 - t0) * 1e3)
        ann_ms.append((t2 - t1) * 1e3)
        n_dets.append(len(dets))
    wall = time.perf_counter() - t_all
    n = len(track_ms)
    tm = statistics.mean(track_ms)
    p95 = sorted(track_ms)[int(0.95 * (n - 1))]
    print(f"device={det.device} imgsz={det.imgsz} frame={shape[1]}x{shape[0]} frames={n}")
    print(f"track: mean {tm:.1f} ms  p95 {p95:.1f} ms  -> {1000 / tm:.1f} FPS (detector only)")
    print(f"annotate: mean {statistics.mean(ann_ms):.2f} ms")
    print(f"end-to-end (track+annotate): {n / wall:.1f} FPS; dets/frame last={n_dets[-1]} mean={statistics.mean(n_dets):.1f}")


if __name__ == "__main__":
    main()
