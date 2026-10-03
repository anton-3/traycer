"""Render a ~10 s synthetic test clip: moving colored rectangle + frame counter.

    uv run python scripts/make_synthetic.py [--out samples/synthetic.mp4] [--seconds 10] [--fps 30]
"""
from __future__ import annotations

import argparse
import math
from pathlib import Path

import cv2
import numpy as np

W, H = 1280, 720


def render(i: int, n: int) -> np.ndarray:
    img = np.full((H, W, 3), (60, 50, 40), dtype=np.uint8)
    t = i / max(1, n - 1)
    # Rectangle sweeps left-right on a sine path, changing hue as it goes.
    cx = int(W * (0.15 + 0.7 * (0.5 + 0.5 * math.sin(2 * math.pi * t * 2))))
    cy = int(H * (0.5 + 0.25 * math.sin(2 * math.pi * t * 3)))
    hue = int(180 * t) % 180
    color = cv2.cvtColor(np.uint8([[[hue, 220, 255]]]), cv2.COLOR_HSV2BGR)[0, 0].tolist()
    cv2.rectangle(img, (cx - 140, cy - 90), (cx + 140, cy + 90), color, -1)
    cv2.rectangle(img, (cx - 140, cy - 90), (cx + 140, cy + 90), (255, 255, 255), 3)
    cv2.putText(img, f"frame {i:04d}", (40, H - 40), cv2.FONT_HERSHEY_SIMPLEX, 1.6, (255, 255, 255), 3, cv2.LINE_AA)
    return img


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--out", default="samples/synthetic.mp4")
    ap.add_argument("--seconds", type=float, default=10.0)
    ap.add_argument("--fps", type=float, default=30.0)
    args = ap.parse_args()

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    n = int(args.seconds * args.fps)
    writer = cv2.VideoWriter(str(out), cv2.VideoWriter.fourcc(*"mp4v"), args.fps, (W, H))
    if not writer.isOpened():
        raise SystemExit(f"could not open VideoWriter for {out}")
    for i in range(n):
        writer.write(render(i, n))
    writer.release()
    print(f"wrote {n} frames ({args.seconds:.0f}s @ {args.fps:.0f} fps, {W}x{H}) to {out}")


if __name__ == "__main__":
    main()
