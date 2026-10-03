"""Inference pipeline: latest frame -> detector.track -> annotate -> JPEG + FrameObservation.

The detector and annotate function are duck-typed so this module imports
cleanly whether or not traycer_vision.detector / traycer_vision.annotate exist:

    detector.track(frame_bgr) -> list[Detection]      (optional attr: stride: int)
    annotate_fn(frame_bgr, detections, hud) -> np.ndarray   (returns a NEW frame)

hud = {"source": "live"|"recorded", "fps": float|None, "connected": bool,
       "clock": "12:24:17 PM", "camera_id": str}
"""
from __future__ import annotations

import logging
import threading
import time
from datetime import datetime
from typing import Any, Callable, Protocol

import cv2
import numpy as np

from traycer_vision.capture import FrameSource, RateMeter, VersionedSlot
from traycer_vision.schema import Detection, FrameObservation

log = logging.getLogger(__name__)

AnnotateFn = Callable[[np.ndarray, list[Detection], dict[str, Any]], np.ndarray]

PLACEHOLDER_PERIOD_S = 0.5  # ~2 fps "CAMERA DISCONNECTED" frames
DEFAULT_FRAME_SIZE = (1280, 720)


class DetectorLike(Protocol):
    def track(self, frame_bgr: np.ndarray) -> list[Detection]: ...


class NullDetector:
    """Stand-in detector that never finds anything."""

    name = "null"
    stride = 1

    def track(self, frame_bgr: np.ndarray) -> list[Detection]:
        return []


# ---------------------------------------------------------------------------
# Fallback drawing (used when traycer_vision.annotate is unavailable)
# ---------------------------------------------------------------------------

_FONT = cv2.FONT_HERSHEY_SIMPLEX


def _text(img: np.ndarray, text: str, org: tuple[int, int], scale: float, color: tuple[int, int, int],
          thickness: int = 2, bg: tuple[int, int, int] | None = (0, 0, 0)) -> None:
    """Draw text with a solid background box; org is the top-left corner."""
    (tw, th), base = cv2.getTextSize(text, _FONT, scale, thickness)
    x, y = org
    if bg is not None:
        cv2.rectangle(img, (x - 6, y - 6), (x + tw + 6, y + th + base + 6), bg, -1)
    cv2.putText(img, text, (x, y + th), _FONT, scale, color, thickness, cv2.LINE_AA)


def draw_hud(img: np.ndarray, hud: dict[str, Any]) -> None:
    """In-place HUD: 'LIVE CAM 12:24:17 PM' top-left, 'FPS 14.8' top-right."""
    h, w = img.shape[:2]
    scale = max(0.5, min(1.0, w / 1280.0))
    live = hud.get("source") == "live"
    label = f"{'LIVE CAM' if live else 'RECORDED'}  {hud.get('clock', '')}"
    _text(img, label, (16, 14), 0.8 * scale, (255, 255, 255))
    dot_color = (40, 40, 230) if live and hud.get("connected") else (120, 120, 120)
    (tw, th), _ = cv2.getTextSize(label, _FONT, 0.8 * scale, 2)
    cv2.circle(img, (16 + tw + 22, 14 + th // 2 + 2), max(5, int(8 * scale)), dot_color, -1)
    fps = hud.get("fps")
    fps_label = f"FPS {fps:.1f}" if fps else "FPS --"
    (fw, _), _ = cv2.getTextSize(fps_label, _FONT, 0.8 * scale, 2)
    _text(img, fps_label, (w - fw - 16, 14), 0.8 * scale, (255, 255, 255))
    cam = hud.get("camera_id")
    if cam:
        _text(img, str(cam), (16, h - 40), 0.55 * scale, (200, 200, 200), 1)


def null_annotate(frame_bgr: np.ndarray, detections: list[Detection], hud: dict[str, Any]) -> np.ndarray:
    """Minimal annotator: plain boxes (if any) plus the HUD. Returns a new frame."""
    out = frame_bgr.copy()
    h, w = out.shape[:2]
    for det in detections:
        x1, y1, x2, y2 = det.bbox
        p1, p2 = (int(x1 * w), int(y1 * h)), (int(x2 * w), int(y2 * h))
        cv2.rectangle(out, p1, p2, (40, 170, 255), 2)
        _text(out, f"{det.cls} {det.conf:.2f}", (p1[0] + 4, max(8, p1[1] - 26)), 0.6, (0, 0, 0), 1, (40, 170, 255))
    draw_hud(out, hud)
    return out


def make_placeholder(size: tuple[int, int], text: str = "CAMERA DISCONNECTED") -> np.ndarray:
    w, h = size
    img = np.full((h, w, 3), 24, dtype=np.uint8)
    scale = max(0.8, w / 900.0)
    (tw, th), _ = cv2.getTextSize(text, _FONT, scale, 3)
    _text(img, text, ((w - tw) // 2, (h - th) // 2), scale, (90, 90, 255), 3, bg=None)
    return img


def hud_clock() -> str:
    return datetime.now().strftime("%I:%M:%S %p").lstrip("0")


# ---------------------------------------------------------------------------
# Pipeline
# ---------------------------------------------------------------------------


class Pipeline:
    """Owns the inference thread and the latest annotated JPEG / observation."""

    def __init__(self, cfg: Any, source: FrameSource, detector: DetectorLike | None = None,
                 annotate_fn: AnnotateFn | None = None, observer: Any | None = None) -> None:
        self.cfg = cfg
        # Optional duck-typed consumer: observer.update(frame_obs, frame_bgr) after each publish
        self.observer = observer
        self.source = source
        self.detector: DetectorLike = detector if detector is not None else NullDetector()
        self.annotate_fn: AnnotateFn = annotate_fn if annotate_fn is not None else null_annotate
        self.camera_id = str(cfg.source.get("camera_id", "phone-1"))
        self.jpeg_quality = int(cfg.server.get("mjpeg_quality", 80))
        self.stride = max(1, int(getattr(self.detector, "stride", None) or cfg.detector.get("stride", 1) or 1))

        self._jpeg: VersionedSlot[bytes] = VersionedSlot()
        self._obs: VersionedSlot[FrameObservation] = VersionedSlot()
        self._rate = RateMeter()
        self._last_dets: list[Detection] = []
        self._frame_size = DEFAULT_FRAME_SIZE
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

        self.frames_processed = 0
        self.detector_errors = 0
        self.annotate_errors = 0

    # -- public API ---------------------------------------------------------

    @property
    def is_null_detector(self) -> bool:
        return isinstance(self.detector, NullDetector)

    @property
    def fps(self) -> float | None:
        rate = self._rate.rate()
        return round(rate, 1) if rate is not None else None

    @property
    def latest_annotated_jpeg(self) -> bytes | None:
        item = self._jpeg.get()
        return item[0] if item else None

    @property
    def latest_observation(self) -> FrameObservation | None:
        item = self._obs.get()
        return item[0] if item else None

    @property
    def jpeg_seq(self) -> int:
        return self._jpeg.seq

    @property
    def observation_seq(self) -> int:
        return self._obs.seq

    def wait_for_new_jpeg(self, last_seq: int, timeout: float | None = None) -> tuple[bytes, int] | None:
        return self._jpeg.wait_for_new(last_seq, timeout)

    def wait_for_new_observation(self, last_seq: int, timeout: float | None = None) -> tuple[FrameObservation, int] | None:
        return self._obs.wait_for_new(last_seq, timeout)

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, name="inference", daemon=True)
        self._thread.start()
        log.info("pipeline started (detector=%s, stride=%d)", type(self.detector).__name__, self.stride)

    def stop(self) -> None:
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=5.0)

    # -- inference thread ---------------------------------------------------

    def _run(self) -> None:
        last_seq = 0
        while not self._stop.is_set():
            try:
                item = self.source.latest.wait_for_new(last_seq, timeout=PLACEHOLDER_PERIOD_S)
                if item is not None:
                    frame, _ts, last_seq = item
                    self._process(frame, last_seq)
                elif not self.source.is_connected():
                    self._emit_placeholder()
            except Exception:  # never let the thread die
                log.exception("pipeline iteration failed")
                self._stop.wait(0.1)

    def _process(self, frame: np.ndarray, seq: int) -> None:
        h, w = frame.shape[:2]
        self._frame_size = (w, h)
        self._rate.tick()
        run_detector = self.frames_processed % self.stride == 0
        self.frames_processed += 1
        if run_detector:
            dets = self._run_detector(frame)
            self._last_dets = dets or []
            if dets is not None:
                obs = FrameObservation(
                    frame_id=seq, camera_id=self.camera_id, source=self.source.kind,
                    w=w, h=h, fps=self.fps, detections=dets,
                )
                self._obs.put(obs)
                if self.observer is not None:
                    self.observer.update(obs, frame)  # unannotated frame; update() never raises
        annotated = self._annotate(frame, self._last_dets, connected=True)
        self._publish_jpeg(annotated)

    def _run_detector(self, frame: np.ndarray) -> list[Detection] | None:
        """Returns detections, or None if the detector raised (error is logged)."""
        try:
            return list(self.detector.track(frame))
        except Exception:
            self.detector_errors += 1
            if self.detector_errors <= 3 or self.detector_errors % 100 == 0:
                log.exception("detector.track failed (%d errors so far)", self.detector_errors)
            return None

    def _annotate(self, frame: np.ndarray, dets: list[Detection], connected: bool) -> np.ndarray:
        hud = self._hud(connected)
        try:
            out = self.annotate_fn(frame, dets, hud)
            if isinstance(out, np.ndarray):
                return out
            raise TypeError(f"annotate_fn returned {type(out).__name__}, expected ndarray")
        except Exception:
            self.annotate_errors += 1
            if self.annotate_errors <= 3 or self.annotate_errors % 100 == 0:
                log.exception("annotate_fn failed (%d errors so far); using fallback", self.annotate_errors)
            return null_annotate(frame, dets, hud)

    def _hud(self, connected: bool) -> dict[str, Any]:
        return {
            "source": self.source.kind,
            "fps": self.fps if connected else None,
            "connected": connected,
            "clock": hud_clock(),
            "camera_id": self.camera_id,
        }

    def _emit_placeholder(self) -> None:
        img = self._annotate(make_placeholder(self._frame_size), [], connected=False)
        self._publish_jpeg(img)

    def _publish_jpeg(self, img: np.ndarray) -> None:
        ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, self.jpeg_quality])
        if not ok:
            log.warning("JPEG encode failed")
            return
        self._jpeg.put(buf.tobytes())
