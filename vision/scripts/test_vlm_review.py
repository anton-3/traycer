"""Offline regression tests for automatic VLM capture review (accept / reject / leave pending).

Contract under test:
  * VlmCaptureReview(decision accepted|rejected|pending, confidence finite 0..1, reason non-empty), optional
    VlmEstimate.review; TrayObservation.reviewed_by None|manual|vlm|system and review_reason.
  * vlm.auto_review / vlm.review_min_confidence (default 0.85); apply_vlm decides in the same locked revision
    as the food update and only touches pending observations with reviewed_by None.
  * set_status defaults to reviewed_by="manual"; supersession uses "system" and rejects VLM-auto-accepted
    dishes but never staff-accepted ones.

No camera, no network: synthetic frames, fake Anthropic client.

    vision/.venv/bin/python scripts/test_vlm_review.py
    vision/.venv/bin/python -m pytest scripts/test_vlm_review.py
"""
from __future__ import annotations

import json
import math
import sys
import threading
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

from test_observer import PLATE_ON_TRAY, RICE_IN_PLATE, TRAY, IMG, cfg as obs_cfg, det, feed  # noqa: E402
from test_vlm import FakeClient, _cfg, _img  # noqa: E402
from traycer_vision import vlm  # noqa: E402
from traycer_vision.observations import TrayObserver  # noqa: E402
from traycer_vision.schema import (  # noqa: E402
    FrameObservation, TrayObservation, VlmCaptureReview, VlmEstimate, VlmFoodEstimate,
)

PLATE = [0.25, 0.25, 0.75, 0.75]


# ------------------------------------------------------------------ helpers

def make_observer(auto_review: bool = True, min_conf: float | None = None, **obs_over) -> TrayObserver:
    c = obs_cfg(**obs_over)
    c["vlm"] = {"enabled": True, "auto_review": auto_review}
    if min_conf is not None:
        c["vlm"]["review_min_confidence"] = min_conf
    return TrayObserver(c)


def pending_obs(obs: TrayObserver) -> TrayObservation:
    """A manual capture of a plate with YOLO rice on it (status pending, reviewed_by None)."""
    plate, rice = det("plate", PLATE, 2), det("rice", RICE_IN_PLATE, 3)
    feed(obs, [plate, rice], 1.0, 0.0)
    o = obs.capture_now()
    assert o is not None and o.status == "pending" and getattr(o, "reviewed_by", None) is None
    assert [f.display for f in o.foods] == ["rice"]
    return o


def review(decision: str, conf: float = 0.95, reason: str = "because") -> VlmCaptureReview:
    return VlmCaptureReview(decision=decision, confidence=conf, reason=reason)


def est(rev: VlmCaptureReview | None = None, items=None, error: str | None = None, summary: str | None = "s") -> VlmEstimate:
    return VlmEstimate(provider="anthropic", model="m", latency_ms=1.0, items=items if items is not None else [],
                       summary=summary, error=error, review=rev)


FRIES = [VlmFoodEstimate(name="fries", leftover_fraction=0.4, est_mass_g=40, confidence=0.8)]


def text_reply(review_value, items=None) -> str:
    d = {"items": items if items is not None else [], "summary": "x"}
    if review_value is not ...:
        d["review"] = review_value
    return json.dumps(d)


def call_vlm(text: str) -> VlmEstimate:
    return vlm.estimate_tray(_img(400, 300), _cfg(), None, client=FakeClient(text))


# ------------------------------------------------------------------ schema

def test_review_schema_accepts_valid_and_rejects_bad_values() -> None:
    for d in ("accepted", "rejected", "pending"):
        r = review(d, 0.0)
        assert r.decision == d
    review("accepted", 1.0)
    bad = [dict(decision="maybe", confidence=.9, reason="r"),
           dict(decision="accepted", confidence=1.01, reason="r"),
           dict(decision="accepted", confidence=-.1, reason="r"),
           dict(decision="accepted", confidence=math.nan, reason="r"),
           dict(decision="accepted", confidence=math.inf, reason="r"),
           dict(decision="accepted", confidence=-math.inf, reason="r"),
           dict(decision="accepted", confidence=.9, reason="")]
    for kw in bad:
        try:
            VlmCaptureReview(**kw)
        except ValueError:  # pydantic ValidationError subclasses ValueError
            continue
        raise AssertionError(f"accepted invalid review {kw}")


def test_legacy_estimate_and_observation_json_stay_compatible() -> None:
    legacy_est = {"provider": "anthropic", "model": "m", "latency_ms": 3, "items": [], "summary": None, "error": None}
    e = VlmEstimate.model_validate(legacy_est)
    assert e.review is None
    o = pending_obs(make_observer())
    data = json.loads(o.model_dump_json())
    for k in ("reviewed_by", "review_reason"):
        data.pop(k, None)
    data["vlm"] = legacy_est
    old = TrayObservation.model_validate(data)
    assert old.status == "pending" and old.reviewed_by is None and old.review_reason is None


def test_observation_rejects_unknown_reviewed_by() -> None:
    data = json.loads(pending_obs(make_observer()).model_dump_json())
    data["reviewed_by"] = "robot"
    try:
        TrayObservation.model_validate(data)
    except ValueError:
        return
    raise AssertionError("reviewed_by must be one of None/manual/vlm/system")


# ------------------------------------------------------------------ parsing the model reply

def test_parse_valid_review() -> None:
    e = call_vlm(text_reply({"decision": "accepted", "confidence": 0.93, "reason": "Tray with rice"}))
    assert e.error is None
    assert e.review is not None and e.review.decision == "accepted"
    assert e.review.confidence == 0.93 and e.review.reason == "Tray with rice"


def test_parse_each_decision_and_empty_dish() -> None:
    for d in ("accepted", "rejected", "pending"):
        e = call_vlm(text_reply({"decision": d, "confidence": 0.9, "reason": "r"}))
        assert e.review is not None and e.review.decision == d
    e = call_vlm(text_reply({"decision": "accepted", "confidence": .9, "reason": "empty plate"}, items=[]))
    assert e.items == [] and e.review.decision == "accepted"


def test_parse_missing_or_malformed_review_never_yields_a_decisive_review() -> None:
    nan, inf = "NaN", "Infinity"
    raw_bad = [
        text_reply(...),                                                     # missing
        text_reply(None), text_reply("accepted"), text_reply([]), text_reply(7),
        text_reply({}),
        text_reply({"decision": "accepted"}),                                # no confidence/reason
        text_reply({"decision": "maybe", "confidence": .9, "reason": "r"}),
        text_reply({"decision": "accepted", "confidence": "high", "reason": "r"}),
        text_reply({"decision": "accepted", "confidence": 1.5, "reason": "r"}),
        text_reply({"decision": "accepted", "confidence": -.2, "reason": "r"}),
        text_reply({"decision": "accepted", "confidence": .9, "reason": ""}),
        text_reply({"decision": "accepted", "confidence": .9, "reason": "   "}),
        text_reply({"decision": "accepted", "confidence": .9, "reason": None}),
        '{"items": [], "summary": "x", "review": {"decision": "accepted", "confidence": ' + nan + ', "reason": "r"}}',
        '{"items": [], "summary": "x", "review": {"decision": "rejected", "confidence": ' + inf + ', "reason": "r"}}',
        '{"items": [], "summary": "x", "review": {"decision": "rejected", "confidence": -' + inf + ', "reason": "r"}}',
    ]
    for raw in raw_bad:
        e = call_vlm(raw)
        assert e.review is None or e.review.decision == "pending", (raw, e.review)
        assert e.error is None or e.review is None, raw
        if e.review is not None:
            assert math.isfinite(e.review.confidence) and e.review.reason.strip()


def test_malformed_review_does_not_discard_food_items() -> None:
    items = [{"name": "fries", "leftover_fraction": 0.4, "est_mass_g": 40, "confidence": 0.8, "notes": ""}]
    e = call_vlm(text_reply("garbage", items=items))
    assert [i.name for i in e.items] == ["fries"]


def test_prompt_describes_the_review_contract() -> None:
    prompt = vlm.build_system_prompt(_cfg()).lower()
    for word in ("review", "accepted", "rejected", "pending", "empty", "blur"):
        assert word in prompt, f"system prompt never mentions {word!r}"


# ------------------------------------------------------------------ apply_vlm decisions

def test_confident_accept_marks_vlm_reviewed_and_keeps_reason() -> None:
    obs = make_observer()
    o = pending_obs(obs)
    out = obs.apply_vlm(o.id, est(review("accepted", 0.95, "Plate with rice"), items=FRIES))
    assert out.status == "accepted" and out.reviewed_by == "vlm" and out.review_reason == "Plate with rice"
    assert obs.get(o.id).status == "accepted"
    assert obs.counts()["accepted"] == 1 and obs.counts()["pending"] == 0


def test_confident_reject_marks_vlm_reviewed() -> None:
    obs = make_observer()
    o = pending_obs(obs)
    out = obs.apply_vlm(o.id, est(review("rejected", 0.9, "A shoe, not food"), items=[]))
    assert out.status == "rejected" and out.reviewed_by == "vlm" and out.review_reason == "A shoe, not food"


def test_pending_decision_stays_pending() -> None:
    obs = make_observer()
    o = pending_obs(obs)
    out = obs.apply_vlm(o.id, est(review("pending", 0.99, "Blurry"), items=FRIES))
    assert out.status == "pending" and out.reviewed_by is None
    assert out.vlm is not None and out.vlm.review.decision == "pending"


def test_confidence_threshold_boundaries() -> None:
    cases = [(0.8499, "pending"), (0.85, "accepted"), (0.8501, "accepted"), (0.0, "pending"), (1.0, "accepted")]
    for conf, want in cases:
        obs = make_observer()
        o = pending_obs(obs)
        assert obs.apply_vlm(o.id, est(review("accepted", conf), items=FRIES)).status == want, conf
        obs = make_observer()
        o = pending_obs(obs)
        want_r = "rejected" if want == "accepted" else "pending"
        assert obs.apply_vlm(o.id, est(review("rejected", conf))).status == want_r, conf


def test_custom_threshold_from_config() -> None:
    obs = make_observer(min_conf=0.5)
    o = pending_obs(obs)
    assert obs.apply_vlm(o.id, est(review("accepted", 0.6))).status == "accepted"
    obs = make_observer(min_conf=0.99)
    o = pending_obs(obs)
    assert obs.apply_vlm(o.id, est(review("accepted", 0.95))).status == "pending"


def test_default_threshold_is_point_eighty_five_when_unset() -> None:
    obs = make_observer(min_conf=None)
    o = pending_obs(obs)
    assert obs.apply_vlm(o.id, est(review("accepted", 0.84))).status == "pending"
    assert obs.apply_vlm(o.id, est(review("accepted", 0.86))).status == "accepted"


def test_auto_review_disabled_leaves_pending_but_stores_review() -> None:
    obs = make_observer(auto_review=False)
    o = pending_obs(obs)
    out = obs.apply_vlm(o.id, est(review("accepted", 0.99), items=FRIES))
    assert out.status == "pending" and out.reviewed_by is None
    assert out.vlm.review is not None, "the raw review is kept for display"
    assert out.foods[0].method == "vlm", "food rewriting is independent of auto review"


def test_error_missing_review_stays_pending_and_keeps_foods() -> None:
    obs = make_observer()
    o = pending_obs(obs)
    out = obs.apply_vlm(o.id, est(None, error="timeout", summary=None))
    assert out.status == "pending" and out.reviewed_by is None
    assert [f.display for f in out.foods] == ["rice"] and out.foods[0].method == "box-area"
    out = obs.apply_vlm(o.id, est(None, items=FRIES))
    assert out.status == "pending" and out.reviewed_by is None


def test_review_with_error_is_ignored() -> None:
    obs = make_observer()
    o = pending_obs(obs)
    out = obs.apply_vlm(o.id, est(review("accepted", 0.99), error="partial failure"))
    assert out.status == "pending" and out.reviewed_by is None


def test_unknown_observation_id_is_a_noop() -> None:
    assert make_observer().apply_vlm("nope", est(review("accepted"))) is None


# ------------------------------------------------------------------ human override / races

def test_manual_decisions_are_protected_from_late_vlm() -> None:
    for manual, opposite in (("accepted", "rejected"), ("rejected", "accepted")):
        obs = make_observer()
        o = pending_obs(obs)
        s = obs.set_status(o.id, manual)
        assert s.reviewed_by == "manual"
        out = obs.apply_vlm(o.id, est(review(opposite, 0.99, "late"), items=FRIES))
        assert out.status == manual and out.reviewed_by == "manual" and out.review_reason != "late"
        assert out.vlm is not None, "the estimate is still stored"


def test_manual_pending_reset_blocks_later_auto_review() -> None:
    obs = make_observer()
    o = pending_obs(obs)
    obs.set_status(o.id, "pending")
    out = obs.apply_vlm(o.id, est(review("accepted", 0.99)))
    assert out.status == "pending" and out.reviewed_by == "manual", "staff touched it; the VLM must not decide"


def test_staff_can_override_a_vlm_decision_and_it_sticks() -> None:
    obs = make_observer()
    o = pending_obs(obs)
    obs.apply_vlm(o.id, est(review("accepted", 0.99, "ok")))
    out = obs.set_status(o.id, "rejected")
    assert out.status == "rejected" and out.reviewed_by == "manual"
    out = obs.apply_vlm(o.id, est(review("accepted", 0.99, "second opinion")))
    assert out.status == "rejected" and out.reviewed_by == "manual"


def test_second_vlm_result_cannot_flip_its_own_earlier_decision() -> None:
    obs = make_observer()
    o = pending_obs(obs)
    obs.apply_vlm(o.id, est(review("accepted", 0.99, "first")))
    out = obs.apply_vlm(o.id, est(review("rejected", 0.99, "second")))
    assert out.status == "accepted" and out.reviewed_by == "vlm" and out.review_reason == "first"


def test_concurrent_staff_decision_and_vlm_never_end_inconsistent() -> None:
    for _ in range(40):
        obs = make_observer()
        o = pending_obs(obs)
        barrier = threading.Barrier(2)

        def staff() -> None:
            barrier.wait()
            obs.set_status(o.id, "rejected")

        def model() -> None:
            barrier.wait()
            obs.apply_vlm(o.id, est(review("accepted", 0.99), items=FRIES))

        ts = [threading.Thread(target=staff), threading.Thread(target=model)]
        [t.start() for t in ts]
        [t.join() for t in ts]
        final = obs.get(o.id)
        assert final.status == "rejected" and final.reviewed_by == "manual", (final.status, final.reviewed_by)


def test_set_status_validation_and_unknown_id() -> None:
    obs = make_observer()
    o = pending_obs(obs)
    try:
        obs.set_status(o.id, "bogus")
    except ValueError:
        pass
    else:
        raise AssertionError("invalid status accepted")
    assert obs.get(o.id).reviewed_by is None, "a rejected call must not mark the observation reviewed"
    assert obs.set_status("nope", "accepted") is None


# ------------------------------------------------------------------ metadata / revision / hydration

def test_decision_and_foods_publish_in_one_revision() -> None:
    obs = make_observer()
    changes: list[tuple[str, int, str, str | None, list[str]]] = []
    obs.on_change.append(lambda o, rev: changes.append((o.id, rev, o.status, o.reviewed_by, [f.method for f in o.foods])))
    o = pending_obs(obs)
    base = obs.rev_of(o.id)
    obs.apply_vlm(o.id, est(review("accepted", 0.95, "ok"), items=FRIES))
    assert obs.rev_of(o.id) == base + 1, "foods and decision share one revision"
    assert changes[-1] == (o.id, base + 1, "accepted", "vlm", ["vlm"]), changes[-1]
    assert not any(c[2] == "accepted" and c[4] == ["box-area"] for c in changes), "never accepted with stale foods"


def test_every_applied_estimate_bumps_revision_even_when_not_decisive() -> None:
    obs = make_observer()
    o = pending_obs(obs)
    r0 = obs.rev_of(o.id)
    obs.apply_vlm(o.id, est(review("pending", 0.9)))
    obs.apply_vlm(o.id, est(None, error="x"))
    assert obs.rev_of(o.id) == r0 + 2


def test_manual_status_change_is_one_revision_and_visible_to_mirror() -> None:
    obs = make_observer()
    seen: list[tuple[int, str, str | None]] = []
    obs.on_change.append(lambda o, rev: seen.append((rev, o.status, o.reviewed_by)))
    o = pending_obs(obs)
    obs.set_status(o.id, "accepted")
    assert seen[-1] == (obs.rev_of(o.id), "accepted", "manual")


def test_metadata_survives_json_roundtrip_and_hydration() -> None:
    obs = make_observer()
    o = pending_obs(obs)
    obs.apply_vlm(o.id, est(review("rejected", 0.97, "Not a tray <b>"), items=[]))
    snap = obs.get(o.id)
    wire = TrayObservation.model_validate_json(snap.model_dump_json())
    assert (wire.status, wire.reviewed_by, wire.review_reason) == ("rejected", "vlm", "Not a tray <b>")
    assert wire.vlm.review.decision == "rejected" and wire.vlm.review.confidence == 0.97

    fresh = make_observer()
    assert fresh.load([(wire, obs.rev_of(o.id))]) == 1
    got = fresh.get(o.id)
    assert (got.status, got.reviewed_by, got.review_reason) == ("rejected", "vlm", "Not a tray <b>")
    assert fresh.rev_of(o.id) == obs.rev_of(o.id)
    out = fresh.apply_vlm(o.id, est(review("accepted", 0.99, "late")))
    assert out.status == "rejected" and out.reviewed_by == "vlm", "hydrated decisions are final too"


def test_hydrated_legacy_pending_observation_can_still_be_reviewed() -> None:
    src = make_observer()
    o = pending_obs(src)
    data = json.loads(o.model_dump_json())
    for k in ("reviewed_by", "review_reason"):
        data.pop(k, None)
    fresh = make_observer()
    fresh.load([(TrayObservation.model_validate(data), 1)])
    out = fresh.apply_vlm(o.id, est(review("accepted", 0.9, "ok"), items=FRIES))
    assert out.status == "accepted" and out.reviewed_by == "vlm"


def test_hydrated_legacy_accepted_observation_without_reviewed_by_is_not_auto_changed() -> None:
    src = make_observer()
    o = pending_obs(src)
    data = json.loads(o.model_dump_json())
    data["status"] = "accepted"
    data.pop("reviewed_by", None)
    fresh = make_observer()
    fresh.load([(TrayObservation.model_validate(data), 1)])
    assert fresh.apply_vlm(o.id, est(review("rejected", 0.99))).status == "accepted"


def test_counts_and_status_filter_follow_auto_decisions() -> None:
    obs = make_observer()
    o = pending_obs(obs)
    obs.apply_vlm(o.id, est(review("accepted", 0.95)))
    assert [x.id for x in obs.list(status="accepted")] == [o.id] and obs.list(status="pending") == []


# ------------------------------------------------------------------ empty-dish clearing

def test_successful_empty_food_list_clears_yolo_false_positives() -> None:
    obs = make_observer()
    o = pending_obs(obs)
    out = obs.apply_vlm(o.id, est(review("accepted", 0.95, "Empty plate"), items=[], error=None))
    assert out.foods == [], "a successful VLM answer of no food removes YOLO's rice"
    assert out.status == "accepted"
    assert [f.display for f in obs.yolo_foods(o.id) or []] == ["rice"], "the original boxes stay available for debugging"


def test_empty_list_without_review_still_clears_only_on_success() -> None:
    obs = make_observer()
    o = pending_obs(obs)
    out = obs.apply_vlm(o.id, est(None, items=[], error="timeout"))
    assert [f.display for f in out.foods] == ["rice"], "failure preserves foods"
    out = obs.apply_vlm(o.id, est(None, items=[], error=None))
    assert out.foods == [], "success with no items clears (VLM is authoritative)"


def test_disabled_auto_review_with_empty_estimate_still_follows_food_policy() -> None:
    obs = make_observer(auto_review=False)
    o = pending_obs(obs)
    out = obs.apply_vlm(o.id, est(review("accepted", 0.99), items=[]))
    assert out.status == "pending" and out.foods == []


def test_manual_decision_does_not_stop_food_update_but_empty_clear_respects_policy() -> None:
    obs = make_observer()
    o = pending_obs(obs)
    obs.set_status(o.id, "accepted")
    out = obs.apply_vlm(o.id, est(review("rejected", 0.99), items=FRIES))
    assert out.status == "accepted" and [f.method for f in out.foods] == ["vlm"]


# ------------------------------------------------------------------ plate / tray supersession

def _plate_then_tray(obs: TrayObserver):
    """A plate is auto-emitted alone, then a tray arrives under it and absorbs it. Returns (plate_obs, t)."""
    plate, rice = det("plate", PLATE_ON_TRAY, 2), det("rice", RICE_IN_PLATE, 3)
    t = feed(obs, [plate, rice], 3.5, 0.0)
    assert [o.anchor for o in obs.list()] == ["plate"]
    return obs.list()[0], plate, rice, t


def test_supersession_rejects_vlm_auto_accepted_plate() -> None:
    obs = make_observer()
    p, plate, rice, t = _plate_then_tray(obs)
    obs.apply_vlm(p.id, est(review("accepted", 0.95, "ok"), items=FRIES))
    assert obs.get(p.id).status == "accepted" and obs.get(p.id).reviewed_by == "vlm"
    feed(obs, [det("black tray", TRAY, 1), plate, rice], 2.5, t)
    got = obs.get(p.id)
    assert got.status == "rejected" and got.reviewed_by == "system", (got.status, got.reviewed_by)
    assert obs.counts()["accepted"] == 0, "the dish is counted once, via the tray"
    assert {o.anchor for o in obs.list()} == {"plate", "tray"}


def test_supersession_preserves_staff_accepted_plate() -> None:
    obs = make_observer()
    p, plate, rice, t = _plate_then_tray(obs)
    obs.set_status(p.id, "accepted")
    feed(obs, [det("black tray", TRAY, 1), plate, rice], 2.5, t)
    got = obs.get(p.id)
    assert got.status == "accepted" and got.reviewed_by == "manual"


def test_supersession_preserves_staff_accepted_even_after_vlm_agreed() -> None:
    obs = make_observer()
    p, plate, rice, t = _plate_then_tray(obs)
    obs.apply_vlm(p.id, est(review("accepted", 0.95)))
    obs.set_status(p.id, "accepted")  # staff confirms the VLM's decision
    feed(obs, [det("black tray", TRAY, 1), plate, rice], 2.5, t)
    got = obs.get(p.id)
    assert got.status == "accepted" and got.reviewed_by == "manual"


def test_supersession_still_rejects_pending_and_keeps_staff_rejected() -> None:
    obs = make_observer()
    p, plate, rice, t = _plate_then_tray(obs)
    feed(obs, [det("black tray", TRAY, 1), plate, rice], 2.5, t)
    got = obs.get(p.id)
    assert got.status == "rejected" and got.reviewed_by == "system"
    obs2 = make_observer()
    p2, plate2, rice2, t2 = _plate_then_tray(obs2)
    obs2.set_status(p2.id, "rejected")
    feed(obs2, [det("black tray", TRAY, 1), plate2, rice2], 2.5, t2)
    assert obs2.get(p2.id).status == "rejected" and obs2.get(p2.id).reviewed_by == "manual"


def test_system_supersede_blocks_a_late_vlm_accept() -> None:
    obs = make_observer()
    p, plate, rice, t = _plate_then_tray(obs)
    feed(obs, [det("black tray", TRAY, 1), plate, rice], 2.5, t)
    assert obs.get(p.id).status == "rejected"
    out = obs.apply_vlm(p.id, est(review("accepted", 0.99, "late")))
    assert out.status == "rejected" and out.reviewed_by == "system", "a superseded dish must not be resurrected"


def test_supersede_race_with_vlm_accept_never_leaves_double_count() -> None:
    for _ in range(25):
        obs = make_observer()
        p, plate, rice, t = _plate_then_tray(obs)
        barrier = threading.Barrier(2)

        def tray() -> None:
            barrier.wait()
            feed(obs, [det("black tray", TRAY, 1), plate, rice], 2.5, t)

        def model() -> None:
            barrier.wait()
            obs.apply_vlm(p.id, est(review("accepted", 0.99), items=FRIES))

        ts = [threading.Thread(target=tray), threading.Thread(target=model)]
        [x.start() for x in ts]
        [x.join() for x in ts]
        assert {o.anchor for o in obs.list()} == {"plate", "tray"}
        assert obs.get(p.id).status == "rejected", "tray absorbed the plate; it must not stay accepted"


def test_mirror_sees_system_supersede_metadata() -> None:
    obs = make_observer()
    seen: list[tuple[str, str, str | None]] = []
    obs.on_change.append(lambda o, rev: seen.append((o.id, o.status, o.reviewed_by)))
    p, plate, rice, t = _plate_then_tray(obs)
    obs.apply_vlm(p.id, est(review("accepted", 0.95)))
    feed(obs, [det("black tray", TRAY, 1), plate, rice], 2.5, t)
    assert (p.id, "rejected", "system") in seen


# ------------------------------------------------------------------ strict parsing / config

def test_missing_nonlist_or_all_invalid_items_is_an_error_without_review() -> None:
    rv = {"decision": "accepted", "confidence": .99, "reason": "ok"}
    for raw in (json.dumps({"summary": "x", "review": rv}),
                json.dumps({"items": "none", "summary": "x", "review": rv}),
                json.dumps({"items": [{"name": "", "leftover_fraction": .5}, "junk"], "summary": "x", "review": rv})):
        e = call_vlm(raw)
        assert e.error and e.review is None and e.items == [], raw


def test_partial_item_drop_suppresses_the_review() -> None:
    good = {"name": "fries", "leftover_fraction": 0.4, "est_mass_g": 40, "confidence": 0.8, "notes": ""}
    e = call_vlm(text_reply({"decision": "accepted", "confidence": .99, "reason": "ok"}, items=[good, "junk"]))
    assert e.error is None and [i.name for i in e.items] == ["fries"] and e.review is None


def test_max_tokens_is_always_an_error_even_with_balanced_json() -> None:
    good = text_reply({"decision": "accepted", "confidence": .99, "reason": "ok"})
    for text in (good, '{"items": ['):
        e = vlm.estimate_tray(_img(400, 300), _cfg(), None, client=FakeClient(text, stop_reason="max_tokens"))
        assert e.error and "max_tokens" in e.error and e.review is None and e.items == [], text


def test_public_parse_vlm_json_stays_two_tuple() -> None:
    out = vlm.parse_vlm_json(text_reply({"decision": "accepted", "confidence": .9, "reason": "ok"}))
    assert isinstance(out, tuple) and len(out) == 2


def test_review_threshold_config_is_validated() -> None:
    for bad in (-0.1, 1.5, math.nan, math.inf):
        try:
            make_observer(min_conf=bad)
        except ValueError:
            continue
        raise AssertionError(f"review_min_confidence={bad} accepted")
    make_observer(min_conf=0.0), make_observer(min_conf=1.0)


def test_shipped_config_enables_auto_review_at_point_eighty_five() -> None:
    v = _cfg().vlm
    assert v.get("auto_review") is True and v.get("review_min_confidence") == 0.85


def test_auto_review_is_off_when_unconfigured() -> None:
    c = obs_cfg()
    c["vlm"] = {"enabled": True}
    obs = TrayObserver(c)
    o = pending_obs(obs)
    assert obs.apply_vlm(o.id, est(review("accepted", 0.99))).status == "pending"


def test_failed_estimate_with_review_never_changes_status_or_foods() -> None:
    obs = make_observer()
    o = pending_obs(obs)
    out = obs.apply_vlm(o.id, est(review("rejected", 0.99), items=FRIES, error="x"))
    assert out.status == "pending" and out.foods[0].method == "box-area"


def test_set_status_only_unreviewed_guard() -> None:
    obs = make_observer()
    o = pending_obs(obs)
    obs.set_status(o.id, "accepted")  # staff
    r_staff = obs.rev_of(o.id)
    out = obs.set_status(o.id, "rejected", reviewed_by="system", only_unreviewed=True)
    assert out.status == "accepted" and out.reviewed_by == "manual"
    assert obs.rev_of(o.id) == r_staff, "a refused supersede must not bump the revision"
    obs2 = make_observer()
    o2 = pending_obs(obs2)
    r0 = obs2.rev_of(o2.id)
    out = obs2.set_status(o2.id, "rejected", reviewed_by="system", reason="dup", only_unreviewed=True)
    assert (out.status, out.reviewed_by, out.review_reason) == ("rejected", "system", "dup")
    assert obs2.rev_of(o2.id) == r0 + 1


# ------------------------------------------------------------------ worker end to end (fake client)

def test_vlm_worker_auto_accepts_through_fake_client() -> None:
    obs = make_observer()
    o = pending_obs(obs)
    reply = text_reply({"decision": "accepted", "confidence": 0.92, "reason": "Plate of rice"},
                       items=[{"name": "rice", "leftover_fraction": 0.5, "est_mass_g": 90, "confidence": .8, "notes": ""}])
    worker = vlm.VlmWorker(_cfg(), obs, client=FakeClient(reply))
    try:
        worker.on_emit(obs.get(o.id))
        import time
        for _ in range(100):
            if obs.get(o.id).status != "pending":
                break
            time.sleep(0.05)
    finally:
        worker.close()
    got = obs.get(o.id)
    assert got.status == "accepted" and got.reviewed_by == "vlm" and got.review_reason == "Plate of rice"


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
