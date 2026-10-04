"""Offline regression tests: one physical return must produce one observation.

A tray that is counted while ByteTrack still carries older/duplicate ids for the same return (a ghost tray, a
plate lost and re-found, an id chain) must not be counted again when those ids later expire and exit-emit.
Distinct returns (side by side, after a gap, sequential without overlapping lifetimes) stay independent.

All times are multiples of 0.25 s, so the stable / timeout comparisons are exact in floating point.
Config used: stable 2.0 s, plate stable 3.0 s, track timeout 3.0 s, exit emission after >= 4 frames.

    vision/.venv/bin/python scripts/test_observer_dedup.py
    vision/.venv/bin/python -m pytest scripts/test_observer_dedup.py
"""
from __future__ import annotations

import sys
import numpy as np
from collections.abc import Callable
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

from test_observer import IMG, PLATE_ALONE, TRAY, cfg as base_cfg, det  # noqa: E402
from traycer_vision.observations import TrayObserver  # noqa: E402
from traycer_vision.schema import Detection, FrameObservation, VlmCaptureReview, VlmEstimate  # noqa: E402

DT = 0.25
RIGHT_TRAY = [0.55, 0.10, 0.95, 0.90]       # IoU 0 with LEFT_TRAY
LEFT_TRAY = [0.05, 0.10, 0.45, 0.90]
NEAR_TRAY = [0.40, 0.10, 1.00, 0.90]        # IoU with TRAY ~0.45: well below the 0.7 same-return threshold


def cfg(**over) -> dict:
    c = base_cfg(**{"emit_on_exit_min_frames": 4, **over})
    c["vlm"] = {"enabled": True, "auto_review": True, "review_min_confidence": 0.85}
    return c


def jitter(box: list[float], i: int, d: float = 0.03) -> list[float]:
    """Alternating offsets: the center moves more than max_motion every frame, so the track is never still."""
    dx = d if i % 2 else 0.0
    return [box[0] + dx, box[1], box[2] + dx, box[3]]


def run(obs: TrayObserver, plan: Callable[[float], list[Detection]], t_end: float, t0: float = 0.0,
        image: Callable[[float], np.ndarray] | None = None) -> None:
    """Feed plan(t) every DT seconds on [t0, t_end); `image(t)` optionally supplies the frame (default: blank)."""
    n = int(round((t_end - t0) / DT))
    for i in range(n):
        t = t0 + i * DT
        obs._update(FrameObservation(frame_id=i, w=100, h=100, detections=plan(t)), image(t) if image else IMG, t)


def frame(i: float) -> int:
    return int(round(i / DT))


def tracks(obs: TrayObserver) -> list[int | None]:
    return [o.tray_track_id for o in obs.list()]


# -- duplicate ids of one return ----------------------------------------------------------------------------

def test_stable_tray_then_lost_overlapping_ghost_tray_counts_once() -> None:
    obs = TrayObserver(cfg())

    def plan(t):
        dets = [det("black tray", TRAY, 200)]
        if t < 2.0:                                     # an older id for the same tray, never still, then lost
            dets.append(det("black tray", jitter(TRAY, frame(t)), 187))
        return dets

    run(obs, plan, 9.0)
    assert len(obs) == 1, f"ghost tray 187 exit-emitted a second observation: {tracks(obs)}"
    assert tracks(obs) == [200], "the stable track is the one counted"


def test_ghost_that_overlaps_only_briefly_still_counts_once() -> None:
    obs = TrayObserver(cfg())
    run(obs, lambda t: [det("black tray", TRAY, 200)] + ([det("black tray", jitter(TRAY, frame(t)), 187)] if 1.0 <= t < 1.75 else []),
        9.0)
    assert tracks(obs) == [200]


def test_stable_plate_then_lost_overlapping_ghost_plate_counts_once() -> None:
    obs = TrayObserver(cfg())
    run(obs, lambda t: [det("plate", PLATE_ALONE, 173)] + ([det("plate", jitter(PLATE_ALONE, frame(t)), 170)] if t < 3.0 else []),
        10.0)
    assert len(obs) == 1 and tracks(obs) == [173], tracks(obs)


def test_counted_tray_claims_a_dish_track_seen_while_tray_detection_flickered() -> None:
    obs = TrayObserver(cfg())
    plate_box = [0.30, 0.30, 0.60, 0.60]                # center inside the tray

    def plan(t):
        dets = []
        if t < 2.25 or t >= 3.25:                        # tray counted at 2.0, flickers out, comes back
            dets.append(det("black tray", TRAY, 200))
        if 2.25 <= t < 3.25:                             # a dish id the tracker made while the tray was missing
            dets.append(det("plate", jitter(plate_box, frame(t)), 173))
        return dets

    run(obs, plan, 10.0)
    assert [o.anchor for o in obs.list()] == ["tray"], [(o.anchor, o.tray_track_id) for o in obs.list()]


def test_batch_exit_of_ghost_and_stable_of_real_track_emit_once_and_prefer_stable() -> None:
    obs = TrayObserver(cfg())

    def plan(t):
        i = frame(t)
        dets = [det("black tray", jitter(TRAY, i) if t < 2.5 else TRAY, 2)]   # real track: still from 2.75 -> stable at 4.75
        if t < 2.0:
            dets.append(det("black tray", jitter(TRAY, i, 0.02), 1))           # ghost: last seen 1.75 -> exits at 4.75
        return dets

    run(obs, plan, 9.0)
    assert len(obs) == 1, tracks(obs)
    assert tracks(obs) == [2], "within one batch the stable track wins over the exit track"


def test_batch_tray_wins_over_dish_that_exits_in_the_same_frame() -> None:
    obs = TrayObserver(cfg())
    plate_box = [0.30, 0.30, 0.60, 0.60]

    def plan(t):
        i = frame(t)
        dets = []
        if t < 1.5 or t >= 3.25:                         # still from 3.25 -> stable at 5.25
            dets.append(det("black tray", jitter(TRAY, i) if t < 1.5 else TRAY, 200))
        if 1.5 <= t < 2.5:                               # dish seen while the tray was missing: last 2.25, exits at 5.25
            dets.append(det("plate", jitter(plate_box, i), 173))
        return dets

    run(obs, plan, 9.0)
    assert [(o.anchor, o.tray_track_id) for o in obs.list()] == [("tray", 200)]


def test_identical_simultaneous_duplicates_in_one_batch_count_once() -> None:
    for cls, ids in (("black tray", (1, 4)), ("plate", (2, 5))):
        obs = TrayObserver(cfg())
        box = TRAY if cls == "black tray" else PLATE_ALONE
        run(obs, lambda t: [det(cls, box, ids[0]), det(cls, box, ids[1])], 8.0)
        assert len(obs) == 1, (cls, tracks(obs))


def test_continuous_alias_chain_counts_once() -> None:
    obs = TrayObserver(cfg())
    windows = {1: (0.0, 2.5), 2: (2.0, 4.5), 3: (4.0, 6.5), 4: (6.0, 8.5)}   # each id overlaps the next for 0.5 s

    def plan(t):
        return [det("black tray", TRAY, tid) for tid, (a, b) in windows.items() if a <= t < b]

    run(obs, plan, 14.0)
    assert len(obs) == 1, f"id chain over one still tray counted {len(obs)} times: {tracks(obs)}"


def test_duplicate_does_not_double_count_after_manual_staff_accept() -> None:
    obs = TrayObserver(cfg())
    plan = lambda t: [det("black tray", TRAY, 200)] + ([det("black tray", jitter(TRAY, frame(t)), 187)] if t < 2.0 else [])
    run(obs, plan, 3.0)
    [first] = obs.list()
    obs.set_status(first.id, "accepted")
    run(obs, plan, 10.0, 3.0)
    assert len(obs) == 1 and obs.get(first.id).status == "accepted" and obs.get(first.id).reviewed_by == "manual"


# -- distinct returns stay independent ----------------------------------------------------------------------

def test_side_by_side_trays_are_two_returns() -> None:
    obs = TrayObserver(cfg())
    run(obs, lambda t: [det("black tray", LEFT_TRAY, 1), det("black tray", RIGHT_TRAY, 2)], 6.0)
    assert sorted(tracks(obs)) == [1, 2]


def test_overlapping_but_clearly_different_trays_are_two_returns() -> None:
    obs = TrayObserver(cfg())
    run(obs, lambda t: [det("black tray", TRAY, 1), det("black tray", NEAR_TRAY, 2)], 6.0)
    assert sorted(tracks(obs)) == [1, 2], "IoU well under 0.7 is a different tray"


def test_adjacent_plates_and_a_tray_elsewhere_are_all_counted() -> None:
    obs = TrayObserver(cfg())
    a, b = [0.05, 0.05, 0.30, 0.30], [0.32, 0.05, 0.57, 0.30]
    run(obs, lambda t: [det("plate", a, 2), det("plate", b, 3), det("black tray", [0.60, 0.40, 0.98, 0.98], 1)], 8.0)
    assert sorted(o.anchor for o in obs.list()) == ["plate", "plate", "tray"]


def test_next_tray_in_the_same_place_after_a_gap_is_a_new_return() -> None:
    obs = TrayObserver(cfg())
    plan = lambda t: [det("black tray", TRAY, 1)] if t < 3.0 else [det("black tray", TRAY, 9)] if t >= 8.0 else []
    run(obs, plan, 13.0)
    assert sorted(tracks(obs)) == [1, 9], "tray 1 expired at 6.0; tray 9 arriving at 8.0 is the next student"


def test_ghost_claim_does_not_swallow_the_next_tray_in_that_place() -> None:
    obs = TrayObserver(cfg())

    def plan(t):
        if t < 4.0:
            return [det("black tray", TRAY, 200)] + ([det("black tray", jitter(TRAY, frame(t)), 187)] if t < 2.0 else [])
        return [det("black tray", TRAY, 300)] if t >= 12.0 else []

    run(obs, plan, 18.0)
    assert sorted(tracks(obs)) == [200, 300]


def test_sequential_moving_tracks_without_overlapping_lifetimes_are_independent() -> None:
    obs = TrayObserver(cfg())

    def plan(t):
        i = frame(t)
        if t < 2.0:
            return [det("black tray", jitter(TRAY, i), 1)]              # moves through, never still, then lost
        if 6.0 <= t < 8.0:
            return [det("black tray", jitter(TRAY, i), 2)]              # same region, long after id 1 expired
        return []

    run(obs, plan, 13.0)
    assert sorted(tracks(obs)) == [1, 2], "both exited moving, in different presences: two returns"
    assert all(o.trigger == "auto" for o in obs.list())


def test_sequential_plates_without_overlapping_lifetimes_are_independent() -> None:
    obs = TrayObserver(cfg())
    run(obs, lambda t: [det("plate", PLATE_ALONE, 1)] if t < 4.0 else [det("plate", PLATE_ALONE, 2)] if t >= 9.0 else [], 16.0)
    assert sorted(tracks(obs)) == [1, 2]


def test_id_switch_without_overlap_is_still_one_return() -> None:
    obs = TrayObserver(cfg())
    run(obs, lambda t: [det("black tray", TRAY, 1 if t < 2.5 else 2)], 9.0)
    assert len(obs) == 1, "existing relink behavior: a new id taking over in place continues the same return"


# -- the reported pizza-box capture (best-frame boxes from the live logs) ---------------------------------------

CANON_TRAY = [0.333166, 0.156147, 0.837506, 0.968400]     # stable tray200 emission
OLD_TRAY = [0.209374, 0.156119, 0.838519, 1.0]            # tray187's sharpest box (IoU 0.77 with the canonical one)
OLD_PLATE = [0.025655, 0.152129, 0.670121, 0.995332]      # plate173's sharpest box (center inside the canonical tray)


def test_reported_pizza_box_with_old_tray_and_plate_ids_counts_once() -> None:
    obs = TrayObserver(cfg())

    def plan(t):
        i = frame(t)
        dets = []
        if t < 2.75 or t >= 4.0:                          # tray200: counted at 2.0 and still present when 4.0 returns
            dets.append(det("black tray", CANON_TRAY, 200))
        if t < 2.0:                                       # tray187: the same box under an older id, moving, lost
            dets.append(det("black tray", jitter(OLD_TRAY, i, 0.02), 187))
        if 2.75 <= t < 4.0:                               # plate173: the same box seen as a dish while tray detection dropped
            dets.append(det("plate", jitter(OLD_PLATE, i, 0.02), 173))
        return dets

    run(obs, plan, 12.0)
    assert [(o.anchor, o.tray_track_id) for o in obs.list()] == [("tray", 200)], \
        [(o.anchor, o.tray_track_id) for o in obs.list()]


# -- false suppression: distinct returns that merely coexist ------------------------------------------------

def test_dish_beside_a_counted_tray_is_its_own_return_even_with_overlapping_lifetimes() -> None:
    obs = TrayObserver(cfg())
    beside = [0.02, 0.05, 0.28, 0.45]                       # center (0.15, 0.25): outside the tray box
    run(obs, lambda t: [det("black tray", CANON_TRAY, 200)] + ([det("plate", jitter(beside, frame(t)), 173)] if t < 2.0 else []), 9.0)
    assert sorted(o.anchor for o in obs.list()) == ["plate", "tray"], "a dish that is not on the tray is another student's"


def test_moving_trays_with_similar_but_not_duplicate_boxes_both_count() -> None:
    obs = TrayObserver(cfg())
    other = [0.45, 0.156, 1.0, 0.968]                      # IoU with CANON_TRAY ~0.43
    run(obs, lambda t: [det("black tray", CANON_TRAY, 1), det("black tray", jitter(other, frame(t)), 2)] if t < 2.0 else [det("black tray", CANON_TRAY, 1)], 9.0)
    assert sorted(tracks(obs)) == [1, 2]


def test_iou_just_under_the_duplicate_threshold_stays_distinct() -> None:
    box = [0.10, 0.10, 0.50, 0.90]
    for shift, expect in ((0.03, 1), (0.14, 2)):            # IoU 0.86 (duplicate) vs ~0.65 (different tray)
        obs = TrayObserver(cfg())
        other = [box[0] + shift, box[1], box[2] + shift, box[3]]
        run(obs, lambda t: [det("black tray", box, 1), det("black tray", other, 2)], 6.0)
        assert len(obs) == expect, (shift, tracks(obs))


def test_dish_on_a_tray_only_goes_to_that_tray_not_to_a_neighbour() -> None:
    obs = TrayObserver(cfg())
    plate_on_right = [0.65, 0.30, 0.90, 0.60]
    plan = lambda t: ([det("black tray", LEFT_TRAY, 1), det("black tray", RIGHT_TRAY, 2)]
                      + ([det("plate", jitter(plate_on_right, frame(t)), 7)] if 2.0 <= t < 3.0 else []))
    run(obs, plan, 9.0)
    assert sorted(tracks(obs)) == [1, 2], "both trays are counted"
    assert len(obs) == 2, "the plate on the right tray is that tray's, not a third return"


def test_dish_placed_where_a_counted_tray_used_to_be_is_a_new_return() -> None:
    obs = TrayObserver(cfg())
    plate_box = [0.40, 0.40, 0.70, 0.70]
    plan = lambda t: [det("black tray", CANON_TRAY, 200)] if t < 3.0 else [det("plate", plate_box, 5)] if t >= 9.0 else []
    run(obs, plan, 16.0)
    assert sorted(o.anchor for o in obs.list()) == ["plate", "tray"], "the tray left (expired) before this plate arrived"


def test_dish_lifetime_before_the_tray_exists_is_independent() -> None:
    obs = TrayObserver(cfg())
    plate_box = [0.40, 0.40, 0.70, 0.70]
    plan = lambda t: [det("plate", jitter(plate_box, frame(t)), 5)] if t < 2.0 else [det("black tray", CANON_TRAY, 200)] if t >= 8.0 else []
    run(obs, plan, 14.0)
    assert sorted(o.anchor for o in obs.list()) == ["plate", "tray"]


def test_same_box_but_separate_presences_in_one_session_count_separately() -> None:
    obs = TrayObserver(cfg())
    windows = {1: (0.0, 4.0), 2: (8.0, 12.0), 3: (16.0, 20.0)}   # three people, one spot, gaps beyond the timeout
    run(obs, lambda t: [det("black tray", CANON_TRAY, tid) for tid, (a, b) in windows.items() if a <= t < b], 26.0)
    assert sorted(tracks(obs)) == [1, 2, 3]


def test_unrelated_ghost_far_away_does_not_suppress_a_real_tray() -> None:
    obs = TrayObserver(cfg())
    far = [0.05, 0.05, 0.25, 0.25]
    run(obs, lambda t: [det("black tray", CANON_TRAY, 200)] + ([det("black tray", jitter(far, frame(t)), 9)] if t < 2.0 else []), 9.0)
    assert sorted(tracks(obs)) == [9, 200], "a separate moving tray elsewhere is still counted when it leaves"


# -- review round 2: ids that were distinct, late aliases, mixed batches ------------------------------------------

def test_second_tray_moving_into_the_vacated_box_before_timeout_still_counts() -> None:
    for leaves_by in ("stable", "exit"):
        obs = TrayObserver(cfg())

        def plan(t):
            dets = []
            if t < 2.5:                                       # tray 1: counted at 2.0, gone from 2.5
                dets.append(det("black tray", LEFT_TRAY, 1))
            if t < 2.0:                                       # tray 2 shares the frame, elsewhere and moving
                dets.append(det("black tray", jitter(RIGHT_TRAY, frame(t)), 2))
            elif 2.0 <= t < 4.5:                              # then slides across into tray 1's box
                dets.append(det("black tray", jitter(LEFT_TRAY, frame(t), 0.08), 2))
            elif t >= 4.5 and (leaves_by == "stable" or t < 7.0):
                dets.append(det("black tray", LEFT_TRAY if leaves_by == "stable" else jitter(LEFT_TRAY, frame(t)), 2))
            return dets

        run(obs, plan, 16.0)
        assert sorted(tracks(obs)) == [1, 2], f"{leaves_by}: tray 2 is another student's return: {tracks(obs)}"


def test_distinct_tray_that_changes_id_while_moving_into_the_vacated_box_still_counts() -> None:
    obs = TrayObserver(cfg())
    step = lambda k: [0.55 - 0.10 * k, 0.10, 0.95 - 0.10 * k, 0.90]       # RIGHT_TRAY sliding left to LEFT_TRAY in 5 steps

    def plan(t):
        dets = []
        if t < 2.5:
            dets.append(det("black tray", LEFT_TRAY, 1))                  # counted at 2.0, leaves at 2.5
        if t < 2.0:
            dets.append(det("black tray", jitter(RIGHT_TRAY, frame(t)), 2))
        elif t < 4.5:
            k = min(5, int((t - 2.0) / 0.5))                              # 2.0,2.5,... one 0.1 step per 0.5 s
            tid = 2 if t < 3.5 else 3                                     # ByteTrack switches ids mid-slide (id 2 absent)
            dets.append(det("black tray", step(k), tid))
        else:
            dets.append(det("black tray", LEFT_TRAY, 3))                  # settles in tray 1's old box
        return dets

    run(obs, plan, 14.0)
    assert [t for t in tracks(obs) if t == 1] == [1], tracks(obs)
    assert len(obs) == 2, f"the relinked tray remembers it was a separate tray: {tracks(obs)}"


def test_late_jittering_alias_that_outlives_the_counted_track_does_not_exit_emit() -> None:
    for cls, box, stable_at in (("black tray", TRAY, 2.0), ("plate", PLATE_ALONE, 3.0)):
        obs = TrayObserver(cfg())

        def plan(t):
            dets = []
            if t < stable_at + 1.0:                       # the real track: counted, then gone
                dets.append(det(cls, box, 200))
            if stable_at + 0.5 <= t < stable_at + 5.0:    # a later id for the same object: overlaps, then outlives it
                dets.append(det(cls, jitter(box, frame(t)), 187))
            return dets

        run(obs, plan, 20.0)
        assert tracks(obs) == [200], f"{cls}: the alias that outlived the counted track emitted on exit: {tracks(obs)}"


def test_alias_that_first_appears_after_the_counted_track_is_long_gone_is_new() -> None:
    obs = TrayObserver(cfg())
    plan = lambda t: [det("black tray", TRAY, 200)] if t < 3.0 else [det("black tray", jitter(TRAY, frame(t)), 187)] if 10.0 <= t < 12.0 else []
    run(obs, plan, 20.0)
    assert sorted(tracks(obs)) == [187, 200], "no coexistence: a different presence"


def test_stable_dish_and_exiting_tray_in_one_batch_without_coexisting_are_two_returns() -> None:
    """Same frame, dish center inside the tray's box, but the tray's last sighting predates the dish: no coexistence."""
    obs = TrayObserver(cfg(plate_stable_seconds=2.75))
    plate_box = [0.40, 0.40, 0.60, 0.60]

    def plan(t):
        if t <= 1.0:
            return [det("black tray", jitter(TRAY, frame(t)), 5)]
        return [det("plate", plate_box, 6)] if t >= 1.25 else []

    run(obs, plan, 12.0)    # tray 5 exits at 4.0; plate 6 becomes stable at 4.0
    assert sorted(o.anchor for o in obs.list()) == ["plate", "tray"], "independent lifetimes stay independent"


def test_sharper_earlier_tray_crop_alone_is_not_proof_of_identity_with_a_later_separate_dish() -> None:
    """Conservative: the dish shares frames with the tray only after the tray's box moved away from it. An earlier
    sharper crop that happens to contain the dish is insufficient proof of identity, so both are counted."""
    obs = TrayObserver(cfg())
    plate_box = [0.40, 0.40, 0.60, 0.60]
    corner = [0.0, 0.0, 0.15, 0.15]                       # the tray's last box: too small to contain the plate
    sharp = np.zeros((100, 100, 3), np.uint8)
    sharp[::2, ::2] = 255                                 # the tray's sharpest frame is an early one (full box)

    def plan(t):
        dets = []
        if t < 1.0:
            dets.append(det("black tray", jitter(TRAY, frame(t)), 5))     # moving: never stable, sharp frames
        elif t == 1.0:
            dets.append(det("black tray", corner, 5))                      # last sighting, blurry, off to the side
        if t >= 1.0:
            dets.append(det("plate", plate_box, 6))                        # dish uncovered: tray box no longer over it
        return dets

    # Tray 5 expires at 4.0 (exit) in the very frame plate 6 becomes stable (still since 1.0 + 3.0 s).
    run(obs, plan, 12.0, image=lambda t: sharp if t < 1.0 else IMG)
    assert sorted(o.anchor for o in obs.list()) == ["plate", "tray"], [(o.anchor, o.tray_track_id) for o in obs.list()]

def test_stable_dish_in_the_same_batch_as_an_exiting_tray_that_does_not_contain_it_still_counts() -> None:
    obs = TrayObserver(cfg(plate_stable_seconds=2.75))
    elsewhere = [0.02, 0.02, 0.30, 0.30]
    plan = lambda t: ([det("black tray", jitter(TRAY, frame(t)), 5)] if t <= 1.0
                      else [det("plate", elsewhere, 6)] if t >= 1.25 else [])
    run(obs, plan, 12.0)
    assert sorted(o.anchor for o in obs.list()) == ["plate", "tray"], "same frame, different places: two returns"


# -- reviewer repros (artifacts/capture-duplicate-recovery/review/repro.py), dt = 0.125 s ------------------------

LEFT, RIGHT = LEFT_TRAY, RIGHT_TRAY
PLATE_ON_TRAY_BOX = [0.30, 0.30, 0.60, 0.60]


def run8(obs: TrayObserver, plan: Callable[[int, float], list[Detection]], duration: float = 14.0, dt: float = 0.25,
         start: float = 0.0) -> None:
    """Feed plan(i, t) for t in [start, duration); i is the global frame index."""
    for i in range(round(start / dt), round(duration / dt)):
        obs._update(FrameObservation(frame_id=i, w=100, h=100, detections=plan(i, i * dt)), IMG, i * dt)


def active(obs: TrayObserver) -> int:
    return sum(o.status != "rejected" for o in obs.list())


def reviewer_cfg() -> dict:
    return cfg(emit_on_exit_min_frames=10, min_tray_area=0.05)


def test_stable_dish_and_exiting_tray_in_one_batch_with_alternating_labels_count_once() -> None:
    """Dish and tray never share a frame (the detector alternates labels), lifetimes overlap, the tray's last box
    contains the dish, and the tray expires in the very frame the dish's stability deadline is met."""
    obs = TrayObserver(reviewer_cfg())

    def plan(i, t):
        if i < 20 and i % 2:                                           # tray: ten sightings, jittering, last at 2.375
            return [det("black tray", jitter(TRAY, i // 2), 200)]
        if (i < 24 and i % 2 == 0) or t >= 5.375:                      # dish: absent at its deadline, back at 5.375
            return [det("plate", PLATE_ON_TRAY_BOX, 173)]
        return []

    run8(obs, plan, 8.0, 0.125)
    assert active(obs) == 1, [(o.anchor, o.tray_track_id, o.status) for o in obs.list()]


def test_independent_plate_entering_a_vacated_tray_box_is_its_own_return() -> None:
    obs = TrayObserver(reviewer_cfg())

    def plan(i, t):
        if t < 2.5:                                                    # a tray and a plate on the other side, together
            return [det("black tray", LEFT, 1), det("plate", jitter([0.55, 0.30, 0.75, 0.60], i), 2)]
        return [det("plate", [0.15, 0.30, 0.35, 0.60], 2)]             # the plate moves into where the tray was

    run8(obs, plan)
    assert active(obs) == 2, [(o.anchor, o.tray_track_id, o.status) for o in obs.list()]


def test_alias_counted_with_a_tray_does_not_erase_the_distinct_evidence_of_another_tray() -> None:
    obs = TrayObserver(reviewer_cfg())

    def plan(i, t):
        dets = [det("black tray", LEFT, 1)] if t < 3.0 else []
        if t < 2.5:
            dets.append(det("black tray", jitter(RIGHT, i), 2))        # independent tray, in frame with tray 1
        elif t >= 3.0:
            dets.append(det("black tray", LEFT, 2))                    # it moves into tray 1's box
        if 2.5 <= t < 3.0:
            dets.append(det("black tray", LEFT, 3))                    # an alias of tray 1 appears while tray 2 is lost
        return dets

    run8(obs, plan)
    assert active(obs) == 2, [(o.anchor, o.tray_track_id, o.status) for o in obs.list()]


def _plate_then_moving_onto_uncounted_tray(obs: TrayObserver, between=None) -> str:
    """A plate is counted at 3.0 beside a moving, uncounted tray (they share frames, so they are known distinct).
    At 3.5 the same plate moves onto that tray; both are detected, plate center inside. The tray settles and is
    counted at 5.5: the dish is on it, so the plate's observation is a duplicate. Returns the plate's id."""
    tray_box, plate_start, plate_on_tray = RIGHT, [0.05, 0.30, 0.30, 0.60], [0.65, 0.30, 0.85, 0.60]

    def plan(i, t):
        tray = jitter(tray_box, i) if t < 3.5 else tray_box
        plate = plate_start if t < 3.5 else plate_on_tray
        return [det("black tray", tray, 1), det("plate", plate, 2)]

    run8(obs, plan, 3.5)
    [plate] = [o for o in obs.list() if o.anchor == "plate"]
    if between:
        between(plate.id)
    run8(obs, plan, 9.0, start=3.5)
    return plate.id


def test_plate_moved_onto_a_still_moving_tray_is_superseded_when_the_tray_counts() -> None:
    obs = TrayObserver(reviewer_cfg())
    pid = _plate_then_moving_onto_uncounted_tray(obs)
    got = obs.get(pid)
    assert got.status == "rejected" and got.reviewed_by == "system", (got.status, got.reviewed_by)
    assert sorted((o.anchor, o.status) for o in obs.list()) == [("plate", "rejected"), ("tray", "pending")]
    assert active(obs) == 1


def test_ai_accepted_plate_moved_onto_a_tray_is_system_rejected_not_double_counted() -> None:
    obs = TrayObserver(reviewer_cfg())
    pid = _plate_then_moving_onto_uncounted_tray(obs, between=lambda oid: _accept_by_vlm(obs, oid))
    got = obs.get(pid)
    assert got.status == "rejected" and got.reviewed_by == "system", (got.status, got.reviewed_by)
    assert active(obs) == 1, [(o.anchor, o.status) for o in obs.list()]
    _accept_by_vlm(obs, pid)
    assert obs.get(pid).status == "rejected", "a late AI accept cannot resurrect the superseded plate"


def test_staff_accepted_plate_moved_onto_a_tray_is_preserved() -> None:
    obs = TrayObserver(reviewer_cfg())
    pid = _plate_then_moving_onto_uncounted_tray(obs, between=lambda oid: obs.set_status(oid, "accepted"))
    got = obs.get(pid)
    assert got.status == "accepted" and got.reviewed_by == "manual"
    assert sorted(o.anchor for o in obs.list()) == ["plate", "tray"], "both exist; staff chose to keep the plate"


def test_plate_beside_the_moving_tray_that_never_moves_onto_it_stays_separate() -> None:
    obs = TrayObserver(reviewer_cfg())
    plan = lambda i, t: [det("black tray", jitter(RIGHT, i) if t < 3.5 else RIGHT, 1), det("plate", [0.05, 0.30, 0.30, 0.60], 2)]
    run8(obs, plan, 9.0)
    assert active(obs) == 2 and all(o.status == "pending" for o in obs.list())


# -- manual capture -----------------------------------------------------------------------------------------

def test_manual_captures_are_never_deduplicated_against_auto_or_each_other() -> None:
    obs = TrayObserver(cfg())
    run(obs, lambda t: [det("black tray", TRAY, 1)], 2.5)
    assert len(obs) == 1
    first = obs.capture_now()
    second = obs.capture_now()
    assert first is not None and second is not None and first.id != second.id
    assert len(obs) == 3 and [o.trigger for o in obs.list()].count("manual") == 2


def test_manual_capture_covers_ghost_tracks_present_in_that_frame() -> None:
    obs = TrayObserver(cfg())
    plan = lambda t: [det("black tray", jitter(TRAY, frame(t)), 200), det("black tray", jitter(TRAY, frame(t), 0.02), 187)] if t < 2.0 else []
    run(obs, plan, 1.5)
    assert obs.capture_now() is not None
    run(obs, plan, 14.0, 1.5)
    assert len(obs) == 1 and obs.list()[0].trigger == "manual", "no automatic emission for the same tray after a manual capture"


def test_manual_capture_of_one_tray_does_not_swallow_a_distinct_one() -> None:
    obs = TrayObserver(cfg())
    plan = lambda t: [det("black tray", LEFT_TRAY, 1), det("black tray", [0.60, 0.10, 0.90, 0.50], 2)]
    run(obs, plan, 0.5)
    manual = obs.capture_now()
    assert manual is not None and manual.tray_track_id == 1
    run(obs, plan, 8.0, 0.5)
    assert sorted(tracks(obs)) == [1, 2], "the other tray is its own return"


# -- review protection is unaffected -----------------------------------------------------------------------

def _accept_by_vlm(obs: TrayObserver, oid: str) -> None:
    review = VlmCaptureReview(decision="accepted", confidence=0.95, reason="Tray with food")
    obs.apply_vlm(oid, VlmEstimate(provider="p", model="m", latency_ms=1, items=[], summary="s", review=review))


def test_vlm_accepted_tray_stays_accepted_when_its_ghosts_expire() -> None:
    obs = TrayObserver(cfg())
    plan = lambda t: [det("black tray", TRAY, 200)] + ([det("black tray", jitter(TRAY, frame(t)), 187)] if t < 2.0 else [])
    run(obs, plan, 3.0)
    [o] = obs.list()
    _accept_by_vlm(obs, o.id)
    run(obs, plan, 10.0, 3.0)
    got = obs.get(o.id)
    assert len(obs) == 1 and got.status == "accepted" and got.reviewed_by == "vlm"
    assert obs.counts()["accepted"] == 1 and obs.counts()["pending"] == 0


def test_late_vlm_cannot_resurrect_a_superseded_dish_and_dedup_leaves_it_alone() -> None:
    obs = TrayObserver(cfg())
    plate_box = [0.30, 0.30, 0.60, 0.60]
    # A plate counted alone, then a tray arrives over it: the existing supersession path.
    run(obs, lambda t: [det("plate", plate_box, 2)], 3.25)
    [plate] = obs.list()
    run(obs, lambda t: [det("plate", plate_box, 2), det("black tray", TRAY, 1)], 6.0, 3.25)
    assert obs.get(plate.id).status == "rejected" and obs.get(plate.id).reviewed_by == "system"
    _accept_by_vlm(obs, plate.id)
    assert obs.get(plate.id).status == "rejected", "a late VLM accept cannot resurrect a superseded dish"
    assert sorted(o.anchor for o in obs.list()) == ["plate", "tray"]


def test_staff_accepted_dish_survives_a_later_counted_tray() -> None:
    obs = TrayObserver(cfg())
    plate_box = [0.30, 0.30, 0.60, 0.60]
    run(obs, lambda t: [det("plate", plate_box, 2)], 3.25)
    [plate] = obs.list()
    obs.set_status(plate.id, "accepted")
    run(obs, lambda t: [det("plate", plate_box, 2), det("black tray", TRAY, 1)], 6.0, 3.25)
    assert obs.get(plate.id).status == "accepted" and obs.get(plate.id).reviewed_by == "manual"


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
