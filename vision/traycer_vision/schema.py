"""Shared data contracts for the Traycer vision service.

Everything downstream (tray dedup, quantity estimation, SpacetimeDB writes,
the dashboard) consumes FrameObservation JSON and never touches pixels.
Bounding boxes are normalized [x1, y1, x2, y2] in 0..1 so resolution changes
never break consumers.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, Field

SourceKind = Literal["live", "recorded"]


class Detection(BaseModel):
    track_id: int | None = Field(None, description="Stable ID from the tracker; None if untracked")
    cls: str = Field(..., description="Class name as prompted, e.g. 'fries'")
    conf: float = Field(..., ge=0.0, le=1.0)
    bbox: list[float] = Field(..., min_length=4, max_length=4, description="Normalized [x1,y1,x2,y2]")
    area_frac: float = Field(..., ge=0.0, le=1.0, description="Box area / frame area")

    @property
    def is_container(self) -> bool:
        return self.cls in CONTAINER_CLASSES


class FrameObservation(BaseModel):
    frame_id: int
    ts: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat(timespec="milliseconds"))
    camera_id: str = "phone-1"
    source: SourceKind = "live"
    w: int
    h: int
    fps: float | None = Field(None, description="Measured end-to-end pipeline FPS")
    detections: list[Detection] = Field(default_factory=list)


# Classes that can contain food. A food box must sit inside one of these
# (see config.yaml `containment`) or it is dropped as a false positive.
CONTAINER_CLASSES: frozenset[str] = frozenset({"tray", "plate", "bowl"})
