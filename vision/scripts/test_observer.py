"""Offline tests for TrayObserver anchoring: trays, plates/bowls off a tray, and no double counting.

No camera, no model: synthetic FrameObservations are fed to TrayObserver._update with an explicit clock.

    uv run python scripts/test_observer.py      # plain runner
    uv run pytest scripts/test_observer.py      # also works if pytest is installed
"""
from __future__ import annotations

import sys
import tempfile
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from traycer_vision.observations import TrayObserver  # noqa: E402
from traycer_vision.quantity import box_area  # noqa: E402
from traycer_vision.schema import Detection, FrameObservation  # noqa: E402

IMG = np.zeros((100, 100, 3), np.uint8)
DT = 0.1  # 10 fps

TRAY = [0.10, 0.10, 0.90, 0.90]
PLATE_ON_TRAY = [0.20, 0.20, 0.60, 0.60]
PLATE_ALONE = [0.25, 0.25, 0.75, 0.75]
RICE_IN_PLATE = [0.30, 0.30, 0.50, 0.50]
PLATE_B = [0.05, 0.05, 0.30, 0.30]
BOWL_IN_PLATE = [0.30, 0.30, 0.45, 0.45]
TRAY_SLIVER = [0.00, 0.495, 1.00, 0.505]  # a strip through the plate's center; area 0.01 < min_tray_area


def cfg(**obs_overrides) -> dict:
    o = {
        "stable_seconds": 2.0, "plate_stable_seconds": 3.0, "max_motion": 0.01, "emit_on_exit_min_frames": 10,
        "track_timeout_seconds": 3.0, "relink_iou": 0.5, "min_tray_area": 0.02, "min_plate_area": 0.02,
        "keep": 100, "snapshot_dir": tempfile.mkdtemp(prefix="traycer-obs-test-"), "emit_plates": True,
    }
    o.update(obs_overrides)
    return {
        "detector": {"display_names": {"black tray": "tray"}, "always_keep": ["water bottle"]},
        "observations": o,
        "quantity": {"full_ratio": 0.45, "full_portion_grams": {"rice": 180, "default": 120}},
    }


def det(cls: str, bbox: list[float], tid: int | None) -> Detection:
    return Detection(track_id=tid, cls=cls, conf=0.9, bbox=list(bbox), area_frac=box_area(bbox))


def feed(obs: TrayObserver, dets: list[Detection], seconds: float, t0: float, fid0: int = 0) -> float:
    """Feed the same detections for `seconds` at 10 fps starting at t0; returns the next timestamp."""
    n = int(round(seconds / DT))
    for i in range(n):
        t = t0 + i * DT
        obs._update(FrameObservation(frame_id=fid0 + i, w=100, h=100, detections=list(dets)), IMG, t)
    return t0 + n * DT


def anchors(obs: TrayObserver) -> list[str]:
    return [o.anchor for o in obs.list()]


# -- plates alone ----------------------------------------------------------------------------------------

def test_plate_alone_emits_once_with_its_foods() -> None:
    obs = TrayObserver(cfg())
    plate = det("plate", PLATE_ALONE, 2)
    rice = det("rice", RICE_IN_PLATE, 3)
    t = feed(obs, [plate, rice], 2.5, 0.0)
    assert len(obs) == 0, "a plate waits plate_stable_seconds, longer than a tray"
    t = feed(obs, [plate, rice], 1.0, t)
    assert anchors(obs) == ["plate"]
    o = obs.list()[0]
    assert [f.display for f in o.foods] == ["rice"] and o.bbox == PLATE_ALONE and o.tray_track_id == 2
    feed(obs, [plate, rice], 5.0, t)
    assert len(obs) == 1, "once per track"


def test_bowl_alone_is_a_bowl_anchor() -> None:
    obs = TrayObserver(cfg())
    feed(obs, [det("bowl", PLATE_ALONE, 2)], 3.5, 0.0)
    assert anchors(obs) == ["bowl"]


def test_emit_plates_off_keeps_tray_only_behaviour() -> None:
    obs = TrayObserver(cfg(emit_plates=False))
    feed(obs, [det("plate", PLATE_ALONE, 2), det("rice", RICE_IN_PLATE, 3)], 6.0, 0.0)
    assert len(obs) == 0
    feed(obs, [det("black tray", TRAY, 1)], 2.5, 10.0)
    assert anchors(obs) == ["tray"]


def test_plate_exit_emits_when_seen_long_enough() -> None:
    obs = TrayObserver(cfg())
    plate = det("plate", PLATE_ALONE, 2)
    t = feed(obs, [plate], 1.5, 0.0)          # 15 frames, never stable for 3 s
    feed(obs, [], 3.5, t)                       # gone for longer than track_timeout
    assert anchors(obs) == ["plate"] and obs.list()[0].trigger == "auto"


def test_small_plate_never_anchors() -> None:
    obs = TrayObserver(cfg())
    feed(obs, [det("plate", [0.40, 0.40, 0.50, 0.50], 2)], 6.0, 0.0)  # area 0.01 < min_plate_area
    assert len(obs) == 0


# -- plates on trays: the tray is the observation --------------------------------------------------------

def test_plate_on_tray_only_tray_emits() -> None:
    obs = TrayObserver(cfg())
    dets = [det("black tray", TRAY, 1), det("plate", PLATE_ON_TRAY, 2), det("rice", RICE_IN_PLATE, 3)]
    t = feed(obs, dets, 2.5, 0.0)
    assert anchors(obs) == ["tray"]
    assert [f.display for f in obs.list()[0].foods] == ["rice"]
    feed(obs, dets, 6.0, t)
    assert len(obs) == 1, "the covered plate must never emit"


def test_tray_flicker_keeps_plate_covered() -> None:
    obs = TrayObserver(cfg())
    tray, plate = det("black tray", TRAY, 1), det("plate", PLATE_ON_TRAY, 2)
    t = feed(obs, [tray, plate], 1.0, 0.0)      # 10 frames together: plate becomes covered
    feed(obs, [plate], 6.0, t)                   # tray detection drops out; plate alone, still, for 6 s
    assert anchors(obs) == ["tray"], "the tray emits on exit; the plate stays covered and silent"


def test_tray_sliver_still_covers_plate() -> None:
    obs = TrayObserver(cfg())
    feed(obs, [det("tray", TRAY_SLIVER, 1), det("plate", PLATE_ALONE, 2)], 6.0, 0.0)
    assert len(obs) == 0, "a tray too small to anchor still claims the dishes on it"


def test_bowl_inside_plate_is_covered() -> None:
    obs = TrayObserver(cfg())
    feed(obs, [det("plate", PLATE_ALONE, 2), det("bowl", BOWL_IN_PLATE, 4)], 3.5, 0.0)
    assert anchors(obs) == ["plate"]


def test_two_plates_side_by_side_emit_separately() -> None:
    obs = TrayObserver(cfg())
    feed(obs, [det("plate", PLATE_ALONE, 2), det("plate", PLATE_B, 5)], 3.5, 0.0)
    assert sorted(anchors(obs)) == ["plate", "plate"]


# -- late tray: absorb the plate counted on its own -------------------------------------------------------

def test_tray_arriving_later_absorbs_the_plate_observation() -> None:
    obs = TrayObserver(cfg())
    changes: list[tuple[str, int, str]] = []
    obs.on_change.append(lambda o, rev: changes.append((o.id, rev, o.status)))
    plate, rice = det("plate", PLATE_ON_TRAY, 2), det("rice", RICE_IN_PLATE, 3)
    t = feed(obs, [plate, rice], 3.5, 0.0)
    assert anchors(obs) == ["plate"]
    plate_obs = obs.list()[0]
    t = feed(obs, [det("black tray", TRAY, 1), plate, rice], 2.5, t)
    by_anchor = {o.anchor: o for o in obs.list()}
    assert set(by_anchor) == {"tray", "plate"}
    assert by_anchor["plate"].id == plate_obs.id and by_anchor["plate"].status == "rejected"
    assert by_anchor["tray"].status == "pending" and [f.display for f in by_anchor["tray"].foods] == ["rice"]
    assert obs.counts()["pending"] == 1 and obs.counts()["rejected"] == 1
    assert (plate_obs.id, 2, "rejected") in changes, "the mirror must see the supersede as a status change"


def test_absorb_respects_a_staff_decision() -> None:
    obs = TrayObserver(cfg())
    plate = det("plate", PLATE_ON_TRAY, 2)
    t = feed(obs, [plate], 3.5, 0.0)
    oid = obs.list()[0].id
    obs.set_status(oid, "accepted")
    feed(obs, [det("black tray", TRAY, 1), plate], 2.5, t)
    assert obs.get(oid).status == "accepted"
    assert sorted(anchors(obs)) == ["plate", "tray"]


# -- tracker id switches ----------------------------------------------------------------------------------

def test_relink_keeps_plate_state_across_id_switch() -> None:
    obs = TrayObserver(cfg())
    t = feed(obs, [det("plate", PLATE_ALONE, 2)], 1.0, 0.0)
    t = feed(obs, [], 0.5, t)                                   # lost briefly
    t = feed(obs, [det("plate", PLATE_ALONE, 7)], 2.0, t)       # back as a new id, same place
    assert anchors(obs) == ["plate"], "the still period carries over the relink"
    feed(obs, [det("plate", PLATE_ALONE, 7)], 5.0, t)
    assert len(obs) == 1


def test_relink_never_crosses_kinds() -> None:
    obs = TrayObserver(cfg())
    t = feed(obs, [det("black tray", TRAY, 1)], 2.5, 0.0)      # tray emitted
    assert anchors(obs) == ["tray"]
    t = feed(obs, [], 0.5, t)
    feed(obs, [det("plate", TRAY, 9)], 3.5, t)                  # a plate where the tray was: a new dish
    assert sorted(anchors(obs)) == ["plate", "tray"]


def test_reactivated_track_id_is_not_counted_again() -> None:
    obs = TrayObserver(cfg())
    tray = det("black tray", TRAY, 1)
    t = feed(obs, [tray], 2.5, 0.0)            # counted
    assert len(obs) == 1
    t = feed(obs, [], 3.5, t)                   # observer forgets the track (track_timeout 3 s)
    feed(obs, [tray], 6.0, t)                   # ByteTrack re-activates id 1 from its 30-frame buffer
    assert len(obs) == 1, "an id already counted must not count again when the tracker brings it back"


def test_reactivated_id_memory_expires() -> None:
    obs = TrayObserver(cfg())
    tray = det("black tray", TRAY, 1)
    t = feed(obs, [tray], 2.5, 0.0)
    t = feed(obs, [], 3.5, t)
    feed(obs, [tray], 2.5, t + 61.0)            # a minute later the same id is a new tray again
    assert len(obs) == 2


def test_exit_emission_uses_sharpest_frame() -> None:
    obs = TrayObserver(cfg())
    plate = det("plate", PLATE_ALONE, 2)
    blurry = np.full((100, 100, 3), 128, np.uint8)
    sharp = np.zeros((100, 100, 3), np.uint8)
    sharp[::2, ::2] = 255                       # checkerboard: high Laplacian variance
    frames = [blurry] * 12 + [sharp] + [blurry] * 5
    t = 0.0
    for i, img in enumerate(frames):            # 18 frames: seen long enough for exit, never still for 3 s
        obs._update(FrameObservation(frame_id=i, w=100, h=100, detections=[plate]), img, t)
        t += DT
    feed(obs, [], 3.5, t)
    o = obs.list()[0]
    assert o.trigger == "auto" and o.anchor == "plate" and o.frame_id == 12, o.frame_id


# -- manual capture ---------------------------------------------------------------------------------------

def test_manual_capture_of_single_plate_anchors_on_it_and_stops_auto_emit() -> None:
    obs = TrayObserver(cfg())
    plate, rice = det("plate", PLATE_ALONE, 2), det("rice", RICE_IN_PLATE, 3)
    t = feed(obs, [plate, rice], 1.0, 0.0)
    o = obs.capture_now()
    assert o is not None and o.anchor == "plate" and o.trigger == "manual" and o.bbox == PLATE_ALONE
    assert [f.display for f in o.foods] == ["rice"]
    feed(obs, [plate, rice], 6.0, t)
    assert len(obs) == 1, "the captured plate must not auto-emit afterwards"


def test_manual_capture_with_two_plates_uses_whole_frame_and_counts_both() -> None:
    obs = TrayObserver(cfg())
    dets = [det("plate", PLATE_ALONE, 2), det("plate", PLATE_B, 5)]
    t = feed(obs, dets, 1.0, 0.0)
    o = obs.capture_now()
    assert o is not None and o.anchor == "frame" and o.bbox == [0.0, 0.0, 1.0, 1.0]
    feed(obs, dets, 6.0, t)
    assert len(obs) == 1


def test_manual_capture_prefers_tray_and_marks_its_plates() -> None:
    obs = TrayObserver(cfg())
    dets = [det("black tray", TRAY, 1), det("plate", PLATE_ON_TRAY, 2)]
    t = feed(obs, dets, 0.5, 0.0)
    o = obs.capture_now()
    assert o is not None and o.anchor == "tray" and o.tray_track_id == 1
    feed(obs, dets, 6.0, t)
    assert len(obs) == 1


if __name__ == "__main__":
    import logging
    logging.basicConfig(level=logging.CRITICAL)
    tests = [(n, f) for n, f in sorted(globals().items()) if n.startswith("test_") and callable(f)]
    failed = 0
    for name, fn in tests:
        try:
            fn()
            print(f"PASS {name}")
        except Exception as e:  # noqa: BLE001
            failed += 1
            print(f"FAIL {name}: {type(e).__name__}: {e}")
    print(f"{len(tests) - failed}/{len(tests)} passed")
    sys.exit(1 if failed else 0)
