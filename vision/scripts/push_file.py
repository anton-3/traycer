"""Push a video (or a still image, looped) to /ws/push exactly like the phone page does.

    uv run python scripts/push_file.py samples/demo.mp4 --url ws://localhost:8000/ws/push --fps 10
    uv run python scripts/push_file.py photo.jpg --fps 5 --duration 20
"""
from __future__ import annotations

import argparse
import asyncio
import json
import logging
import time
from collections.abc import Iterator
from pathlib import Path

import cv2
import numpy as np
from websockets.asyncio.client import ClientConnection, connect
from websockets.exceptions import WebSocketException

log = logging.getLogger("push_file")


def iter_frames(path: Path, loop: bool) -> Iterator[np.ndarray]:
    """Yield BGR frames from a video (looping if asked) or forever from a still image."""
    image = cv2.imread(str(path)) if path.suffix.lower() in {".jpg", ".jpeg", ".png", ".bmp", ".webp"} else None
    if image is not None:
        while True:
            yield image
    cap = cv2.VideoCapture(str(path))
    if not cap.isOpened():
        raise SystemExit(f"cannot open {path}")
    try:
        while True:
            ok, frame = cap.read()
            if ok:
                yield frame
                continue
            if not loop:
                return
            cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
            ok, frame = cap.read()
            if not ok:
                raise SystemExit(f"cannot read frames from {path}")
            yield frame
    finally:
        cap.release()


def encode(frame: np.ndarray, max_side: int, quality: float) -> bytes:
    h, w = frame.shape[:2]
    scale = min(1.0, max_side / max(h, w)) if max_side > 0 else 1.0
    if scale < 1.0:
        frame = cv2.resize(frame, (round(w * scale), round(h * scale)), interpolation=cv2.INTER_AREA)
    ok, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, int(quality * 100)])
    if not ok:
        raise RuntimeError("JPEG encode failed")
    return buf.tobytes()


async def print_acks(ws: ClientConnection) -> None:
    async for msg in ws:
        if isinstance(msg, str):
            try:
                log.info("server: %s", json.loads(msg))
            except json.JSONDecodeError:
                log.info("server: %r", msg)


async def send_frames(ws: ClientConnection, frames: Iterator[np.ndarray], args: argparse.Namespace,
                      deadline: float | None, stats: dict[str, int]) -> bool:
    """Send frames paced to args.fps. Returns True when finished (EOF or duration)."""
    period = 1.0 / args.fps
    next_t = time.monotonic()
    for frame in frames:
        if deadline is not None and time.monotonic() >= deadline:
            return True
        data = encode(frame, args.max_side, args.quality)
        await ws.send(data)
        stats["frames"] += 1
        stats["bytes"] += len(data)
        next_t = max(next_t + period, time.monotonic() - period)
        await asyncio.sleep(max(0.0, next_t - time.monotonic()))
    return True


async def run(args: argparse.Namespace) -> None:
    frames = iter_frames(Path(args.path), loop=not args.no_loop)
    deadline = time.monotonic() + args.duration if args.duration else None
    stats = {"frames": 0, "bytes": 0}
    started = time.monotonic()
    backoff = 0.5
    while True:
        try:
            async with connect(args.url, max_size=None, open_timeout=5) as ws:
                log.info("connected to %s", args.url)
                backoff = 0.5
                acks = asyncio.create_task(print_acks(ws))
                try:
                    if await send_frames(ws, frames, args, deadline, stats):
                        break
                finally:
                    acks.cancel()
        except (OSError, WebSocketException, asyncio.TimeoutError) as e:
            if deadline is not None and time.monotonic() >= deadline:
                break
            log.warning("connection problem (%s); retrying in %.1fs", e, backoff)
            await asyncio.sleep(backoff)
            backoff = min(backoff * 2, 5.0)
    elapsed = time.monotonic() - started
    log.info("done: %d frames in %.1fs (%.1f fps, %.0f kbps)", stats["frames"], elapsed,
             stats["frames"] / max(elapsed, 1e-6), stats["bytes"] * 8 / 1000 / max(elapsed, 1e-6))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("path", help="video file or image")
    ap.add_argument("--url", default="ws://localhost:8000/ws/push")
    ap.add_argument("--fps", type=float, default=10.0)
    ap.add_argument("--quality", type=float, default=0.7, help="JPEG quality 0..1 (phone page default 0.7)")
    ap.add_argument("--max-side", type=int, default=960, help="longest side in px (phone page default 960)")
    ap.add_argument("--duration", type=float, default=0.0, help="stop after N seconds (0 = forever)")
    ap.add_argument("--no-loop", action="store_true", help="stop at end of video instead of looping")
    args = ap.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    try:
        asyncio.run(run(args))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
