"""Tray dedup: turn per-frame detections into one TrayObservation per tray.

    observer = TrayObserver(cfg, camera_id="phone-1", source_kind="live")
    observer.update(frame_obs, frame_bgr)      # pipeline thread, every published FrameObservation
    observer.capture_now()                     # manual capture of the current frame
    observer.list(), observer.get(id), observer.set_status(id, "accepted")
    observer.wait_for_new(last_seq, timeout)   # -> (changed observations, seq) | None
    observer.on_emit.append(fn)                # fn(TrayObservation) after each new observation
    observer.on_change.append(fn)              # fn(TrayObservation, rev) after every change (new, status, VLM)
    observer.apply_vlm(id, VlmEstimate)        # async VLM result -> rewrites foods
    observer.load([(obs, rev), ...])           # startup hydration (no callbacks); observer.clear() forgets all

Emission rules (per tray track_id, see config.yaml `observations`):
  stable  - the tray box center stayed within max_motion of its anchor for >= stable_seconds -> emit
  exit    - track not seen for track_timeout_seconds, never emitted, seen >= emit_on_exit_min_frames
            -> emit from the last frame where it was seen
  once    - a track_id is emitted at most once. A new track id that appears where an emitted
            (or pending) tray was last seen within track_timeout_seconds (IoU >= relink_iou) is
            treated as a ByteTrack id switch and inherits that tray's state.
Tray boxes smaller than min_tray_area (e.g. a sliver of a tray at the frame edge) are ignored.
Plates/bowls without any tray never auto-emit (avoids double counting); use capture_now().
"""
from __future__ import annotations

import logging
import threading
import time
import uuid
from collections import deque
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from traycer_vision import quantity
from traycer_vision.config import PROJECT_DIR
from traycer_vision.schema import (
    CONTAINER_CLASSES, Detection, FoodItem, FrameObservation, ObservationStatus, TrayObservation, VlmEstimate,
)

log = logging.getLogger(__name__)

# Built-in tableware (mirrors detector.ALWAYS_KEEP without importing torch/ultralytics).
BASE_TABLEWARE = frozenset({"cup", "fork"})
STATUSES: frozenset[str] = frozenset({"pending", "accepted", "rejected"})
EVENT_LOG_LEN = 2000


def _get(node: Any, key: str, default: Any = None) -> Any:
    if node is None:
        return default
    if isinstance(node, Mapping):
        return node.get(key, default)
    return getattr(node, key, default)


def _iou(a: list[float], b: list[float]) -> float:
    ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0]))
    iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    inter = ix * iy
    union = quantity.box_area(a) + quantity.box_area(b) - inter
    return inter / union if union > 0 else 0.0


@dataclass
class _TrayTrack:
    track_id: int
    first_seen: float
    last_seen: float
    anchor: tuple[float, float]          # center when the current still period began
    still_since: float
    bbox: list[float]
    frames_seen: int = 0
    emitted: bool = False
    obs: FrameObservation | None = None  # last frame where this tray was seen
    frame: np.ndarray | None = None
    det: Detection | None = None
    aliases: list[int] = field(default_factory=list)


class TrayObserver:
    def __init__(self, cfg: Any, camera_id: str = "phone-1", source_kind: str = "live") -> None:
        self.cfg = cfg
        self.camera_id = camera_id
        self.source_kind = source_kind
        ocfg = _get(cfg, "observations") or {}
        self.stable_seconds = float(_get(ocfg, "stable_seconds", 2.0))
        self.max_motion = float(_get(ocfg, "max_motion", 0.01))
        self.exit_min_frames = int(_get(ocfg, "emit_on_exit_min_frames", 10))
        self.track_timeout = float(_get(ocfg, "track_timeout_seconds", 3.0))
        self.relink_iou = float(_get(ocfg, "relink_iou", 0.5))
        self.min_tray_area = float(_get(ocfg, "min_tray_area", 0.0))
        self.keep = max(1, int(_get(ocfg, "keep", 200)))
        self.snapshot_pad = float(_get(ocfg, "snapshot_pad", 0.03))
        snap = Path(str(_get(ocfg, "snapshot_dir", "snapshots"))).expanduser()
        self.snapshot_dir = snap if snap.is_absolute() else PROJECT_DIR / snap

        self.names = quantity.display_names(cfg)
        keep = _get(_get(cfg, "detector"), "always_keep") or []
        self.tableware = BASE_TABLEWARE | frozenset(str(k) for k in keep)

        self.on_emit: list[Callable[[TrayObservation], Any]] = []
        # fn(snapshot, rev), called outside the lock after every change. rev is per observation and strictly
        # increasing (1 on emit), so a downstream writer can order and dedup snapshots without clocks.
        self.on_change: list[Callable[[TrayObservation, int], Any]] = []

        self._lock = threading.Lock()
        self._cond = threading.Condition(self._lock)
        self._tracks: dict[int, _TrayTrack] = {}
        self._items: deque[TrayObservation] = deque()
        self._by_id: dict[str, TrayObservation] = {}
        self._rev: dict[str, int] = {}
        self._yolo_foods: dict[str, list[FoodItem]] = {}
        self._events: deque[tuple[int, str]] = deque(maxlen=EVENT_LOG_LEN)
        self._seq = 0
        self._latest: tuple[FrameObservation, np.ndarray] | None = None
        self.update_errors = 0

    # -- classification helpers --------------------------------------------

    def display(self, cls: str) -> str:
        return self.names.get(cls, cls)

    def is_tray(self, d: Detection) -> bool:
        return self.display(d.cls) == "tray"

    def is_container(self, d: Detection) -> bool:
        return self.display(d.cls) in CONTAINER_CLASSES

    def is_food(self, d: Detection) -> bool:
        disp = self.display(d.cls)
        return disp not in CONTAINER_CLASSES and d.cls not in self.tableware and disp not in self.tableware

    # -- pipeline hook -----------------------------------------------------

    def update(self, obs: FrameObservation, frame: np.ndarray) -> None:
        """Called from the pipeline thread for every published FrameObservation. Never raises."""
        try:
            self._update(obs, frame, time.monotonic())
        except Exception:
            self.update_errors += 1
            if self.update_errors <= 3 or self.update_errors % 100 == 0:
                log.exception("TrayObserver.update failed (%d errors so far)", self.update_errors)

    def _update(self, obs: FrameObservation, frame: np.ndarray, now: float) -> None:
        to_emit: list[tuple[FrameObservation, np.ndarray, Detection, str]] = []
        with self._lock:
            self._latest = (obs, frame)
            trays = [d for d in obs.detections if self.is_tray(d) and d.track_id is not None
                     and quantity.box_area(d.bbox) >= self.min_tray_area]
            present = {d.track_id for d in trays}
            for d in trays:
                tid = int(d.track_id)  # type: ignore[arg-type]
                c = quantity.center(d.bbox)
                st = self._tracks.get(tid)
                if st is None:
                    st = self._relink(d, present, now) or _TrayTrack(
                        track_id=tid, first_seen=now, last_seen=now, anchor=c, still_since=now, bbox=list(d.bbox))
                    self._tracks[tid] = st
                if max(abs(c[0] - st.anchor[0]), abs(c[1] - st.anchor[1])) > self.max_motion:
                    st.anchor, st.still_since = c, now
                st.last_seen, st.bbox, st.frames_seen = now, list(d.bbox), st.frames_seen + 1
                st.obs, st.frame, st.det = obs, frame, d
                if not st.emitted and now - st.still_since >= self.stable_seconds:
                    st.emitted = True
                    to_emit.append((obs, frame, d, "stable"))
            for tid, st in list(self._tracks.items()):
                if tid in present or now - st.last_seen < self.track_timeout:
                    continue
                if not st.emitted and st.frames_seen >= self.exit_min_frames and st.obs is not None:
                    st.emitted = True
                    to_emit.append((st.obs, st.frame, st.det, "exit"))  # type: ignore[arg-type]
                del self._tracks[tid]
        for f_obs, f_frame, det, why in to_emit:
            o = self._build(f_obs, f_frame, det, trigger="auto")
            log.info("tray observation %s (%s): tray track %s, %d foods: %s", o.id, why, det.track_id,
                     len(o.foods), ", ".join(f.display for f in o.foods) or "-")
            self._add(o)

    def _relink(self, d: Detection, present: set[int | None], now: float) -> _TrayTrack | None:
        """ByteTrack id switch: a new id where a recently-seen, now-absent tray was. Caller holds the lock."""
        best, best_iou = None, self.relink_iou
        for tid, st in self._tracks.items():
            if tid in present or now - st.last_seen >= self.track_timeout:
                continue
            iou = _iou(st.bbox, d.bbox)
            if iou >= best_iou:
                best, best_iou = tid, iou
        if best is None:
            return None
        st = self._tracks.pop(best)
        log.info("tray track %s relinked to %s (IoU %.2f, emitted=%s)", best, d.track_id, best_iou, st.emitted)
        st.aliases.append(st.track_id)
        st.track_id = int(d.track_id)  # type: ignore[arg-type]
        return st

    # -- manual capture ----------------------------------------------------

    def capture_now(self, obs: FrameObservation | None = None, frame: np.ndarray | None = None,
                    trigger: str = "manual") -> TrayObservation | None:
        """One observation for the largest tray in the frame (whole frame if no tray).
        Defaults to the latest frame seen by update(); None if there is none yet."""
        with self._lock:
            if obs is None or frame is None:
                if self._latest is None:
                    return None
                obs, frame = self._latest
            trays = [d for d in obs.detections if self.is_tray(d)]
            tray = max(trays, key=lambda d: quantity.box_area(d.bbox)) if trays else None
            if tray is not None and tray.track_id is not None:
                st = self._tracks.get(int(tray.track_id))
                if st is not None:
                    st.emitted = True
        o = self._build(obs, frame, tray, trigger=trigger)  # type: ignore[arg-type]
        log.info("tray observation %s (%s): tray track %s, %d foods", o.id, trigger,
                 tray.track_id if tray else None, len(o.foods))
        self._add(o)
        return o.model_copy(deep=True)

    # -- building ----------------------------------------------------------

    def _build(self, obs: FrameObservation, frame: np.ndarray, tray: Detection | None, trigger: str) -> TrayObservation:
        bbox = list(tray.bbox) if tray is not None else [0.0, 0.0, 1.0, 1.0]
        containers = [d for d in obs.detections if self.is_container(d)]
        foods = [
            quantity.food_item(d, containers, self.cfg)
            for d in obs.detections
            if self.is_food(d) and quantity.contains_point(bbox, quantity.center(d.bbox))
        ]
        oid = uuid.uuid4().hex[:12]
        o = TrayObservation(
            id=oid,
            tray_track_id=tray.track_id if tray is not None else None,
            camera_id=obs.camera_id or self.camera_id,
            source=obs.source or self.source_kind,  # type: ignore[arg-type]
            frame_id=obs.frame_id,
            bbox=bbox,
            foods=foods,
            trigger=trigger,  # type: ignore[arg-type]
            status="pending",
        )
        o.snapshot_path = self._save_snapshot(oid, frame, bbox)
        return o

    def _save_snapshot(self, oid: str, frame: np.ndarray | None, bbox: list[float]) -> str | None:
        if frame is None:
            return None
        try:
            h, w = frame.shape[:2]
            p = self.snapshot_pad
            x1, y1 = int(max(0.0, bbox[0] - p) * w), int(max(0.0, bbox[1] - p) * h)
            x2, y2 = int(min(1.0, bbox[2] + p) * w), int(min(1.0, bbox[3] + p) * h)
            crop = frame[y1:y2, x1:x2] if x2 > x1 and y2 > y1 else frame
            self.snapshot_dir.mkdir(parents=True, exist_ok=True)
            path = self.snapshot_dir / f"{oid}.jpg"
            if not cv2.imwrite(str(path), crop, [cv2.IMWRITE_JPEG_QUALITY, 90]):
                log.warning("snapshot write failed: %s", path)
                return None
            return str(path)
        except Exception:
            log.exception("snapshot for %s failed", oid)
            return None

    # -- store -------------------------------------------------------------

    def _bump(self, oid: str) -> None:
        """Caller holds the lock."""
        self._seq += 1
        self._events.append((self._seq, oid))
        self._cond.notify_all()

    def _evict_locked(self) -> None:
        """Caller holds the lock."""
        while len(self._items) > self.keep:
            old = self._items.pop()
            self._by_id.pop(old.id, None)
            self._yolo_foods.pop(old.id, None)
            self._rev.pop(old.id, None)

    def _add(self, o: TrayObservation) -> None:
        with self._lock:
            self._items.appendleft(o)
            self._by_id[o.id] = o
            rev = self._rev[o.id] = self._rev.get(o.id, 0) + 1
            self._evict_locked()
            self._bump(o.id)
            snapshot = o.model_copy(deep=True)
        for fn in list(self.on_emit):
            try:
                fn(snapshot)
            except Exception:
                log.exception("on_emit callback %r failed", fn)
        self._notify_change(snapshot, rev)

    def _notify_change(self, snapshot: TrayObservation, rev: int) -> None:
        """Run on_change callbacks outside the lock; a failing callback never affects the pipeline."""
        for fn in list(self.on_change):
            try:
                fn(snapshot, rev)
            except Exception:
                log.exception("on_change callback %r failed", fn)

    def rev_of(self, oid: str) -> int:
        """Current revision of an observation (0 if unknown)."""
        with self._lock:
            return self._rev.get(oid, 0)

    def load(self, items: Iterable[tuple[TrayObservation, int]]) -> int:
        """Prefill the store at startup from persisted rows: (observation, rev) pairs, any order.

        Sorted by ts so the newest ends up first; replaces an existing id; keeps the higher rev;
        trims to `keep`. No seq bump and no callbacks: nothing downstream sees hydration as a change.
        Returns the number of items loaded."""
        rows = sorted(items, key=lambda it: it[0].ts)
        with self._lock:
            for o, rev in rows:
                old = self._by_id.get(o.id)
                if old is not None:
                    try:
                        self._items.remove(old)
                    except ValueError:
                        pass
                self._items.appendleft(o)
                self._by_id[o.id] = o
                self._rev[o.id] = max(int(rev), self._rev.get(o.id, 0))
            self._evict_locked()
        return len(rows)

    def clear(self) -> int:
        """Forget every stored observation (service reset). Live tray tracks keep their `emitted` flag, so a
        tray still under the camera is not emitted again. Waiters wake with no changes; no callbacks run.
        Returns the number of observations dropped."""
        with self._lock:
            n = len(self._items)
            self._items.clear()
            self._by_id.clear()
            self._yolo_foods.clear()
            self._events.clear()
            self._seq += 1
            self._cond.notify_all()
        return n

    @property
    def seq(self) -> int:
        return self._seq

    def __len__(self) -> int:
        return len(self._items)

    def counts(self) -> dict[str, int]:
        with self._lock:
            out = {s: 0 for s in STATUSES}
            for o in self._items:
                out[o.status] = out.get(o.status, 0) + 1
            out["total"] = len(self._items)
            return out

    def list(self, limit: int | None = None, status: str | None = None) -> list[TrayObservation]:
        with self._lock:
            items = [o for o in self._items if status is None or o.status == status]
            if limit is not None:
                items = items[:max(0, limit)]
            return [o.model_copy(deep=True) for o in items]

    def get(self, oid: str) -> TrayObservation | None:
        with self._lock:
            o = self._by_id.get(oid)
            return o.model_copy(deep=True) if o is not None else None

    def set_status(self, oid: str, status: ObservationStatus | str) -> TrayObservation | None:
        if status not in STATUSES:
            raise ValueError(f"status must be one of {sorted(STATUSES)}")
        with self._lock:
            o = self._by_id.get(oid)
            if o is None:
                return None
            o.status = status  # type: ignore[assignment]
            rev = self._rev[oid] = self._rev.get(oid, 0) + 1
            self._bump(oid)
            snapshot = o.model_copy(deep=True)
        self._notify_change(snapshot, rev)
        return snapshot

    def wait_for_new(self, last_seq: int, timeout: float | None = None) -> tuple[list[TrayObservation], int] | None:
        """Block until something changed after last_seq. Returns (changed observations, current seq)
        (current versions, oldest change first, each id once) or None on timeout."""
        with self._cond:
            if not self._cond.wait_for(lambda: self._seq > last_seq, timeout):
                return None
            ids: list[str] = []
            for seq, oid in self._events:
                if seq > last_seq and oid not in ids:
                    ids.append(oid)
            out = [self._by_id[i].model_copy(deep=True) for i in ids if i in self._by_id]
            return out, self._seq

    # -- VLM ---------------------------------------------------------------

    def apply_vlm(self, oid: str, est: VlmEstimate) -> TrayObservation | None:
        """Store a VLM estimate; if it has items, rewrite foods from them (method="vlm")."""
        with self._lock:
            o = self._by_id.get(oid)
            if o is None:
                log.warning("apply_vlm: unknown observation %s", oid)
                return None
            o.vlm = est
            if est.items:
                yolo = self._yolo_foods.setdefault(oid, [f.model_copy(deep=True) for f in o.foods])
                o.foods = self._vlm_foods(o, yolo, est)
            rev = self._rev[oid] = self._rev.get(oid, 0) + 1
            self._bump(oid)
            snapshot = o.model_copy(deep=True)
        self._notify_change(snapshot, rev)
        return snapshot

    def _vlm_foods(self, o: TrayObservation, yolo: list[FoodItem], est: VlmEstimate) -> list[FoodItem]:
        used: set[int] = set()
        tray_area = min(1.0, max(0.0, quantity.box_area(o.bbox)))
        out: list[FoodItem] = []
        for item in est.items:
            name = item.name.strip()
            key = name.lower()
            match = None
            for i, f in enumerate(yolo):
                if i in used:
                    continue
                cands = {f.display.lower(), f.cls.lower()}
                if any(c and (c in key or key in c) for c in cands):
                    if match is None or f.conf > yolo[match].conf:
                        match = i
            frac = float(item.leftover_fraction)
            grams = item.est_mass_g if item.est_mass_g is not None else None
            if match is not None:
                used.add(match)
                base = yolo[match]
                if grams is None:
                    table = (_get(_get(self.cfg, "quantity"), "full_portion_grams") or {})
                    disp = key if key in table else base.display
                    grams = quantity.mass_for(frac, disp, self.cfg)
                out.append(base.model_copy(update={
                    "display": name or base.display,
                    "leftover_frac": round(frac, 3),
                    "leftover_level": quantity.level_for(frac, self.cfg),
                    "est_mass_g": round(float(grams), 1),
                    "method": "vlm",
                }))
            else:
                if grams is None:
                    grams = quantity.mass_for(frac, key, self.cfg)
                out.append(FoodItem(
                    cls=name, display=name, conf=float(item.confidence), track_id=None, bbox=list(o.bbox),
                    area_frac=tray_area, container_cls="tray" if o.bbox != [0.0, 0.0, 1.0, 1.0] else None,
                    container_area_ratio=None, leftover_frac=round(frac, 3),
                    leftover_level=quantity.level_for(frac, self.cfg), est_mass_g=round(float(grams), 1),
                    method="vlm",
                ))
        return out

    def yolo_foods(self, oid: str) -> list[FoodItem] | None:
        """Original box-area foods for an observation the VLM rewrote (debugging)."""
        with self._lock:
            foods = self._yolo_foods.get(oid)
            return [f.model_copy(deep=True) for f in foods] if foods is not None else None
