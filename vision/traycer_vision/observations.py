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

Emission rules (per anchor track_id, see config.yaml `observations`):
  stable  - the anchor box center stayed within max_motion of its anchor for >= stable_seconds
            (plate_stable_seconds for plates/bowls) -> emit
  exit    - track not seen for track_timeout_seconds, never emitted, seen >= emit_on_exit_min_frames
            -> emit from the last frame where it was seen
  once    - a track_id is emitted at most once. A new track id that appears where an emitted
            (or pending) anchor of the same kind was last seen within track_timeout_seconds
            (IoU >= relink_iou) is treated as a ByteTrack id switch and inherits that anchor's state.
            An emitted id that expired and comes back (ByteTrack re-activates lost tracks for longer than
            track_timeout_seconds) is remembered for DONE_MEMORY_S and never counted again.
  concurrent - overlapping track lifetimes and same-kind boxes (IoU >= 0.7) are reconciled before
            emission unless common-frame evidence established separate returns. Aliases share that
            evidence. A counted tray also claims contained dish tracks, even those expiring now,
            so their older exit frames do not produce more observations of that return.
  exit frames use the sharpest crop the track produced (variance of the Laplacian), not the last frame,
            because an anchor that leaves the view is usually moving and the last frame is motion-blurred.
Anchors are trays and, with `emit_plates`, plates/bowls that are not on a tray:
  covered - a plate/bowl whose center lies inside any tray box (even a sliver too small to anchor) or
            inside a clearly larger plate/bowl is covered: the outer container is the observation and the
            covered one never emits. Covered is sticky for the life of the track, so a tray detection that
            flickers cannot let its plates slip through.
  absorb  - if a plate was emitted on its own and a tray later emits with that plate inside it, the plate's
            pending or AI-accepted observation is rejected (superseded) so the dish is counted once.
            Observing both together inside the tray overrides their earlier separation; stale tray
            positions alone do not.
            Staff-reviewed observations are preserved.
Anchor boxes smaller than min_tray_area / min_plate_area (e.g. a sliver at the frame edge) never anchor.
capture_now() counts every dish in the captured region once and stops their auto-emission.
"""
from __future__ import annotations

import logging
import math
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
# How long an emitted track id stays remembered after its track expired. ByteTrack keeps lost tracks for
# `track_buffer` frames and re-activates the same id, which can outlive track_timeout_seconds; without this
# memory the re-activated id would look new and the same tray would be counted twice.
DONE_MEMORY_S = 60.0
DUPLICATE_IOU = 0.7  # concurrent tracker boxes for the same physical return
SHARPNESS_SIDE = 256  # crops are downscaled to this before measuring sharpness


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


def _sharpness(frame: np.ndarray, bbox: list[float]) -> float:
    """Variance of the Laplacian of the (downscaled, gray) crop: motion blur drives it toward 0."""
    try:
        h, w = frame.shape[:2]
        x1, y1 = int(max(0.0, bbox[0]) * w), int(max(0.0, bbox[1]) * h)
        x2, y2 = int(min(1.0, bbox[2]) * w), int(min(1.0, bbox[3]) * h)
        if x2 - x1 < 2 or y2 - y1 < 2:
            return 0.0
        crop = frame[y1:y2, x1:x2]
        scale = SHARPNESS_SIDE / max(crop.shape[0], crop.shape[1])
        if scale < 1.0:
            crop = cv2.resize(crop, (max(2, int(crop.shape[1] * scale)), max(2, int(crop.shape[0] * scale))),
                              interpolation=cv2.INTER_AREA)
        gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY) if crop.ndim == 3 else crop
        return float(cv2.Laplacian(gray, cv2.CV_64F).var())
    except Exception:
        return 0.0


@dataclass
class _TrayTrack:
    track_id: int
    first_seen: float
    last_seen: float
    anchor: tuple[float, float]          # center when the current still period began
    still_since: float
    bbox: list[float]
    kind: str = "tray"                   # display class of the anchor: tray | plate | bowl
    covered: bool = False                # plate/bowl seen inside a tray (or larger dish): sticky, never emits
    frames_seen: int = 0
    emitted: bool = False
    obs_id: str | None = None            # observation emitted from this track (plates: absorbed by a later tray)
    obs: FrameObservation | None = None  # last frame where this anchor was seen
    frame: np.ndarray | None = None
    det: Detection | None = None
    best_sharp: float = -1.0             # sharpest crop seen while unemitted: exit emission uses that frame
    best_obs: FrameObservation | None = None
    best_frame: np.ndarray | None = None
    best_det: Detection | None = None
    aliases: list[int] = field(default_factory=list)
    distinct_ids: set[int] = field(default_factory=set)  # IDs observed separately in the same frame
    identity_ids: set[int] = field(default_factory=set)  # shared with concurrently claimed aliases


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
        # Plates/bowls off a tray anchor observations too (one per dish); see the module docstring.
        self.emit_plates = bool(_get(ocfg, "emit_plates", True))
        self.plate_stable_seconds = float(_get(ocfg, "plate_stable_seconds", self.stable_seconds))
        self.min_plate_area = float(_get(ocfg, "min_plate_area", self.min_tray_area))
        self.keep = max(1, int(_get(ocfg, "keep", 200)))
        self.snapshot_pad = float(_get(ocfg, "snapshot_pad", 0.03))
        snap = Path(str(_get(ocfg, "snapshot_dir", "snapshots"))).expanduser()
        self.snapshot_dir = snap if snap.is_absolute() else PROJECT_DIR / snap
        vcfg = _get(cfg, "vlm") or {}
        self.auto_review = bool(_get(vcfg, "auto_review", False))
        self.review_min_confidence = float(_get(vcfg, "review_min_confidence", 0.85))
        if not math.isfinite(self.review_min_confidence) or not 0 <= self.review_min_confidence <= 1:
            raise ValueError("vlm.review_min_confidence must be between 0 and 1")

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
        self._done: dict[int, tuple[str, float, set[int], set[int]]] = {}  # kind, expired at, identity, conflicts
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

    def is_dish(self, d: Detection) -> bool:
        """A plate or bowl (a container that is not a tray)."""
        return self.is_container(d) and not self.is_tray(d)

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
        to_emit: list[tuple[_TrayTrack, FrameObservation, np.ndarray, Detection, str]] = []
        absorbed: list[str] = []
        with self._lock:
            self._latest = (obs, frame)
            tracked = [d for d in obs.detections if d.track_id is not None]
            tray_boxes = [d.bbox for d in tracked if self.is_tray(d)]  # any size: a sliver still covers
            anchors = [(d, "tray") for d in tracked
                       if self.is_tray(d) and quantity.box_area(d.bbox) >= self.min_tray_area]
            if self.emit_plates:
                anchors += [(d, self.display(d.cls)) for d in tracked
                            if self.is_dish(d) and quantity.box_area(d.bbox) >= self.min_plate_area]
            present = {int(d.track_id) for d, _ in anchors}  # type: ignore[arg-type]
            for d, kind in anchors:
                tid = int(d.track_id)  # type: ignore[arg-type]
                c = quantity.center(d.bbox)
                st = self._tracks.get(tid)
                if st is None:
                    done = self._done.pop(tid, None)
                    if done is not None and now - done[1] < DONE_MEMORY_S and (done[0] == "tray") == (kind == "tray"):
                        # ByteTrack re-activated an id that was already counted (its buffer outlives track_timeout)
                        st = _TrayTrack(track_id=tid, first_seen=now, last_seen=now, anchor=c, still_since=now,
                                        bbox=list(d.bbox), kind=kind, emitted=True,
                                        identity_ids=done[2], distinct_ids=done[3])
                        log.info("%s track %s came back after being counted: not emitted again", kind, tid)
                    else:
                        st = self._relink(d, kind, present, now) or _TrayTrack(
                            track_id=tid, first_seen=now, last_seen=now, anchor=c, still_since=now,
                            bbox=list(d.bbox), kind=kind)
                    self._tracks[tid] = st
                st.identity_ids.add(tid)
                if kind != "tray" and not st.covered and self._covered(d, tray_boxes, tracked):
                    st.covered = True
                    log.info("%s track %s sits in a tray or larger dish: covered, will not emit", kind, tid)
                if max(abs(c[0] - st.anchor[0]), abs(c[1] - st.anchor[1])) > self.max_motion:
                    st.anchor, st.still_since = c, now
                st.last_seen, st.bbox, st.frames_seen = now, list(d.bbox), st.frames_seen + 1
                st.obs, st.frame, st.det = obs, frame, d
                if not st.emitted and not st.covered:
                    sharp = _sharpness(frame, d.bbox)
                    if sharp >= st.best_sharp:  # ties go to the newer frame
                        st.best_sharp, st.best_obs, st.best_frame, st.best_det = sharp, obs, frame, d
                stable_s = self.stable_seconds if kind == "tray" else self.plate_stable_seconds
                if not st.emitted and not st.covered and now - st.still_since >= stable_s:
                    st.emitted = True
                    to_emit.append((st, obs, frame, d, "stable"))
            current = [self._tracks[tid] for tid in present]
            for i, a in enumerate(current):
                for b in current[i + 1:]:
                    if (a.identity_ids is not b.identity_ids and not self._same_anchor(a, b)
                            and not self._contains_dish(a, b) and not self._contains_dish(b, a)):
                        a.distinct_ids.update(b.identity_ids)
                        b.distinct_ids.update(a.identity_ids)
            expired = [tid for tid, st in self._tracks.items()
                       if tid not in present and now - st.last_seen >= self.track_timeout]
            for tid in expired:
                st = self._tracks[tid]
                if not st.emitted and not st.covered and st.frames_seen >= self.exit_min_frames and st.obs is not None:
                    st.emitted = True
                    # the anchor left (or was lost) moving: use the sharpest frame it gave us, not the last one
                    if st.best_obs is not None:
                        to_emit.append((st, st.best_obs, st.best_frame, st.best_det, "exit"))  # type: ignore[arg-type]
                    else:
                        to_emit.append((st, st.obs, st.frame, st.det, "exit"))  # type: ignore[arg-type]
            # A tracker can keep multiple IDs for one container alive at once.
            # Relinking only handles an absent ID, so reconcile both stable and
            # exit candidates before expired tracks disappear from this map.
            to_emit = self._reconcile_emissions(to_emit, absorbed)
            for tid in expired:
                st = self._tracks.pop(tid)
                if st.emitted:
                    for alias in (tid, *st.aliases):
                        self._done[alias] = (st.kind, now, st.identity_ids, st.distinct_ids)
            if self._done:
                self._done = {k: v for k, v in self._done.items() if now - v[1] < DONE_MEMORY_S}
        for st, f_obs, f_frame, det, why in to_emit:
            o = self._build(f_obs, f_frame, det, trigger="auto", anchor=st.kind)
            st.obs_id = o.id
            log.info("%s observation %s (%s): %s track %s, %d foods: %s", st.kind, o.id, why, st.kind, det.track_id,
                     len(o.foods), ", ".join(f.display for f in o.foods) or "-")
            self._add(o)
        for oid in absorbed:
            # Staff decisions stand. Automatic acceptance must still allow a later
            # tray to absorb its dish; check and update together under the lock.
            self.set_status(oid, "rejected", reviewed_by="system",
                            reason="Superseded by the tray containing this dish.", only_unreviewed=True)

    def _covered(self, d: Detection, tray_boxes: list[list[float]], tracked: list[Detection]) -> bool:
        """A dish whose center is inside any tray box, or inside a clearly larger dish (bowl on a plate)."""
        c = quantity.center(d.bbox)
        if any(quantity.contains_point(b, c) for b in tray_boxes):
            return True
        area = quantity.box_area(d.bbox)
        return any(o.track_id != d.track_id and self.is_dish(o) and quantity.box_area(o.bbox) > 1.5 * area
                   and quantity.contains_point(o.bbox, c) for o in tracked)

    @staticmethod
    def _coexisted(a: _TrayTrack, b: _TrayTrack) -> bool:
        # A later return at the same position must not inherit a previous
        # return's count. Require overlapping detection lifetimes, not a cooldown.
        return a.first_seen <= b.last_seen and b.first_seen <= a.last_seen

    @staticmethod
    def _known_distinct(a: _TrayTrack, b: _TrayTrack) -> bool:
        return bool(a.distinct_ids.intersection(b.identity_ids)
                    or b.distinct_ids.intersection(a.identity_ids))

    @classmethod
    def _same_anchor(cls, a: _TrayTrack, b: _TrayTrack) -> bool:
        return (not cls._known_distinct(a, b) and (a.kind == "tray") == (b.kind == "tray")
                and _iou(a.bbox, b.bbox) >= DUPLICATE_IOU)

    @classmethod
    def _contains_dish(cls, a: _TrayTrack, b: _TrayTrack) -> bool:
        # A plate can legitimately move onto a tray after being scanned alone.
        # Observed containment in one frame overrides earlier separation, while
        # containment inferred from an absent tray's stale box must respect it.
        return ((not cls._known_distinct(a, b) or (a.obs is not None and a.obs is b.obs))
                and a.kind == "tray" and b.kind != "tray"
                and quantity.contains_point(a.bbox, quantity.center(b.bbox)))

    def _merge_identity(self, a: _TrayTrack, b: _TrayTrack) -> None:
        """Aliases inherit all prior distinctions, including through retained IDs."""
        if a.identity_ids is b.identity_ids:
            return
        ids = a.identity_ids | b.identity_ids
        distinct = (a.distinct_ids | b.distinct_ids) - ids
        for st in self._tracks.values():
            if st.identity_ids.intersection(ids):
                st.identity_ids, st.distinct_ids = ids, distinct
        for tid, (kind, expired_at, group, conflicts) in self._done.items():
            if group.intersection(ids):
                self._done[tid] = (kind, expired_at, ids, distinct)

    def _reconcile_emissions(self, candidates: list, absorbed: list[str]) -> list:
        """Claim concurrent duplicate tracks when one return is counted. Lock held."""
        remaining = {id(candidate[0]) for candidate in candidates}
        claimed: set[int] = set()
        chosen = []
        # A tray includes its dishes. Within the same group, prefer a stable view.
        candidates.sort(key=lambda entry: (entry[0].kind != "tray", entry[4] != "stable",
                                           -quantity.box_area(entry[0].bbox), entry[0].first_seen))
        # Claim late aliases while the counted track still exists, rather than
        # waiting for the alias to become stable after its predecessor expires.
        counted_tracks = [st for st in self._tracks.values() if st.emitted and id(st) not in remaining]
        counted_tracks.sort(key=lambda st: (st.kind != "tray", st.first_seen))
        for st in counted_tracks:
            self._claim_tracks(st, remaining, claimed, absorbed)
        for candidate in candidates:
            st = candidate[0]
            remaining.discard(id(st))
            if id(st) in claimed:
                continue
            counted = next((other for other in self._tracks.values()
                            if other is not st and other.emitted and id(other) not in remaining
                            and self._coexisted(st, other)
                            and (self._same_anchor(st, other)
                                 or self._contains_dish(other, st))), None)
            if counted is not None:
                st.emitted = True
                log.info("%s track %s duplicates counted %s track %s: no new observation",
                         st.kind, st.track_id, counted.kind, counted.track_id)
                continue
            chosen.append(candidate)
            self._claim_tracks(st, remaining, claimed, absorbed)
        return chosen

    def _claim_tracks(self, st: _TrayTrack, remaining: set[int], claimed: set[int], absorbed: list[str]) -> None:
        """Record a claim on the alias itself so it survives the counted track's expiry."""
        for other in self._tracks.values():
            if other is st or not self._coexisted(st, other):
                continue
            same = self._same_anchor(st, other)
            dish = self._contains_dish(st, other)
            if not same and not dish:
                continue
            self._merge_identity(st, other)
            if dish and other.obs_id:
                absorbed.append(other.obs_id)
                other.obs_id = None
            if not other.emitted or id(other) in remaining:
                other.emitted = True
                claimed.add(id(other))
                log.info("%s track %s claimed by counted %s track %s: no later exit observation",
                         other.kind, other.track_id, st.kind, st.track_id)
            if dish:
                other.covered = True

    def _status_of(self, oid: str) -> str | None:
        with self._lock:
            o = self._by_id.get(oid)
            return o.status if o is not None else None

    def _relink(self, d: Detection, kind: str, present: set[int], now: float) -> _TrayTrack | None:
        """ByteTrack id switch: a new id where a recently-seen, now-absent anchor of the same kind
        (tray, or any dish) was. Caller holds the lock."""
        best, best_iou = None, self.relink_iou
        for tid, st in self._tracks.items():
            if tid in present or now - st.last_seen >= self.track_timeout or (st.kind == "tray") != (kind == "tray"):
                continue
            iou = _iou(st.bbox, d.bbox)
            if iou >= best_iou:
                best, best_iou = tid, iou
        if best is None:
            return None
        st = self._tracks.pop(best)
        log.info("%s track %s relinked to %s (IoU %.2f, emitted=%s)", st.kind, best, d.track_id, best_iou, st.emitted)
        st.aliases.append(st.track_id)
        st.track_id = int(d.track_id)  # type: ignore[arg-type]
        return st

    # -- manual capture ----------------------------------------------------

    def capture_now(self, obs: FrameObservation | None = None, frame: np.ndarray | None = None,
                    trigger: str = "manual") -> TrayObservation | None:
        """One observation for the largest tray in the frame; with no tray, the single plate/bowl in view;
        otherwise the whole frame. Every tray/dish track inside the captured region counts as emitted, so a
        manual capture is never followed by an automatic one of the same dish.
        Defaults to the latest frame seen by update(); None if there is none yet."""
        with self._lock:
            if obs is None or frame is None:
                if self._latest is None:
                    return None
                obs, frame = self._latest
            trays = [d for d in obs.detections if self.is_tray(d)]
            anchor_det = max(trays, key=lambda d: quantity.box_area(d.bbox)) if trays else None
            kind = "tray" if anchor_det is not None else "frame"
            if anchor_det is None and self.emit_plates:
                dishes = [d for d in obs.detections if self.is_dish(d)]
                if len(dishes) == 1:
                    anchor_det, kind = dishes[0], self.display(dishes[0].cls)
            region = list(anchor_det.bbox) if anchor_det is not None else [0.0, 0.0, 1.0, 1.0]
            for d in obs.detections:
                if d.track_id is None or not self.is_container(d):
                    continue
                if d is anchor_det or quantity.contains_point(region, quantity.center(d.bbox)):
                    st = self._tracks.get(int(d.track_id))
                    if st is not None:
                        st.emitted = True
        o = self._build(obs, frame, anchor_det, trigger=trigger, anchor=kind)  # type: ignore[arg-type]
        log.info("%s observation %s (%s): track %s, %d foods", kind, o.id, trigger,
                 anchor_det.track_id if anchor_det else None, len(o.foods))
        self._add(o)
        return o.model_copy(deep=True)

    # -- building ----------------------------------------------------------

    def _build(self, obs: FrameObservation, frame: np.ndarray, tray: Detection | None, trigger: str,
               anchor: str = "tray") -> TrayObservation:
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
            anchor=anchor if tray is not None else "frame",  # type: ignore[arg-type]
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

    def set_status(self, oid: str, status: ObservationStatus | str, *, reviewed_by: str = "manual",
                   reason: str | None = None, only_unreviewed: bool = False) -> TrayObservation | None:
        if status not in STATUSES:
            raise ValueError(f"status must be one of {sorted(STATUSES)}")
        if reviewed_by not in {"manual", "vlm", "system"}:
            raise ValueError("reviewed_by must be manual, vlm, or system")
        with self._lock:
            o = self._by_id.get(oid)
            if o is None:
                return None
            if only_unreviewed and (o.reviewed_by == "manual" or o.status == "rejected"
                                    or (o.status == "accepted" and o.reviewed_by != "vlm")):
                return o.model_copy(deep=True)
            o.status = status  # type: ignore[assignment]
            o.reviewed_by = reviewed_by  # type: ignore[assignment]
            o.review_reason = reason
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
        """Store foods and a confident automatic review in one revision; staff decisions stand."""
        with self._lock:
            o = self._by_id.get(oid)
            if o is None:
                log.warning("apply_vlm: unknown observation %s", oid)
                return None
            o.vlm = est
            if not est.error:
                yolo = self._yolo_foods.setdefault(oid, [f.model_copy(deep=True) for f in o.foods])
                o.foods = self._vlm_foods(o, yolo, est)
                review = est.review
                if (self.auto_review and o.status == "pending" and o.reviewed_by is None
                        and review is not None and review.reason.strip()
                        and review.decision in {"accepted", "rejected"}
                        and review.confidence >= self.review_min_confidence):
                    o.status = review.decision
                    o.reviewed_by = "vlm"
                    o.review_reason = review.reason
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
                    area_frac=tray_area, container_cls=o.anchor if o.anchor != "frame" else None,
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
