"""Run the VLM tray estimate on a still image and print the VlmEstimate JSON.

    uv run python scripts/vlm_still.py samples/mockup_tray_cam.jpg \
        [--crop 0.36,0.30,0.71,0.72] [--hint fries,rice] [--provider anthropic|openai|auto]
        [--model claude-sonnet-5-5] [--save crop.jpg]

--crop is a normalized x1,y1,x2,y2 box (like a tray bbox). Needs ANTHROPIC_API_KEY or
OPENAI_API_KEY (environment or vision/.env).
Runs even when vlm.enabled is false in config.yaml (that flag gates the live worker only).
"""
from __future__ import annotations

import argparse
import logging
import sys
from pathlib import Path

import cv2

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from traycer_vision.config import load_config  # noqa: E402
from traycer_vision.vlm import (  # noqa: E402
    estimate_tray, has_credentials, load_dotenv, resolve_model, resolve_provider,
)


def crop_normalized(img, box: str):
    x1, y1, x2, y2 = (float(v) for v in box.split(","))
    h, w = img.shape[:2]
    X1, Y1 = max(0, int(x1 * w)), max(0, int(y1 * h))
    X2, Y2 = min(w, int(round(x2 * w))), min(h, int(round(y2 * h)))
    if X2 <= X1 or Y2 <= Y1:
        raise SystemExit(f"empty crop {box!r} on {w}x{h} image")
    return img[Y1:Y2, X1:X2]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("image")
    ap.add_argument("--crop", default=None, help="normalized x1,y1,x2,y2")
    ap.add_argument("--hint", default=None, help="comma-separated detector food guesses")
    ap.add_argument("--config", default=str(ROOT / "config.yaml"))
    ap.add_argument("--provider", default=None, help="override vlm.provider (anthropic|openai|auto)")
    ap.add_argument("--model", default=None, help="override vlm.model")
    ap.add_argument("--effort", default=None, help="override vlm.effort (low|medium|high)")
    ap.add_argument("--save", default=None, help="write the crop sent to the model (before downscale)")
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")

    load_dotenv()
    cfg = load_config(args.config)
    if args.provider:
        cfg.vlm.provider = args.provider
    if args.model:
        cfg.vlm.model = args.model
    if args.effort:
        cfg.vlm.effort = args.effort

    img = cv2.imread(args.image, cv2.IMREAD_COLOR)
    if img is None:
        raise SystemExit(f"could not read {args.image}")
    if args.crop:
        img = crop_normalized(img, args.crop)
    if args.save:
        cv2.imwrite(args.save, img)
    hints = [h for h in (args.hint or "").split(",") if h.strip()] or None

    provider = resolve_provider(cfg)
    if provider and not has_credentials(provider):
        print(f"warning: no API key for {provider}; the call will fail", file=sys.stderr)
    h, w = img.shape[:2]
    model = resolve_model(cfg, provider) if provider else cfg.vlm.model
    print(f"crop {w}x{h}, provider {provider}, model {model}, hints {hints}", file=sys.stderr)
    est = estimate_tray(img, cfg, hints)
    print(est.model_dump_json(indent=2))
    print(f"latency: {est.latency_ms:.0f} ms" + (f"  ERROR: {est.error}" if est.error else ""),
          file=sys.stderr)
    sys.exit(1 if est.error else 0)


if __name__ == "__main__":
    main()
