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

SourceKind = Literal["live", "recorded", "synthetic"]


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


# ---------------------------------------------------------------------------
# Tray-level observations (one per tray, the hand-off to SpacetimeDB)
# ---------------------------------------------------------------------------

LeftoverLevel = Literal["none", "some", "most", "full"]
ObservationStatus = Literal["pending", "accepted", "rejected"]
Trigger = Literal["auto", "manual"]
# What the observation is anchored on: a tray, a plate or bowl that is not on a tray, or the whole frame
# (manual capture with no container in view).
Anchor = Literal["tray", "plate", "bowl", "frame"]


class FoodItem(BaseModel):
    """One food detected on a tray, with a leftover estimate."""
    cls: str = Field(..., description="Raw detector prompt, e.g. 'french fries'")
    display: str = Field(..., description="Short label shown in UI, e.g. 'fries'")
    conf: float = Field(..., ge=0.0, le=1.0)
    track_id: int | None = None
    bbox: list[float] = Field(..., min_length=4, max_length=4, description="Normalized frame coords")
    area_frac: float = Field(..., ge=0.0, le=1.0, description="Food box area / frame area")
    container_cls: str | None = Field(None, description="plate/bowl/tray the food sits in")
    container_area_ratio: float | None = Field(None, description="Food box area / container box area")
    leftover_frac: float | None = Field(None, ge=0.0, le=1.0, description="Estimated fraction of a full portion left")
    leftover_level: LeftoverLevel | None = None
    est_mass_g: float | None = Field(None, description="leftover_frac * configured full-portion grams; an estimate")
    method: str = Field("box-area", description="How leftover_frac was produced: box-area | vlm")


class VlmFoodEstimate(BaseModel):
    name: str
    leftover_fraction: float = Field(..., ge=0.0, le=1.0)
    est_mass_g: float | None = None
    confidence: float = Field(..., ge=0.0, le=1.0)
    notes: str | None = None


class VlmCaptureReview(BaseModel):
    decision: ObservationStatus
    confidence: float = Field(..., ge=0.0, le=1.0, allow_inf_nan=False, strict=True)
    reason: str = Field(..., min_length=1, max_length=500)


class VlmEstimate(BaseModel):
    provider: str
    model: str
    latency_ms: float
    items: list[VlmFoodEstimate] = Field(default_factory=list)
    summary: str | None = None
    error: str | None = None
    review: VlmCaptureReview | None = None


class TrayObservation(BaseModel):
    """Emitted once per anchor track (a tray, or a plate/bowl off any tray) once it is stable, or on manual capture."""
    id: str
    tray_track_id: int | None = Field(None, description="Tracker id of the anchor container (tray, plate or bowl)")
    ts: str = Field(default_factory=lambda: datetime.now(timezone.utc).isoformat(timespec="milliseconds"))
    camera_id: str = "phone-1"
    source: SourceKind = "live"
    frame_id: int
    bbox: list[float] = Field(..., min_length=4, max_length=4, description="Anchor box, normalized; whole frame if none")
    foods: list[FoodItem] = Field(default_factory=list)
    snapshot_path: str | None = Field(None, description="Local path of the JPEG crop; served at /observations/{id}/snapshot.jpg")
    provenance: dict[str, object] | None = Field(None, description="Internal generation batch and assumptions")
    trigger: Trigger = "auto"
    anchor: Anchor = Field("tray", description="tray | plate | bowl (a dish off any tray) | frame (manual, no container)")
    status: ObservationStatus = "pending"
    reviewed_by: Literal["manual", "vlm", "system"] | None = None
    review_reason: str | None = None
    vlm: VlmEstimate | None = Field(None, description="Filled asynchronously when the VLM is enabled")
