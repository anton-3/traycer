"""YOLO-World open-vocabulary detector + ByteTrack, with Traycer post-filters.

Interface used by the pipeline:

    det = Detector(cfg)                  # cfg: loaded config (dict, namespace or pydantic)
    dets = det.track(frame_bgr)          # stateful, one call per frame, in order
    dets = det.predict(frame_bgr)        # stateless, for stills
    det.stride, det.name                 # pipeline reads these

`Detection.cls` is always the raw prompt string from `detector.classes`
(e.g. "french fries"); the short label shown on screen comes from
`detector.display_names` and is applied only in annotate.py.
"""
from __future__ import annotations

import logging
import os
import time
from typing import Any, Iterable

import numpy as np

from traycer_vision.schema import CONTAINER_CLASSES, Detection

log = logging.getLogger(__name__)
# Must be set before torch is first imported; harmless on cpu.
os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")

# Non-container classes that may legitimately sit outside a tray/plate/bowl.
ALWAYS_KEEP = frozenset({"fork", "cup"})
DEDUP_IOU = 0.7


def _ensure_lap() -> None:
    """ByteTrack imports `lap`, which is not in our deps. If it is missing, install a tiny
    sys.modules shim implementing lap.lapjv(extend_cost=True, cost_limit=...) on top of
    ultralytics' own linear_sum_assignment, so ultralytics never tries to pip-install it."""
    try:
        import lap  # noqa: F401

        if getattr(lap, "__version__", None):
            return
    except ImportError:
        pass
    import sys
    import types

    from ultralytics.utils.ops import linear_sum_assignment

    def lapjv(cost, extend_cost=True, cost_limit=np.inf, return_cost=True):
        cost = np.asarray(cost, dtype=np.float64)
        n, m = cost.shape
        x = -np.ones(n, dtype=np.int64)
        y = -np.ones(m, dtype=np.int64)
        if n == 0 or m == 0:
            return 0.0, x, y
        if np.isfinite(cost_limit):
            # Standard lapjv cost_limit extension: every row/col may go unmatched at cost_limit/2.
            big = 1e9
            half = cost_limit / 2.0
            ext = np.full((n + m, n + m), big)
            ext[:n, :m] = np.minimum(cost, big)
            ext[:n, m:] = np.where(np.eye(n, dtype=bool), half, big)
            ext[n:, :m] = np.where(np.eye(m, dtype=bool), half, big)
            ext[n:, m:] = 0.0
            r, c = linear_sum_assignment(ext)
            for i, j in zip(r, c):
                if i < n and j < m:
                    x[i], y[j] = j, i
        else:
            r, c = linear_sum_assignment(cost)
            x[r], y[c] = c, r
        total = float(sum(cost[i, x[i]] for i in range(n) if x[i] >= 0))
        return total, x, y

    shim = types.ModuleType("lap")
    shim.__version__ = "0.0-traycer-shim"
    shim.lapjv = lapjv
    sys.modules["lap"] = shim
    log.info("lap not installed; using numpy lapjv shim for ByteTrack")


def cfg_get(obj: Any, key: str, default: Any = None) -> Any:
    """Read `key` from a dict, attribute object, or pydantic model."""
    if obj is None:
        return default
    if isinstance(obj, dict):
        return obj.get(key, default)
    try:
        return obj[key]  # Mapping-like / pydantic with __getitem__
    except (KeyError, TypeError, IndexError, AttributeError):
        pass
    return getattr(obj, key, default)


def _as_dict(obj: Any) -> dict:
    if obj is None:
        return {}
    if isinstance(obj, dict):
        return dict(obj)
    if hasattr(obj, "model_dump"):
        return obj.model_dump()
    if hasattr(obj, "items"):
        return dict(obj.items())
    if hasattr(obj, "__dict__"):
        return dict(vars(obj))
    return {}


def _iou(a: list[float], b: list[float]) -> float:
    ix1, iy1 = max(a[0], b[0]), max(a[1], b[1])
    ix2, iy2 = min(a[2], b[2]), min(a[3], b[3])
    iw, ih = max(0.0, ix2 - ix1), max(0.0, iy2 - iy1)
    inter = iw * ih
    if inter <= 0:
        return 0.0
    ua = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / ua if ua > 0 else 0.0


class Detector:
    name = "yolo-world"

    def __init__(self, cfg: Any):
        dcfg = cfg_get(cfg, "detector", cfg)
        self.model_path: str = str(cfg_get(dcfg, "model", "yolov8s-worldv2.pt"))
        self.device: str = str(cfg_get(dcfg, "device", "mps"))
        self.imgsz: int = int(cfg_get(dcfg, "imgsz", 640))
        self.tracker: str = self._resolve_tracker(str(cfg_get(dcfg, "tracker", "bytetrack.yaml")))
        self.classes: list[str] = [str(c) for c in (cfg_get(dcfg, "classes", None) or [])]
        if not self.classes:
            raise ValueError("detector.classes is empty")
        self.conf: float = float(cfg_get(dcfg, "conf", 0.25))
        self.iou: float = float(cfg_get(dcfg, "iou", 0.5))
        self.conf_per_class: dict[str, float] = {
            str(k): float(v) for k, v in _as_dict(cfg_get(dcfg, "conf_per_class", None)).items()
        }
        self.containment: bool = bool(cfg_get(dcfg, "containment", True))
        self.min_track_age: int = int(cfg_get(dcfg, "min_track_age", 1))
        self.stride: int = max(1, int(cfg_get(dcfg, "stride", 1)))
        # Containers: schema defaults plus any configured class mapped to one via display_names
        # (e.g. prompt "food tray" -> display "tray").
        self.display_names: dict[str, str] = {
            str(k): str(v) for k, v in _as_dict(cfg_get(dcfg, "display_names", None)).items()
        }
        self.container_classes = frozenset(
            c for c in self.classes if c in CONTAINER_CLASSES or self.display_names.get(c) in CONTAINER_CLASSES
        )
        # Config may extend the built-in set (e.g. drinks that sit beside the tray).
        keep_names = ALWAYS_KEEP | frozenset(cfg_get(dcfg, "always_keep", []) or [])
        self.always_keep = frozenset(
            c for c in self.classes if c in keep_names or self.display_names.get(c) in keep_names
        )
        # The model's own NMS floor must be <= every per-class threshold.
        self._floor = min([self.conf, *self.conf_per_class.values()])

        self._track_age: dict[int, int] = {}
        self.last_infer_ms: float = 0.0

        if self.device == "mps":
            os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")
        self.model = self._load()
        try:
            self._warmup()
        except Exception as e:  # noqa: BLE001
            if self.device == "cpu":
                raise
            log.warning("Detector warmup on %s failed (%s); falling back to cpu", self.device, e)
            self.device = "cpu"
            self.model = self._load()
            self._warmup()

    # ------------------------------------------------------------------ setup
    @staticmethod
    def _resolve_tracker(name: str) -> str:
        """Accept an absolute path, a path relative to cwd / project root / this package,
        or a stock ultralytics tracker name like 'bytetrack.yaml'."""
        from pathlib import Path

        p = Path(name)
        if p.is_absolute() or p.exists():
            return str(p.resolve())
        here = Path(__file__).resolve().parent
        for base in (here.parent, here):
            if (base / name).exists():
                return str(base / name)
        return name

    def _load(self):
        from ultralytics import YOLO

        _ensure_lap()
        if self.device == "mps":
            import torch

            if not torch.backends.mps.is_available():
                log.warning("MPS not available; using cpu")
                self.device = "cpu"
        model = YOLO(self.model_path)
        model.set_classes(self.classes)
        return model

    def _warmup(self) -> None:
        dummy = np.zeros((self.imgsz, self.imgsz, 3), dtype=np.uint8)
        t0 = time.perf_counter()
        for _ in range(2):
            self.model.predict(dummy, conf=self._floor, iou=self.iou, imgsz=self.imgsz, device=self.device, verbose=False)
        log.info("Detector warm on %s in %.0f ms", self.device, (time.perf_counter() - t0) * 1e3)

    def reset(self) -> None:
        """Forget tracker state (e.g. when the source changes)."""
        self._track_age.clear()
        pred = getattr(self.model, "predictor", None)
        if pred is not None and hasattr(pred, "trackers"):
            for t in pred.trackers:
                t.reset()

    # -------------------------------------------------------------- inference
    def track(self, frame_bgr: np.ndarray) -> list[Detection]:
        t0 = time.perf_counter()
        res = self.model.track(
            frame_bgr,
            persist=True,
            tracker=self.tracker,
            conf=self._floor,
            iou=self.iou,
            imgsz=self.imgsz,
            device=self.device,
            verbose=False,
        )[0]
        self.last_infer_ms = (time.perf_counter() - t0) * 1e3
        dets = self._postfilter(self._convert(res), tracked=True)
        return dets

    def predict(self, frame_bgr: np.ndarray) -> list[Detection]:
        t0 = time.perf_counter()
        res = self.model.predict(
            frame_bgr,
            conf=self._floor,
            iou=self.iou,
            imgsz=self.imgsz,
            device=self.device,
            verbose=False,
        )[0]
        self.last_infer_ms = (time.perf_counter() - t0) * 1e3
        return self._postfilter(self._convert(res), tracked=False)

    # ------------------------------------------------------------ conversion
    def _convert(self, res) -> list[Detection]:
        boxes = res.boxes
        if boxes is None or len(boxes) == 0:
            return []
        h, w = res.orig_shape[:2]
        xyxy = boxes.xyxy.cpu().numpy()
        confs = boxes.conf.cpu().numpy()
        cls_ids = boxes.cls.cpu().numpy().astype(int)
        ids = boxes.id.cpu().numpy().astype(int) if boxes.id is not None else None
        names = res.names
        out: list[Detection] = []
        for i in range(len(xyxy)):
            x1, y1, x2, y2 = xyxy[i]
            nx1 = float(np.clip(x1 / w, 0.0, 1.0))
            ny1 = float(np.clip(y1 / h, 0.0, 1.0))
            nx2 = float(np.clip(x2 / w, 0.0, 1.0))
            ny2 = float(np.clip(y2 / h, 0.0, 1.0))
            cid = int(cls_ids[i])
            cls = names.get(cid, str(cid)) if isinstance(names, dict) else names[cid]
            out.append(
                Detection(
                    track_id=int(ids[i]) if ids is not None else None,
                    cls=str(cls),
                    conf=float(np.clip(confs[i], 0.0, 1.0)),
                    bbox=[nx1, ny1, nx2, ny2],
                    area_frac=float(np.clip((nx2 - nx1) * (ny2 - ny1), 0.0, 1.0)),
                )
            )
        return out

    # --------------------------------------------------------------- filters
    def _postfilter(self, dets: list[Detection], tracked: bool) -> list[Detection]:
        dets = self._filter_conf(dets)
        dets = self._filter_containment(dets)
        if tracked:
            dets = self._filter_track_age(dets)
        return self._dedup(dets)

    def _filter_conf(self, dets: Iterable[Detection]) -> list[Detection]:
        return [d for d in dets if d.conf >= self.conf_per_class.get(d.cls, self.conf)]

    def _filter_containment(self, dets: list[Detection]) -> list[Detection]:
        if not self.containment:
            return dets
        containers = [d.bbox for d in dets if d.cls in self.container_classes]
        kept = []
        for d in dets:
            if d.cls in self.container_classes or d.cls in self.always_keep:
                kept.append(d)
                continue
            cx = (d.bbox[0] + d.bbox[2]) / 2
            cy = (d.bbox[1] + d.bbox[3]) / 2
            if any(b[0] <= cx <= b[2] and b[1] <= cy <= b[3] for b in containers):
                kept.append(d)
        return kept

    def _filter_track_age(self, dets: list[Detection]) -> list[Detection]:
        seen = {d.track_id for d in dets if d.track_id is not None}
        self._track_age = {tid: self._track_age.get(tid, 0) + 1 for tid in seen}
        out = []
        for d in dets:
            if d.track_id is None:
                if self.min_track_age <= 1:
                    out.append(d)
            elif self._track_age[d.track_id] >= self.min_track_age:
                out.append(d)
        return out

    def _dedup(self, dets: list[Detection]) -> list[Detection]:
        """Same (display) class + IoU > 0.7 -> keep the higher conf.
        'black tray'/'tray' dedup together, and so do 'plate'/'bowl' (same dish, two labels)."""
        def canon(cls: str, default: str) -> str:
            c = self.display_names.get(cls, default)
            return "plate" if c == "bowl" else c  # YOLO-World often boxes one dish as both plate and bowl
        ordered = sorted(dets, key=lambda d: d.conf, reverse=True)
        kept: list[Detection] = []
        for d in ordered:
            c = canon(d.cls, d.cls)
            if any(canon(k.cls, k.cls) == c and _iou(k.bbox, d.bbox) > DEDUP_IOU for k in kept):
                continue
            kept.append(d)
        return kept
