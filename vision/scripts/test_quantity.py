"""Quick checks for quantity.py (and the TrayObserver emission rules). No model, no server.

    uv run python scripts/test_quantity.py
"""
from __future__ import annotations

import sys
import tempfile
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from traycer_vision import quantity  # noqa: E402
from traycer_vision.config import Config  # noqa: E402
from traycer_vision.observations import TrayObserver  # noqa: E402
from traycer_vision.schema import Detection, FrameObservation, VlmEstimate, VlmFoodEstimate  # noqa: E402

CFG = Config({
    "detector": {"display_names": {"black tray": "tray", "potato chips": "chips"}, "always_keep": ["soda can"]},
    "quantity": {"full_ratio": 0.45, "levels": {"none": 0.08, "some": 0.40, "most": 0.75},
                 "full_portion_grams": {"fries": 120, "chips": 40, "default": 100}},
    "observations": {"stable_seconds": 2.0, "max_motion": 0.01, "emit_on_exit_min_frames": 10,
                     "track_timeout_seconds": 3.0, "keep": 200, "snapshot_dir": tempfile.mkdtemp(),
                     "snapshot_pad": 0.03},
})


def det(cls: str, bbox: list[float], tid: int | None = None, conf: float = 0.5) -> Detection:
    return Detection(track_id=tid, cls=cls, conf=conf, bbox=bbox, area_frac=quantity.box_area(bbox))


def close(a: float | None, b: float, tol: float = 1e-3) -> bool:
    return a is not None and abs(a - b) <= tol


def test_estimate() -> None:
    plate = det("plate", [0.0, 0.0, 0.5, 0.5])  # area 0.25
    # no container -> all None
    assert quantity.estimate(det("fries", [0.1, 0.1, 0.2, 0.2]), None, CFG) == (None, None, None, None)
    # degenerate container -> None
    assert quantity.estimate(det("fries", [0.1, 0.1, 0.2, 0.2]), det("plate", [0.2, 0.2, 0.2, 0.4]), CFG)[0] is None

    def food_of_ratio(r: float) -> Detection:  # square food box with area r * 0.25
        s = (r * 0.25) ** 0.5
        return det("fries", [0.05, 0.05, 0.05 + s, 0.05 + s])

    # leftover_frac = ratio / 0.45; levels: <0.08 none, <0.40 some, <0.75 most, else full
    cases = [
        (0.0, 0.0, "none"),
        (0.03, 0.03 / 0.45, "none"),          # frac 0.067
        (0.036, 0.08, "some"),                # frac exactly 0.08 -> some
        (0.17, 0.17 / 0.45, "some"),          # frac 0.378
        (0.18, 0.40, "most"),                 # exactly 0.40 -> most
        (0.3, 0.3 / 0.45, "most"),            # 0.667
        (0.3375, 0.75, "full"),               # exactly 0.75 -> full
        (0.45, 1.0, "full"),
        (0.9, 1.0, "full"),                   # clamped
    ]
    for ratio, frac, level in cases:
        f, lvl, g, r = quantity.estimate(food_of_ratio(ratio), plate, CFG)
        assert close(r, ratio, 2e-3), (ratio, r)
        assert close(f, frac, 2e-3), (ratio, f, frac)
        assert lvl == level, (ratio, f, lvl, level)
        assert close(g, round(frac * 120, 1), 0.2), (ratio, g)
    # display-name grams lookup and default
    f, _, g, _ = quantity.estimate(det("potato chips", [0, 0, 0.5, 0.45 / 2]), plate, CFG)  # ratio 0.45
    assert f == 1.0 and g == 40.0, (f, g)
    _, _, g, _ = quantity.estimate(det("mystery stew", [0, 0, 0.5, 0.45 / 2]), plate, CFG)
    assert g == 100.0, g
    print("estimate: ok (%d boundary cases)" % len(cases))


def test_assign_container() -> None:
    tray = det("black tray", [0.0, 0.0, 1.0, 1.0], 1)
    small_tray = det("tray", [0.0, 0.0, 0.6, 0.6], 2)
    plate = det("plate", [0.1, 0.1, 0.5, 0.5], 3)
    bowl = det("bowl", [0.2, 0.2, 0.4, 0.4], 4)
    cup = det("cup", [0.0, 0.0, 1.0, 1.0], 5)
    fries = det("fries", [0.25, 0.25, 0.35, 0.35])
    assert quantity.assign_container(fries, [tray, plate, bowl, cup], CFG) is bowl          # smallest plate/bowl
    assert quantity.assign_container(fries, [tray, plate, cup], CFG) is plate
    assert quantity.assign_container(fries, [tray, small_tray, cup], CFG) is small_tray     # smallest tray
    assert quantity.assign_container(fries, [tray, cup], CFG) is tray                       # 'black tray' -> tray
    assert quantity.assign_container(fries, [cup], CFG) is None                             # cup is not a container
    far = det("fries", [0.7, 0.7, 0.8, 0.8])
    assert quantity.assign_container(far, [plate, bowl, tray], CFG) is tray                 # center outside plate
    assert quantity.assign_container(far, [plate, bowl], CFG) is None
    # plate preferred over a tray even when the tray box is smaller
    big_plate = det("plate", [0.0, 0.0, 0.9, 0.9], 6)
    tiny_tray = det("tray", [0.2, 0.2, 0.5, 0.5], 7)
    assert quantity.assign_container(fries, [big_plate, tiny_tray], CFG) is big_plate
    item = quantity.food_item(det("potato chips", [0.25, 0.25, 0.35, 0.35], 9), [tray, plate], CFG)
    assert item.display == "chips" and item.container_cls == "plate" and item.method == "box-area", item
    print("assign_container: ok")


def frame_obs(fid: int, dets: list[Detection]) -> FrameObservation:
    return FrameObservation(frame_id=fid, w=64, h=48, detections=dets)


def test_observer() -> None:
    img = np.zeros((48, 64, 3), np.uint8)
    o = TrayObserver(CFG)
    tray_dets = [det("black tray", [0.1, 0.1, 0.5, 0.9], 1), det("plate", [0.15, 0.15, 0.45, 0.5], 2),
                 det("fries", [0.2, 0.2, 0.3, 0.3], 3), det("cup", [0.35, 0.6, 0.45, 0.7], 4),
                 det("soda can", [0.2, 0.6, 0.25, 0.7], 5), det("rice", [0.7, 0.7, 0.8, 0.8], 6)]
    # stable: static tray at 10 fps -> exactly one observation once 2 s elapsed
    for i in range(60):
        o._update(frame_obs(i, tray_dets), img, i * 0.1)
    assert len(o) == 1, len(o)
    ob = o.list()[0]
    assert ob.tray_track_id == 1 and ob.trigger == "auto" and ob.status == "pending"
    assert [f.display for f in ob.foods] == ["fries"], ob.foods  # cup/soda can excluded, rice outside tray
    assert ob.foods[0].container_cls == "plate" and Path(ob.snapshot_path).is_file()
    # ByteTrack id switch at the same spot -> relinked, no duplicate
    switched = [det("black tray", [0.1, 0.1, 0.5, 0.9], 11)] + tray_dets[1:]
    for i in range(60, 120):
        o._update(frame_obs(i, switched), img, i * 0.1)
    assert len(o) == 1, len(o)
    # exit: moving tray never stable, leaves after 15 frames -> one exit observation
    for i in range(15):
        x = 0.5 + 0.012 * i
        o._update(frame_obs(200 + i, [det("tray", [x, 0.1, x + 0.3, 0.6], 20)]), img, 20 + i * 0.1)
    o._update(frame_obs(300, []), img, 30.0)
    assert len(o) == 2 and o.list()[0].tray_track_id == 20, [x.tray_track_id for x in o.list()]
    # short exit (< emit_on_exit_min_frames) -> nothing
    for i in range(5):
        x = 0.1 + 0.05 * i
        o._update(frame_obs(400 + i, [det("tray", [x, 0.1, x + 0.3, 0.6], 30)]), img, 40 + i * 0.1)
    o._update(frame_obs(500, []), img, 50.0)
    assert len(o) == 2
    # a plate without a tray is an anchor of its own: one observation once still (plate_stable_seconds)
    for i in range(60):
        o._update(frame_obs(600 + i, [det("plate", [0.1, 0.1, 0.5, 0.5], 40), det("fries", [0.2, 0.2, 0.3, 0.3], 41)]),
                  img, 60 + i * 0.1)
    assert len(o) == 3 and o.list()[0].anchor == "plate" and [f.display for f in o.list()[0].foods] == ["fries"]
    # manual capture without a tray -> the single plate in view is the anchor (whole frame if several or none)
    m = o.capture_now()
    assert m and m.trigger == "manual" and m.anchor == "plate" and m.bbox == [0.1, 0.1, 0.5, 0.5]
    assert [f.display for f in m.foods] == ["fries"]
    # status + seq + wait_for_new
    seq = o.seq
    assert o.set_status(m.id, "accepted").status == "accepted"
    changed, seq2 = o.wait_for_new(seq, 0.1)
    assert seq2 == seq + 1 and changed[0].id == m.id
    assert o.counts()["pending"] == 3 and o.counts()["accepted"] == 1
    # VLM rewrite: 'french fries' matches YOLO 'fries' (keeps bbox), 'apple' is new (tray bbox)
    est = VlmEstimate(provider="test", model="m", latency_ms=1, items=[
        VlmFoodEstimate(name="french fries", leftover_fraction=0.5, confidence=0.9),
        VlmFoodEstimate(name="apple", leftover_fraction=0.1, est_mass_g=20, confidence=0.7)])
    v = o.apply_vlm(ob.id, est)
    assert [f.method for f in v.foods] == ["vlm", "vlm"]
    assert v.foods[0].bbox == [0.2, 0.2, 0.3, 0.3] and v.foods[0].leftover_level == "most" and v.foods[0].est_mass_g == 60.0
    assert v.foods[1].bbox == ob.bbox and v.foods[1].est_mass_g == 20.0 and v.foods[1].leftover_level == "some"
    assert o.yolo_foods(ob.id)[0].method == "box-area" and o.get(ob.id).vlm.provider == "test"
    print("observer: ok (stable, relink, exit, short-exit, plate anchor, capture, status, vlm)")


if __name__ == "__main__":
    test_estimate()
    test_assign_container()
    test_observer()
    print("all ok")
