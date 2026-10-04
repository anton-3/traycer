"""Offline tests for traycer_vision.vlm (no network, fake Anthropic client).

    uv run python scripts/test_vlm.py        # plain runner
    uv run pytest scripts/test_vlm.py        # also works if pytest is installed
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
import threading
import time
from pathlib import Path
from types import SimpleNamespace

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from traycer_vision.config import Config, load_config  # noqa: E402
from traycer_vision.schema import FoodItem, TrayObservation, VlmEstimate  # noqa: E402
from traycer_vision import vlm  # noqa: E402

GOOD = {
    "items": [
        {"name": "Fries", "leftover_fraction": 0.4, "est_mass_g": 48, "confidence": 0.8, "notes": "about half eaten"},
        {"name": "chicken", "leftover_fraction": 0.05, "est_mass_g": None, "confidence": 0.7, "notes": "only bones left"},
    ],
    "summary": "Some fries left; chicken eaten to the bone.",
}


class FakeClient:
    """Mimics client.beta.messages.create; records the last request kwargs."""

    def __init__(self, text: str = "", stop_reason: str = "end_turn", exc: Exception | None = None,
                 delay: float = 0.0, model: str = "claude-sonnet-5-5") -> None:
        self.text, self.stop_reason, self.exc, self.delay, self.model = text, stop_reason, exc, delay, model
        self.calls: list[dict] = []
        self.beta = SimpleNamespace(messages=SimpleNamespace(create=self._create))

    def _create(self, **kw):
        self.calls.append(kw)
        if self.delay:
            time.sleep(self.delay)
        if self.exc:
            raise self.exc
        content = [SimpleNamespace(type="thinking", thinking=""),
                   SimpleNamespace(type="text", text=self.text)]
        return SimpleNamespace(content=content, stop_reason=self.stop_reason, model=self.model,
                               stop_details=SimpleNamespace(category="general_harms") if self.stop_reason == "refusal" else None)


KEYS = ("ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "OPENAI_API_KEY")


def _pop_keys() -> dict[str, str]:
    return {k: os.environ.pop(k) for k in KEYS if k in os.environ}


def _restore_keys(saved: dict[str, str]) -> None:
    for k in KEYS:
        os.environ.pop(k, None)
    os.environ.update(saved)


class FakeOpenAI:
    """Mimics openai client.chat.completions.create."""

    def __init__(self, content: str | None = "", finish_reason: str = "stop", refusal: str | None = None,
                 model: str = "gpt-6.1-sol") -> None:
        self.content, self.finish_reason, self.refusal, self.model = content, finish_reason, refusal, model
        self.calls: list[dict] = []
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._create))

    def _create(self, **kw):
        self.calls.append(kw)
        msg = SimpleNamespace(content=self.content, refusal=self.refusal)
        return SimpleNamespace(model=self.model,
                               choices=[SimpleNamespace(message=msg, finish_reason=self.finish_reason)])


def _cfg(**vlm_over) -> Config:
    cfg = load_config(ROOT / "config.yaml")
    cfg.vlm["provider"] = "anthropic"  # fake-client tests must not depend on the machine's API keys
    cfg.vlm["model"] = vlm.DEFAULT_MODEL
    for k, v in vlm_over.items():
        cfg.vlm[k] = v
    return cfg


def _img(w=2000, h=1500) -> np.ndarray:
    img = np.full((h, w, 3), 40, np.uint8)
    cv2.circle(img, (w // 2, h // 2), min(w, h) // 4, (30, 180, 230), -1)
    return img


# ---------------------------------------------------------------- parsing

def test_parse_strict_json():
    items, summary = vlm.parse_vlm_json(json.dumps(GOOD))
    assert [i.name for i in items] == ["fries", "chicken"]
    assert items[0].leftover_fraction == 0.4 and items[0].est_mass_g == 48
    assert items[1].est_mass_g is None and items[1].notes == "only bones left"
    assert summary.startswith("Some fries")


def test_parse_fallback_extracts_first_block():
    text = "Sure! Here you go:\n```json\n" + json.dumps(GOOD) + "\n```\nHope that {helps}."
    items, _ = vlm.parse_vlm_json(text)
    assert len(items) == 2


def test_parse_braces_inside_strings():
    data = {"items": [{"name": "rice", "leftover_fraction": 1, "est_mass_g": 180,
                       "confidence": 0.9, "notes": "untouched {full}"}], "summary": "x } y"}
    items, summary = vlm.parse_vlm_json("prefix " + json.dumps(data) + " suffix")
    assert items[0].notes == "untouched {full}" and summary == "x } y"


def test_parse_clamps_and_skips_bad_items():
    data = {"items": [
        {"name": "pasta", "leftover_fraction": 1.7, "est_mass_g": -5, "confidence": "high", "notes": ""},
        {"name": "", "leftover_fraction": 0.5, "confidence": 0.5},
        "garbage",
        {"name": "salad", "leftover_fraction": "0.3", "confidence": 2},
    ], "summary": ""}
    items, summary = vlm.parse_vlm_json(json.dumps(data))
    assert [i.name for i in items] == ["pasta", "salad"]
    assert items[0].leftover_fraction == 1.0 and items[0].est_mass_g == 0.0
    assert items[0].confidence == 0.5 and items[0].notes is None
    assert items[1].leftover_fraction == 0.3 and items[1].confidence == 1.0
    assert summary is None


def test_parse_no_json_raises():
    for bad in ["", "I cannot see any tray.", "{not json"]:
        try:
            vlm.parse_vlm_json(bad)
        except ValueError:
            continue
        raise AssertionError(f"expected ValueError for {bad!r}")


# ---------------------------------------------------------------- prompt / request

def test_vocabulary_and_prompt():
    cfg = _cfg()
    vocab = vlm.food_vocabulary(cfg)
    assert "fries" in vocab and "chips" in vocab and "potato chips" not in vocab
    for nonfood in ("tray", "plate", "bowl", "cup", "fork", "soda can", "water bottle"):
        assert nonfood not in vocab
    sp = vlm.build_system_prompt(cfg)
    assert "leftover_fraction" in sp and "ONE SERVING means the unit listed here" in sp
    # servings are defined in units, with the weight beside them (config.yaml quantity.serving_units)
    assert "pizza: one slice of pizza (~140 g)" in sp
    assert "bagel: one whole bagel (both horizontally sliced halves together) (~100 g)" in sp
    assert "fries: one side of fries (~120 g)" in sp and "anything else: one plated portion (~120 g)" in sp
    assert "a whole slice of pizza" in sp and "more than one serving left is still 1" in sp
    assert vlm.build_user_text(["Fries", "rice", "fries"]) .startswith("A detector suggested: fries, rice.")
    assert "suggested" not in vlm.build_user_text(None)


def test_serving_text_without_units_or_weights():
    # weights only (older configs) keep the plain form; a unit without a weight is listed by itself
    plain = {"quantity": {"full_portion_grams": {"fries": 120, "default": 100}}}
    assert vlm.serving_text(plain) == "fries ~120 g"
    assert "fries ~120 g" in vlm.build_system_prompt(plain)
    mixed = {"quantity": {"full_portion_grams": {"fries": 120, "default": 100},
                          "serving_units": {"fries": "one side", "lime": "one or two wedges", "default": "one plated portion"}}}
    assert vlm.serving_text(mixed) == "fries: one side (~120 g), lime: one or two wedges, anything else: one plated portion (~100 g)"
    assert vlm.serving_text({}) == "" and "one plated portion" in vlm.build_system_prompt({})


def test_estimate_tray_request_shape_and_downscale():
    cfg = _cfg(max_crop_side=512)
    fc = FakeClient(text=json.dumps(GOOD))
    est = vlm.estimate_tray(_img(), cfg, ["fries"], client=fc)
    assert est.error is None and len(est.items) == 2 and est.provider == "anthropic"
    assert est.model == "claude-sonnet-5-5" and est.latency_ms >= 0
    kw = fc.calls[0]
    assert kw["model"] == cfg.vlm.model and kw["max_tokens"] == cfg.vlm.max_tokens
    assert kw["output_config"]["format"]["type"] == "json_schema"
    assert kw["output_config"]["effort"] == "low"
    assert kw["fallbacks"] == "default" and kw["betas"] == [vlm.FALLBACK_BETA]
    assert "thinking" not in kw  # Sonnet 5.5: adaptive by default; disabled would 400
    img_block, text_block = kw["messages"][0]["content"]
    import base64
    jpeg = np.frombuffer(base64.b64decode(img_block["source"]["data"]), np.uint8)
    dec = cv2.imdecode(jpeg, cv2.IMREAD_COLOR)
    assert max(dec.shape[:2]) == 512, dec.shape
    assert "fries" in text_block["text"]


def test_estimate_tray_errors_never_raise():
    cfg = _cfg()
    cases = [
        (FakeClient(exc=TimeoutError("read timed out")), "TimeoutError"),
        (FakeClient(text="no json here"), "no JSON"),
        (FakeClient(text='{"items": [', stop_reason="max_tokens"), "max_tokens"),
        (FakeClient(text="", stop_reason="refusal"), "refused"),
    ]
    for fc, needle in cases:
        est = vlm.estimate_tray(_img(), cfg, None, client=fc)
        assert est.error and needle in est.error and est.items == [], (needle, est)
    est = vlm.estimate_tray(np.zeros((0, 0, 3), np.uint8), cfg, None, client=FakeClient(text="{}"))
    assert est.error and "empty image" in est.error
    est = vlm.estimate_tray(_img(), _cfg(provider="bogus"), None, client=FakeClient(text="{}"))
    assert est.error and "unsupported" in est.error


# ---------------------------------------------------------------- openai / provider selection

def test_openai_request_shape():
    cfg = _cfg(provider="openai", model="claude-sonnet-5-5", max_crop_side=640)
    fc = FakeOpenAI(content=json.dumps(GOOD))
    est = vlm.estimate_tray(_img(), cfg, ["rice"], client=fc)
    assert est.error is None and est.provider == "openai" and len(est.items) == 2
    assert est.model == "gpt-6.1-sol"
    kw = fc.calls[0]
    assert kw["model"] == "gpt-6.1-sol"  # Claude id replaced by the OpenAI default
    assert kw["reasoning_effort"] == "low"
    assert kw["response_format"]["type"] == "json_schema" and kw["response_format"]["json_schema"]["strict"] is True
    assert kw["max_completion_tokens"] == cfg.vlm.max_tokens
    sys_msg, user_msg = kw["messages"]
    assert sys_msg["role"] == "system" and "leftover_fraction" in sys_msg["content"]
    img_part, text_part = user_msg["content"]
    assert img_part["image_url"]["url"].startswith("data:image/jpeg;base64,")
    assert "rice" in text_part["text"]


def test_openai_model_passthrough_and_errors():
    fc = FakeOpenAI(content="Here: " + json.dumps(GOOD) + " done")
    est = vlm.estimate_tray(_img(), _cfg(provider="openai", model="gpt-4o"), None, client=fc)
    assert fc.calls[0]["model"] == "gpt-4o" and len(est.items) == 2  # regex fallback path
    assert "reasoning_effort" not in fc.calls[0]
    est = vlm.estimate_tray(_img(), _cfg(provider="openai"), None, client=FakeOpenAI(content=None, refusal="no"))
    assert est.error and "refused" in est.error
    est = vlm.estimate_tray(_img(), _cfg(provider="openai"), None,
                            client=FakeOpenAI(content='{"items": [', finish_reason="length"))
    assert est.error and "max_tokens" in est.error


def test_openai_sol_effort_and_reasoning_budget():
    fc = FakeOpenAI(content=json.dumps(GOOD))
    cfg = _cfg(provider="openai", model="gpt-6.1-sol", effort="medium", max_tokens=None)
    est = vlm.estimate_tray(_img(), cfg, client=fc)
    assert est.error is None
    assert fc.calls[0]["reasoning_effort"] == "medium"
    assert fc.calls[0]["max_completion_tokens"] == 4096


def test_auto_provider_selection():
    saved = _pop_keys()
    try:
        cfg = _cfg(provider="auto")
        assert vlm.resolve_provider(cfg) is None
        est = vlm.estimate_tray(_img(), cfg, None)
        assert est.error and "no ANTHROPIC_API_KEY or OPENAI_API_KEY" in est.error
        os.environ["OPENAI_API_KEY"] = "test"
        assert vlm.resolve_provider(cfg) == "openai"
        assert vlm.resolve_model(cfg, "openai") == vlm.OPENAI_DEFAULT_MODEL
        os.environ["ANTHROPIC_API_KEY"] = "test"
        assert vlm.resolve_provider(cfg) == "anthropic"
        assert vlm.resolve_provider(_cfg(provider="openai")) == "openai"
        obs = FakeObserver()
        w = vlm.VlmWorker(_cfg(enabled=True, provider="auto"), obs, dotenv=False)
        assert w.enabled and w.provider == "anthropic"
        w.close()
    finally:
        _restore_keys(saved)


def test_worker_openai_without_key_disabled():
    saved = _pop_keys()
    try:
        os.environ["ANTHROPIC_API_KEY"] = "test"
        w = vlm.VlmWorker(_cfg(enabled=True, provider="openai"), FakeObserver(), dotenv=False)
        assert not w.enabled
    finally:
        _restore_keys(saved)


def test_load_dotenv():
    with tempfile.TemporaryDirectory() as d:
        p = Path(d) / ".env"
        p.write_text("# comment\nTRAYCER_T1=abc\nexport TRAYCER_T2=\"q v\"\nTRAYCER_T3=keep\n"
                     "TRAYCER_T4=x # trailing\nnot a line\n")
        os.environ["TRAYCER_T3"] = "preset"
        try:
            loaded = vlm.load_dotenv(p)
            assert sorted(loaded) == ["TRAYCER_T1", "TRAYCER_T2", "TRAYCER_T4"]
            assert os.environ["TRAYCER_T1"] == "abc" and os.environ["TRAYCER_T2"] == "q v"
            assert os.environ["TRAYCER_T3"] == "preset" and os.environ["TRAYCER_T4"] == "x"
            assert vlm.load_dotenv(Path(d) / "missing.env") == []
        finally:
            for k in ("TRAYCER_T1", "TRAYCER_T2", "TRAYCER_T3", "TRAYCER_T4"):
                os.environ.pop(k, None)


# ---------------------------------------------------------------- worker

class FakeObserver:
    def __init__(self) -> None:
        self.on_emit: list = []
        self.applied: dict[str, VlmEstimate] = {}
        self.done = threading.Event()
        self.expect = 1

    def apply_vlm(self, obs_id: str, est: VlmEstimate) -> None:
        self.applied[obs_id] = est
        if len(self.applied) >= self.expect:
            self.done.set()


def _obs(obs_id: str, snapshot: str | None) -> TrayObservation:
    food = FoodItem(cls="french fries", display="fries", conf=0.5, bbox=[0.1, 0.1, 0.3, 0.3], area_frac=0.04)
    return TrayObservation(id=obs_id, tray_track_id=1, frame_id=10, bbox=[0, 0, 1, 1],
                           foods=[food], snapshot_path=snapshot)


def test_worker_disabled_by_config():
    obs = FakeObserver()
    w = vlm.VlmWorker(_cfg(enabled=False), obs)
    assert not w.enabled and obs.on_emit == [w.on_emit]
    w.on_emit(_obs("a", None))
    time.sleep(0.05)
    assert obs.applied == {}
    w.close()


def test_worker_disabled_without_key():
    saved = _pop_keys()
    try:
        obs = FakeObserver()
        w = vlm.VlmWorker(_cfg(enabled=True, provider="auto"), obs, dotenv=False)
        assert not w.enabled and len(obs.on_emit) == 1
        w.on_emit(_obs("a", None))
        w.close()
        assert obs.applied == {}
    finally:
        os.environ.update(saved)


def test_worker_end_to_end_with_fake_client():
    with tempfile.TemporaryDirectory() as d:
        snap = str(Path(d) / "tray.jpg")
        cv2.imwrite(snap, _img(800, 600))
        obs = FakeObserver()
        obs.expect = 3
        fc = FakeClient(text=json.dumps(GOOD), delay=0.05)
        w = vlm.VlmWorker(_cfg(enabled=True, concurrency=2), obs, client=fc)
        assert w.enabled
        for hook in obs.on_emit:  # what the observer does on emit
            hook(_obs("ok", snap))
            hook(_obs("missing", str(Path(d) / "nope.jpg")))
            hook(_obs("nosnap", None))
        assert obs.done.wait(5), obs.applied
        w.close()
        assert obs.applied["ok"].error is None and len(obs.applied["ok"].items) == 2
        assert "fries" in fc.calls[0]["messages"][0]["content"][1]["text"]
        assert "could not read" in obs.applied["missing"].error and obs.applied["missing"].items == []
        assert "no snapshot" in obs.applied["nosnap"].error


def test_worker_apply_vlm_exception_is_swallowed():
    class BadObserver(FakeObserver):
        def apply_vlm(self, obs_id, est):
            self.done.set()
            raise RuntimeError("boom")
    with tempfile.TemporaryDirectory() as d:
        snap = str(Path(d) / "tray.jpg")
        cv2.imwrite(snap, _img(400, 300))
        obs = BadObserver()
        w = vlm.VlmWorker(_cfg(enabled=True), obs, client=FakeClient(text=json.dumps(GOOD)))
        w.on_emit(_obs("x", snap))
        assert obs.done.wait(5)
        w.close()
        w.on_emit(_obs("y", snap))  # after close: no-op, no raise


if __name__ == "__main__":
    import logging
    logging.basicConfig(level=logging.WARNING)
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
