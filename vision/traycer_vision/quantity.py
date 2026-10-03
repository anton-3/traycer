"""Leftover-quantity estimate for one food detection (box-area heuristic).

    frac, level, grams, ratio = estimate(food, container, cfg)

ratio        = food box area / container box area (None without a container)
leftover_frac = min(1, ratio / quantity.full_ratio)
leftover_level from quantity.levels thresholds: < none -> "none", < some -> "some",
               < most -> "most", else "full"
est_mass_g   = leftover_frac * quantity.full_portion_grams[display or "default"]

Pure functions, no heavy deps: safe to import anywhere.
"""
from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Any

from traycer_vision.schema import CONTAINER_CLASSES, Detection, FoodItem, LeftoverLevel

# Containers in preference order: a food on a plate inside a tray belongs to the plate.
_CONTAINER_RANK = {"plate": 0, "bowl": 0, "tray": 1}
DEFAULT_FULL_RATIO = 0.45
DEFAULT_LEVELS = {"none": 0.08, "some": 0.40, "most": 0.75}
DEFAULT_GRAMS = 120.0


def _get(node: Any, key: str, default: Any = None) -> Any:
    if node is None:
        return default
    if isinstance(node, Mapping):
        return node.get(key, default)
    return getattr(node, key, default)


def display_names(cfg: Any) -> dict[str, str]:
    raw = _get(_get(cfg, "detector"), "display_names") or {}
    return {str(k): str(v) for k, v in dict(raw).items()}


def display_of(cls: str, cfg: Any = None, names: Mapping[str, str] | None = None) -> str:
    """Raw detector prompt -> short display label (identity if unmapped)."""
    names = display_names(cfg) if names is None else names
    return names.get(cls, cls)


def box_area(b: list[float]) -> float:
    return max(0.0, b[2] - b[0]) * max(0.0, b[3] - b[1])


def center(b: list[float]) -> tuple[float, float]:
    return (b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0


def contains_point(b: list[float], p: tuple[float, float]) -> bool:
    return b[0] <= p[0] <= b[2] and b[1] <= p[1] <= b[3]


def assign_container(food: Detection, containers: Iterable[Detection], cfg: Any = None) -> Detection | None:
    """Smallest container whose box contains the food's center; plates/bowls win over trays."""
    names = display_names(cfg)
    c = center(food.bbox)
    best: tuple[int, float] | None = None
    best_det: Detection | None = None
    for cont in containers:
        disp = display_of(cont.cls, names=names)
        if disp not in CONTAINER_CLASSES or cont is food or not contains_point(cont.bbox, c):
            continue
        key = (_CONTAINER_RANK.get(disp, 2), box_area(cont.bbox))
        if best is None or key < best:
            best, best_det = key, cont
    return best_det


def level_for(frac: float | None, cfg: Any = None) -> LeftoverLevel | None:
    if frac is None:
        return None
    levels = {**DEFAULT_LEVELS, **dict(_get(_get(cfg, "quantity"), "levels") or {})}
    if frac < float(levels["none"]):
        return "none"
    if frac < float(levels["some"]):
        return "some"
    if frac < float(levels["most"]):
        return "most"
    return "full"


def full_portion_grams(display: str | None, cfg: Any = None) -> float:
    table = dict(_get(_get(cfg, "quantity"), "full_portion_grams") or {})
    if display is not None and display in table:
        return float(table[display])
    if display is not None and display.lower() in table:
        return float(table[display.lower()])
    return float(table.get("default", DEFAULT_GRAMS))


def mass_for(frac: float | None, display: str | None, cfg: Any = None) -> float | None:
    if frac is None:
        return None
    return round(frac * full_portion_grams(display, cfg), 1)


def estimate(food: Detection, container: Detection | None, cfg: Any = None
             ) -> tuple[float | None, LeftoverLevel | None, float | None, float | None]:
    """-> (leftover_frac, leftover_level, est_mass_g, container_area_ratio). All None without a container."""
    if container is None:
        return None, None, None, None
    c_area = box_area(container.bbox)
    if c_area <= 0:
        return None, None, None, None
    ratio = box_area(food.bbox) / c_area
    full_ratio = float(_get(_get(cfg, "quantity"), "full_ratio", DEFAULT_FULL_RATIO) or DEFAULT_FULL_RATIO)
    frac = round(min(1.0, ratio / full_ratio), 3)  # level/mass use the reported (rounded) value
    display = display_of(food.cls, cfg)
    return frac, level_for(frac, cfg), mass_for(frac, display, cfg), round(ratio, 4)


def food_item(food: Detection, containers: Iterable[Detection], cfg: Any = None) -> FoodItem:
    """Detection -> FoodItem with container assignment and the box-area leftover estimate."""
    container = assign_container(food, containers, cfg)
    frac, level, grams, ratio = estimate(food, container, cfg)
    return FoodItem(
        cls=food.cls,
        display=display_of(food.cls, cfg),
        conf=food.conf,
        track_id=food.track_id,
        bbox=list(food.bbox),
        area_frac=food.area_frac,
        container_cls=display_of(container.cls, cfg) if container is not None else None,
        container_area_ratio=ratio,
        leftover_frac=frac,
        leftover_level=level,
        est_mass_g=grams,
        method="box-area",
    )
