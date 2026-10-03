"""Frame sources and the latest-frame slot.

Every source writes decoded BGR frames into its own `LatestFrame`; consumers
(the inference thread) only ever see the newest frame, so a slow detector
drops frames instead of building up latency.
"""
from __future__ import annotations

import logging
import sys
import threading
import time
from abc import ABC, abstractmethod
from collections import deque
from pathlib import Path
from typing import Any, Generic, TypeVar

import cv2
import numpy as np

from traycer_vision.config import resolve_path
from traycer_vision.schema import SourceKind

log = logging.getLogger(__name__)

T = TypeVar("T")

# A source counts as connected if a frame arrived within this many seconds.
STALE_AFTER_S = 3.0
RECONNECT_BACKOFF_S = (1.0, 2.0, 4.0, 5.0)
IMAGE_SUFFIXES = frozenset({".jpg", ".jpeg", ".png", ".bmp", ".webp"})
STILL_IMAGE_FPS = 10.0  # republish rate when source.file is a still image


class VersionedSlot(Generic[T]):
    """Thread-safe single-value slot with a monotonically increasing sequence number."""

    def __init__(self) -> None:
        self._cond = threading.Condition()
        self._value: T | None = None
        self._seq = 0

    @property
    def seq(self) -> int:
        return self._seq

    def put(self, value: T) -> int:
        with self._cond:
            self._value = value
            self._seq += 1
            self._cond.notify_all()
            return self._seq

    def get(self) -> tuple[T, int] | None:
        with self._cond:
            return None if self._seq == 0 else (self._value, self._seq)  # type: ignore[return-value]

    def wait_for_new(self, last_seq: int, timeout: float | None = None) -> tuple[T, int] | None:
        """Block until seq > last_seq (or timeout). Returns (value, seq) or None on timeout."""
        with self._cond:
            if not self._cond.wait_for(lambda: self._seq > last_seq, timeout):
                return None
            return self._value, self._seq  # type: ignore[return-value]


class LatestFrame:
    """Single-slot holder for the newest frame: put(frame, ts) / get() -> (frame, ts, seq)."""

    def __init__(self) -> None:
        self._slot: VersionedSlot[tuple[np.ndarray, float]] = VersionedSlot()

    @property
    def seq(self) -> int:
        return self._slot.seq

    def put(self, frame: np.ndarray, ts: float | None = None) -> int:
        return self._slot.put((frame, time.time() if ts is None else ts))

    def get(self) -> tuple[np.ndarray, float, int] | None:
        return _flatten(self._slot.get())

    def wait_for_new(self, last_seq: int, timeout: float | None = None) -> tuple[np.ndarray, float, int] | None:
        return _flatten(self._slot.wait_for_new(last_seq, timeout))


def _flatten(item: tuple[tuple[np.ndarray, float], int] | None) -> tuple[np.ndarray, float, int] | None:
    if item is None:
        return None
    (frame, ts), seq = item
    return frame, ts, seq


class RateMeter:
    """Rolling events-per-second over a short window."""

    def __init__(self, window_s: float = 2.0) -> None:
        self._window = window_s
        self._times: deque[float] = deque()
        self._lock = threading.Lock()

    def tick(self) -> None:
        now = time.monotonic()
        with self._lock:
            self._times.append(now)
            self._prune(now)

    def rate(self) -> float | None:
        """Events/sec, or None if fewer than 2 events in the window."""
        with self._lock:
            self._prune(time.monotonic())
            if len(self._times) < 2:
                return None
            span = self._times[-1] - self._times[0]
            return (len(self._times) - 1) / span if span > 0 else None

    def _prune(self, now: float) -> None:
        while self._times and now - self._times[0] > self._window:
            self._times.popleft()


def resize_max_side(frame: np.ndarray, max_side: int) -> np.ndarray:
    """Downscale so the longer side is <= max_side (0 disables)."""
    if max_side <= 0:
        return frame
    h, w = frame.shape[:2]
    longest = max(h, w)
    if longest <= max_side:
        return frame
    scale = max_side / longest
    return cv2.resize(frame, (max(1, round(w * scale)), max(1, round(h * scale))), interpolation=cv2.INTER_AREA)


class FrameSource(ABC):
    """Base class: subclasses call _publish(frame) for each new frame."""

    kind: SourceKind = "live"

    def __init__(self, name: str, max_side: int = 0) -> None:
        self.name = name
        self.latest = LatestFrame()
        self.frames_in = 0
        self._max_side = int(max_side or 0)
        self._last_frame_mono: float | None = None
        self._in_rate = RateMeter()

    @abstractmethod
    def start(self) -> None: ...

    @abstractmethod
    def stop(self) -> None: ...

    def is_connected(self) -> bool:
        last = self._last_frame_mono
        return last is not None and time.monotonic() - last < STALE_AFTER_S

    @property
    def fps_in(self) -> float | None:
        return self._in_rate.rate()

    def _publish(self, frame: np.ndarray) -> None:
        self.latest.put(resize_max_side(frame, self._max_side), time.time())
        self._last_frame_mono = time.monotonic()
        self.frames_in += 1
        self._in_rate.tick()


class PushSource(FrameSource):
    """Frames pushed as JPEG bytes (phone page over /ws/push)."""

    kind: SourceKind = "live"

    def __init__(self, max_side: int = 0, max_fps: float = 15.0) -> None:
        super().__init__("push", max_side)
        # 15% tolerance so network jitter at exactly max_fps does not drop every other frame
        self._min_interval = 0.85 / max_fps if max_fps > 0 else 0.0
        self._next_accept = 0.0
        self._lock = threading.Lock()
        self.dropped = 0
        self.decode_errors = 0

    def start(self) -> None:
        log.info("push source ready (waiting for frames on /ws/push)")

    def stop(self) -> None:
        pass

    def feed(self, jpeg_bytes: bytes) -> bool:
        """Decode and publish one JPEG. Returns False if rate-limited or undecodable."""
        if not self._admit():
            return False
        frame = cv2.imdecode(np.frombuffer(jpeg_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
        if frame is None:
            self.decode_errors += 1
            if self.decode_errors in (1, 10) or self.decode_errors % 100 == 0:
                log.warning("push: could not decode frame (%d bytes); %d errors so far", len(jpeg_bytes), self.decode_errors)
            return False
        self._publish(frame)
        return True

    def _admit(self) -> bool:
        now = time.monotonic()
        with self._lock:
            if now < self._next_accept:
                self.dropped += 1
                return False
            self._next_accept = now + self._min_interval
            return True


class CvSource(FrameSource):
    """cv2.VideoCapture wrapper for a local camera index, a stream URL, or a looping file."""

    def __init__(self, source_kind: str, target: int | str, max_side: int = 0) -> None:
        if source_kind not in ("camera", "url", "file"):
            raise ValueError(f"CvSource does not handle kind {source_kind!r}")
        super().__init__(f"{source_kind}:{target}", max_side)
        self.source_kind = source_kind
        self.kind = "recorded" if source_kind == "file" else "live"
        self._target = target
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, name=f"capture-{self.source_kind}", daemon=True)
        self._thread.start()
        log.info("capture started: %s", self.name)

    def stop(self) -> None:
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=3.0)

    def _open(self) -> cv2.VideoCapture | None:
        if self.source_kind == "camera":
            backend = cv2.CAP_AVFOUNDATION if sys.platform == "darwin" else cv2.CAP_ANY
            cap = cv2.VideoCapture(int(self._target), backend)
        elif self.source_kind == "file":
            path = resolve_path(str(self._target))
            if not path.exists():
                log.error("video file not found: %s", path)
                return None
            cap = cv2.VideoCapture(str(path))
        else:
            cap = cv2.VideoCapture(str(self._target))
        if not cap.isOpened():
            cap.release()
            return None
        cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        return cap

    def _run(self) -> None:
        attempt = 0
        while not self._stop.is_set():
            frames = self._capture_once()
            if self._stop.is_set():
                break
            attempt = 0 if frames > 0 else attempt
            delay = RECONNECT_BACKOFF_S[min(attempt, len(RECONNECT_BACKOFF_S) - 1)]
            attempt += 1
            log.warning("%s: %s; retrying in %.0fs", self.name, "stream ended" if frames else "cannot open", delay)
            self._stop.wait(delay)
        log.info("capture stopped: %s", self.name)

    def _capture_once(self) -> int:
        """One open/read cycle. Returns the number of frames read before it ended."""
        if self._is_still_image():
            return self._loop_image()
        cap = self._open()
        if cap is None:
            return 0
        try:
            return self._read_file(cap) if self.source_kind == "file" else self._read_live(cap)
        except Exception:
            log.exception("capture error on %s", self.name)
            return 0
        finally:
            cap.release()

    def _is_still_image(self) -> bool:
        return self.source_kind == "file" and Path(str(self._target)).suffix.lower() in IMAGE_SUFFIXES

    def _loop_image(self) -> int:
        """Republish a still image at STILL_IMAGE_FPS (handy for testing the detector on one photo)."""
        image = cv2.imread(str(resolve_path(str(self._target))))
        if image is None:
            log.error("cannot read image: %s", self._target)
            return 0
        frames = 0
        while not self._stop.is_set():
            self._publish(image)
            frames += 1
            self._stop.wait(1.0 / STILL_IMAGE_FPS)
        return frames

    def _read_live(self, cap: cv2.VideoCapture) -> int:
        """Read until failure. The thread always holds only the newest frame."""
        frames = 0
        while not self._stop.is_set():
            ok, frame = cap.read()
            if not ok or frame is None:
                break
            self._publish(frame)
            frames += 1
        return frames

    def _read_file(self, cap: cv2.VideoCapture) -> int:
        """Loop the file forever, paced to its native FPS."""
        fps = cap.get(cv2.CAP_PROP_FPS)
        period = 1.0 / fps if fps and 1.0 <= fps <= 240.0 else 1.0 / 30.0
        frames = 0
        next_t = time.monotonic()
        while not self._stop.is_set():
            ok, frame = cap.read()
            if not ok:
                cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                ok, frame = cap.read()
                if not ok:
                    break  # unreadable; reopen via _run
            self._publish(frame)
            frames += 1
            next_t += period
            now = time.monotonic()
            if next_t - now < -1.0:  # fell far behind (e.g. laptop slept); resync
                next_t = now
            self._stop.wait(max(0.0, next_t - now))
        return frames


def make_source(cfg: Any) -> FrameSource:
    """Build the frame source selected by cfg.source.kind."""
    src = cfg.source
    kind = str(src.kind).lower()
    max_side = int(src.get("max_side", 0) or 0)
    if kind == "push":
        return PushSource(max_side=max_side, max_fps=float(cfg.server.get("push_max_fps", 15)))
    if kind == "camera":
        return CvSource("camera", int(src.camera_index), max_side)
    if kind == "url":
        if not src.url:
            raise ValueError("source.kind=url but source.url is empty")
        return CvSource("url", str(src.url), max_side)
    if kind == "file":
        return CvSource("file", str(src.file), max_side)
    raise ValueError(f"unknown source.kind {src.kind!r} (expected push|camera|url|file)")
