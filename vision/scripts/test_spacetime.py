"""Offline tests for traycer_vision.spacetime and the TrayObserver rev/on_change/load/clear additions.

No network, no SpacetimeDB: httpx.MockTransport emulates the server (SpacetimeDB 2.10 behavior).

    uv run python scripts/test_spacetime.py      # plain runner
    uv run pytest scripts/test_spacetime.py      # also works if pytest is installed
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
import threading
from datetime import datetime, timezone
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from traycer_vision import spacetime  # noqa: E402
from traycer_vision.observations import TrayObserver, _TrayTrack  # noqa: E402
from traycer_vision.schema import TrayObservation, VlmEstimate, VlmFoodEstimate  # noqa: E402
from traycer_vision.spacetime import (  # noqa: E402
    SpacetimeMirror, call_reducer, mint_token, observation_payload, read_journal, sql,
)

URL = "http://stdb.test"
REDUCER = f"{URL}/v1/database/traycer/call/upsert_observation"


def ts(sec: int) -> str:
    return datetime(2026, 1, 1, 12, 0, sec, tzinfo=timezone.utc).isoformat(timespec="milliseconds")


def mk(oid: str, sec: int = 0) -> TrayObservation:
    return TrayObservation(id=oid, tray_track_id=None, frame_id=1, bbox=[0, 0, 1, 1], foods=[], ts=ts(sec))


class Server:
    """Scriptable fake. `reducer` is a callable(request) -> Response or a (status, text) tuple."""

    def __init__(self) -> None:
        self.calls: list[httpx.Request] = []
        self.reducer: object = (200, "")
        self.start_service: object = (200, "")
        self.sql_service: list = []          # rows of [id, name]
        self.sql_obs: list[str] = []         # json strings
        self.identity_calls = 0
        self.down = False

    def __call__(self, req: httpx.Request) -> httpx.Response:
        self.calls.append(req)
        if self.down:
            raise httpx.ConnectError("down", request=req)
        path = req.url.path
        if path == "/v1/identity":
            self.identity_calls += 1
            return httpx.Response(200, json={"identity": "id", "token": f"tok{self.identity_calls}"})
        if path.endswith("/call/upsert_observation"):
            return self._resp(self.reducer, req)
        if path.endswith("/call/start_service"):
            return self._resp(self.start_service, req)
        if path.endswith("/sql"):
            q = req.content.decode()
            if "FROM service" in q:
                return httpx.Response(200, json=[_stmt(["id", "name", "is_open"], [[r[0], r[1], True] for r in self.sql_service])])
            if "FROM tray_observation" in q:
                return httpx.Response(200, json=[_stmt(["json"], [[j] for j in self.sql_obs])])
        return httpx.Response(404, text="not found")

    @staticmethod
    def _resp(spec, req):
        if callable(spec):
            return spec(req)
        status, text = spec
        return httpx.Response(status, text=text)

    def reducer_calls(self) -> list[httpx.Request]:
        return [c for c in self.calls if c.url.path.endswith("/call/upsert_observation")]


def _stmt(cols: list, rows: list) -> dict:
    els = [{"name": c if isinstance(c, dict) else {"some": c}, "algebraic_type": {"String": []}} for c in cols]
    return {"schema": {"elements": els}, "rows": rows, "total_duration_micros": 0}


class Env:
    def __init__(self, server: Server | None = None, **scfg) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        d = Path(self._tmp.name)
        self.journal = d / "journal.jsonl"
        self.server = server or Server()
        cfg = {"spacetimedb": {"url": URL, "database": "traycer", "reducer": "upsert_observation",
                               "service_name": "Lunch", "timeout_seconds": 1, "startup_budget_seconds": 1,
                               "token_file": str(d / "token"), "journal": str(self.journal), **scfg},
               "observations": {"keep": 1000}}
        self.cfg = cfg
        self.observer = TrayObserver(cfg)
        self._saved = os.environ.pop("SPACETIMEDB_TOKEN", None)
        self.mirror = SpacetimeMirror(cfg, self.observer, client=httpx.Client(transport=httpx.MockTransport(self.server)),
                                      dotenv=False)

    def lines(self, kind: str | None = None) -> list[dict]:
        if not self.journal.is_file():
            return []
        recs = [json.loads(x) for x in self.journal.read_text().splitlines() if x.strip()]
        return [r for r in recs if kind is None or r["kind"] == kind]

    def cycle(self, n: int = 1) -> list[str]:
        """Drain and send the head pending record n times, applying the worker's outcome handling."""
        m, out = self.mirror, []
        for _ in range(n):
            m._drain(block_s=0)
            head = next(iter(m._pending.items()), None)
            if head is None:
                break
            oid, (rev, pj) = head
            o = m._send(oid, rev, pj)
            out.append(o)
            if o == "ok":
                m._on_ok(oid, rev)
            elif o == "quarantine":
                m._quarantine(oid, rev, m._last_status, m._last_body)
            else:
                m._was_failing = True
        return out

    def close(self) -> None:
        if self._saved is not None:
            os.environ["SPACETIMEDB_TOKEN"] = self._saved
        self._tmp.cleanup()


def with_env(fn):
    def wrapper():
        env = Env()
        try:
            fn(env)
        finally:
            env.close()
    wrapper.__name__ = fn.__name__
    return wrapper


# -- 1. observation_payload ----------------------------------------------------


def test_observation_payload():
    o = mk("abc", 5)
    p = observation_payload(o, 3, 99, "Lunch")
    assert p["rev"] == 3 and p["service_id"] == 99 and p["service_name"] == "Lunch"
    assert p["snapshot_url"] == "/observations/abc/snapshot.jpg"
    expected = int(datetime(2026, 1, 1, 12, 0, 5, tzinfo=timezone.utc).timestamp() * 1000)
    assert p["ts_ms"] == expected, p["ts_ms"]
    assert all(type(p[k]) is int for k in ("rev", "service_id", "ts_ms"))
    for k, v in o.model_dump(mode="json").items():
        assert p[k] == v, k
    assert spacetime.ts_to_ms("garbage") == 0


# -- 2. read_journal -----------------------------------------------------------


def test_read_journal_merges_and_skips_bad_lines():
    with tempfile.TemporaryDirectory() as d:
        path = Path(d) / "j.jsonl"
        lines = [
            {"kind": "service", "id": 1, "name": "A"},
            {"kind": "obs", "id": "x", "rev": 2, "obs": {"id": "x", "v": "r2"}},
            {"kind": "obs", "id": "x", "rev": 1, "obs": {"id": "x", "v": "r1"}},
            {"kind": "obs", "id": "y", "rev": 1, "obs": {"id": "y"}},
            {"kind": "ack", "id": "x", "rev": 2},
            {"kind": "ack", "id": "x", "rev": 1},
            {"kind": "quarantine", "id": "y", "rev": 1, "status": 400, "body": "bad"},
            {"kind": "service", "id": 2, "name": "B"},
        ]
        text = "\n".join(json.dumps(r) for r in lines)
        text += "\nnot json at all\n" + '{"kind":"obs","id":"z","rev":1,"obs":{"id"'   # corrupt + truncated tail
        path.write_text(text)
        j = read_journal(path)
        assert j.records["x"][0] == 2 and json.loads(j.records["x"][1])["v"] == "r2"
        assert set(j.records) == {"x", "y"}
        assert j.acks == {"x": 2} and j.quarantined == {"y": 1}
        assert [s["id"] for s in j.services] == [1, 2]
        assert j.bad_lines == 2, j.bad_lines
        empty = read_journal(Path(d) / "missing.jsonl")
        assert not empty.records and not empty.acks and not empty.services and empty.bad_lines == 0


# -- 3. HTTP helpers -----------------------------------------------------------


def test_sql_maps_rows_and_option_names():
    def h(req):
        assert req.url.path == "/v1/database/traycer/sql"
        assert req.content == b"SELECT 1"
        return httpx.Response(200, json=[_stmt(["id", {"none": []}], [[1, "a"], [2, "b"]])])
    c = httpx.Client(transport=httpx.MockTransport(h))
    assert sql(c, URL, "traycer", "SELECT 1") == [{"id": 1, "col1": "a"}, {"id": 2, "col1": "b"}]
    c2 = httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(200, json=[])))
    assert sql(c2, URL, "traycer", "SELECT 1") == []


def test_call_reducer_body_and_auth():
    seen = {}

    def h(req):
        seen["body"], seen["auth"] = req.content, req.headers.get("authorization")
        return httpx.Response(200)
    c = httpx.Client(transport=httpx.MockTransport(h))
    r = call_reducer(c, URL, "traycer", "start_service", [5, "Lunch"], "tok")
    assert r.status_code == 200 and json.loads(seen["body"]) == [5, "Lunch"] and seen["auth"] == "Bearer tok"
    call_reducer(c, URL, "traycer", "start_service", [5, "Lunch"])
    assert seen["auth"] is None
    r = httpx.Client(transport=httpx.MockTransport(lambda q: httpx.Response(404, text="x")))
    assert call_reducer(r, URL, "traycer", "nope", []).status_code == 404   # does not raise


def test_mint_token():
    ok = httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(200, json={"identity": "i", "token": "tok"})))
    assert mint_token(ok, URL) == "tok"
    bad = httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(200, json={"identity": "i"})))
    try:
        mint_token(bad, URL)
    except RuntimeError:
        pass
    else:
        raise AssertionError("expected RuntimeError")


# -- 4. TrayObserver -----------------------------------------------------------


def test_observer_add_and_changes_fire_with_revs():
    ob = TrayObserver({"observations": {"keep": 1000}})
    order: list = []
    ob.on_emit.append(lambda o: order.append(("emit", o.id)))
    ob.on_change.append(lambda o, rev: order.append(("change", o.id, rev, o.status)))
    ob._add(mk("a"))
    assert order == [("emit", "a"), ("change", "a", 1, "pending")], order
    assert ob.rev_of("a") == 1 and ob.rev_of("zzz") == 0
    ob.set_status("a", "accepted")
    assert order[-1] == ("change", "a", 2, "accepted") and ob.rev_of("a") == 2
    est = VlmEstimate(provider="p", model="m", latency_ms=1.0, summary="s",
                      items=[VlmFoodEstimate(name="fries", leftover_fraction=0.5, confidence=0.9)])
    ob.apply_vlm("a", est)
    assert order[-1][:3] == ("change", "a", 3) and ob.rev_of("a") == 3
    assert ob.set_status("nope", "accepted") is None
    ob.on_change.append(lambda o, rev: 1 / 0)   # a failing callback must not break anything
    ob.set_status("a", "rejected")
    assert ob.rev_of("a") == 4


def test_observer_load():
    ob = TrayObserver({"observations": {"keep": 2}})
    fired: list = []
    ob.on_change.append(lambda o, r: fired.append(o.id))
    ob.on_emit.append(lambda o: fired.append(o.id))
    seq0 = ob.seq
    n = ob.load([(mk("b", 2), 1), (mk("a", 1), 1), (mk("c", 3), 5)])
    assert n == 3
    assert [o.id for o in ob.list()] == ["c", "b"]       # newest first, trimmed to keep=2
    assert ob.rev_of("c") == 5 and ob.rev_of("a") == 0   # evicted id forgets its rev
    assert fired == [] and ob.seq == seq0
    # duplicate id: higher rev kept, item replaced not duplicated
    ob.load([(mk("c", 3), 2)])
    assert ob.rev_of("c") == 5 and [o.id for o in ob.list()].count("c") == 1
    ob.load([(mk("c", 3), 9)])
    assert ob.rev_of("c") == 9


def test_observer_clear():
    ob = TrayObserver({"observations": {"keep": 10}})
    ob._add(mk("a"))
    ob._add(mk("b"))
    ob._tracks[7] = _TrayTrack(track_id=7, first_seen=0, last_seen=0, anchor=(0, 0), still_since=0,
                               bbox=[0, 0, 1, 1], emitted=True)
    seq = ob.seq
    assert ob.clear() == 2
    assert ob.list() == [] and ob.get("a") is None and len(ob) == 0
    assert 7 in ob._tracks and ob._tracks[7].emitted
    res = ob.wait_for_new(seq, 0.3)
    assert res is not None and res[0] == [] and res[1] > seq
    # a waiter blocked before clear() is woken
    out: list = []
    seq = ob.seq
    t = threading.Thread(target=lambda: out.append(ob.wait_for_new(seq, 2)))
    t.start()
    ob.clear()
    t.join(2)
    assert out and out[0] is not None and out[0][0] == []


# -- 5. drain / send / on_ok ---------------------------------------------------


@with_env
def test_drain_journals_before_http_and_acks(env: Env):
    m = env.mirror
    m.on_change(mk("a"), 1)
    assert [r['kind'] for r in env.lines()] == ['obs']  # committed before returning from callback
    m._drain(block_s=0)
    assert [r["kind"] for r in env.lines()] == ["obs"] and env.server.reducer_calls() == []
    assert env.lines("obs")[0]["rev"] == 1 and env.lines("obs")[0]["obs"]["id"] == "a"
    assert list(m._pending) == ["a"]
    assert env.cycle() == ["ok"]
    assert [r["kind"] for r in env.lines()] == ["obs", "ack"]
    assert env.lines("ack")[0]["id"] == "a" and env.lines("ack")[0]["rev"] == 1
    assert not m._pending and m.sent == 1 and m.connected and m.last_error is None
    body = json.loads(env.server.reducer_calls()[0].content)
    assert isinstance(body, list) and json.loads(body[0])["id"] == "a"
    assert env.server.reducer_calls()[0].headers["authorization"] == "Bearer tok1"
    assert env.mirror.token_file.read_text() == "tok1"


@with_env
def test_hook_attached_to_observer_end_to_end(env: Env):
    env.observer._add(mk("a"))
    env.observer.set_status("a", "accepted")
    assert env.mirror._queue.qsize() == 2
    env.mirror._drain(block_s=0)
    # the second change replaced the first in place
    assert env.mirror._pending["a"][0] == 2
    assert [r["rev"] for r in env.lines("obs")] == [1, 2]


@with_env
def test_newer_rev_replaces_pending_in_place_and_old_ack_keeps_it(env: Env):
    m = env.mirror
    m.on_change(mk("a"), 1)
    m.on_change(mk("b"), 1)
    m._drain(block_s=0)
    m.on_change(mk("a"), 2)
    m._drain(block_s=0)
    assert list(m._pending) == ["a", "b"] and m._pending["a"][0] == 2     # FIFO position kept
    m._on_ok("a", 1)                                                       # ack for the old rev
    assert m._pending["a"][0] == 2 and m._acked["a"] == 1 and m.sent == 1
    m._on_ok("a", 2)
    assert "a" not in m._pending and m.sent == 2 and m._acked["a"] == 2
    # an older rev arriving late never overwrites a newer pending one
    m.on_change(mk("b"), 3)
    m.on_change(mk("b"), 2)
    m._drain(block_s=0)
    assert m._pending["b"][0] == 3


# -- 6. response classes -------------------------------------------------------


@with_env
def test_400_quarantines(env: Env):
    env.server.reducer = (400, "bad args")
    env.mirror.on_change(mk("a"), 1)
    assert env.cycle() == ["quarantine"]
    q = env.lines("quarantine")
    assert len(q) == 1 and q[0]["id"] == "a" and q[0]["rev"] == 1 and q[0]["status"] == 400
    assert env.mirror.failed == 1 and "a" not in env.mirror._pending and env.mirror._quarantined == {"a": 1}


@with_env
def test_530_with_marker_quarantines(env: Env):
    env.server.reducer = (530, "traycer:invalid: missing id")
    env.mirror.on_change(mk("a"), 1)
    assert env.cycle() == ["quarantine"]
    assert env.mirror.failed == 1 and env.lines("quarantine")[0]["status"] == 530 and not env.mirror._pending


@with_env
def test_530_without_marker_retries_then_quarantines(env: Env):
    env.server.reducer = (530, "panicked at module")
    env.mirror.on_change(mk("a"), 1)
    assert env.cycle(3) == ["retry", "retry", "quarantine"]
    assert env.mirror.failed == 1 and not env.mirror._pending and len(env.lines("quarantine")) == 1
    assert len(env.server.reducer_calls()) == 3


@with_env
def test_404_and_402_hold(env: Env):
    for code in (404, 402):
        env.server.reducer = (code, "nope")
        env.mirror.on_change(mk(f"o{code}"), 1)
        env.mirror._drain(block_s=0)
        oid = f"o{code}"
        rev, pj = env.mirror._pending[oid]
        assert env.mirror._send(oid, rev, pj) == "hold"
        assert str(code) in (env.mirror.last_error or "") and oid in env.mirror._pending
        assert env.mirror.failed == 0
        env.mirror._pending.pop(oid)


@with_env
def test_401_refreshes_token_once_then_holds(env: Env):
    env.server.reducer = (401, "Invalid token")
    env.mirror.on_change(mk("a"), 1)
    assert env.cycle() == ["retry"]
    assert env.server.identity_calls == 2           # initial mint + one refresh
    assert env.cycle() == ["hold"]
    assert env.server.identity_calls == 2 and "a" in env.mirror._pending
    # the retry used the refreshed token
    assert env.server.reducer_calls()[1].headers["authorization"] == "Bearer tok2"


@with_env
def test_connection_error_retries_and_marks_disconnected(env: Env):
    env.mirror.connected = True
    env.server.reducer = lambda req: (_ for _ in ()).throw(httpx.ConnectError("refused", request=req))
    env.mirror.on_change(mk("a"), 1)
    assert env.cycle() == ["retry"]
    assert env.mirror.connected is False and "ConnectError" in env.mirror.last_error
    assert "a" in env.mirror._pending and env.mirror.failed == 0


@with_env
def test_5xx_retries_and_disabled_holds(env: Env):
    env.server.reducer = (503, "busy")
    env.mirror.on_change(mk("a"), 1)
    assert env.cycle() == ["retry"] and env.mirror.connected
    env.mirror.enabled = False
    assert env.mirror._send("a", 1, "{}") == "hold"


# -- 7. hydrate ----------------------------------------------------------------


def _journal_obs(oid: str, rev: int, service_id: int, sec: int, **extra) -> dict:
    p = observation_payload(mk(oid, sec), rev, service_id, "Lunch")
    p.update(extra)
    return {"kind": "obs", "id": oid, "rev": rev, "service_id": service_id, "obs": p}


@with_env
def test_hydrate_merges_database_and_journal(env: Env):
    srv = env.server
    srv.sql_service = [[555, "Dinner"]]
    srv.sql_obs = [json.dumps(observation_payload(mk("a", 1), 1, 555, "Dinner"))]
    recs = [
        _journal_obs("a", 2, 555, 1, status="accepted"),        # newer than the database, unacked
        _journal_obs("b", 1, 555, 2), {"kind": "ack", "id": "b", "rev": 1},
        _journal_obs("c", 1, 555, 3), {"kind": "quarantine", "id": "c", "rev": 1, "status": 400, "body": ""},
        _journal_obs("other", 1, 111, 4),                         # another service: skipped
    ]
    env.journal.write_text("\n".join(json.dumps(r) for r in recs) + "\n")
    n = env.mirror.hydrate()
    m = env.mirror
    assert m.service_id == 555 and m.service_name == "Dinner" and m.connected
    got = {o.id: o for o in env.observer.list()}
    assert set(got) == {"a", "b", "c"} and n == 3 and m.hydrated == 3
    assert got["a"].status == "accepted" and env.observer.rev_of("a") == 2
    assert m._pending["a"][0] == 2 and "b" not in m._pending and "c" not in m._pending
    # another service's unacked record is not shown in the observer but is still re-sent (keeps its own service_id)
    assert "other" not in got and list(m._pending) == ["a", "other"]
    assert env.observer.rev_of("b") == 1


@with_env
def test_hydrate_database_only_row_and_higher_db_rev(env: Env):
    env.server.sql_service = [[5, "Lunch"]]
    env.server.sql_obs = [json.dumps(observation_payload(mk("d", 1), 4, 5, "Lunch"))]
    env.journal.write_text(json.dumps(_journal_obs("d", 2, 5, 1)) + "\n")
    assert env.mirror.hydrate() == 1
    assert env.observer.rev_of("d") == 4          # database rev wins when higher
    assert list(env.mirror._pending) == ["d"]      # journal rev 2 is still unacked


@with_env
def test_hydrate_opens_service_when_none_open(env: Env):
    env.mirror.hydrate()
    assert env.mirror.service_id > 0
    starts = [c for c in env.server.calls if c.url.path.endswith("/call/start_service")]
    assert len(starts) == 1 and json.loads(starts[0].content) == [env.mirror.service_id, "Lunch"]
    assert env.lines("service")[0]["id"] == env.mirror.service_id


@with_env
def test_hydrate_offline_uses_journal(env: Env):
    env.server.down = True
    recs = [{"kind": "service", "id": 10, "name": "Old"}, {"kind": "service", "id": 20, "name": "Brunch"},
            _journal_obs("a", 1, 20, 1), _journal_obs("b", 3, 20, 2), {"kind": "ack", "id": "b", "rev": 3}]
    env.journal.write_text("\n".join(json.dumps(r) for r in recs) + "\n")
    t0 = __import__("time").monotonic()
    n = env.mirror.hydrate()
    assert __import__("time").monotonic() - t0 < 2
    m = env.mirror
    assert n == 2 and not m.connected and m.last_error
    assert m.service_id == 20 and m.service_name == "Brunch"
    assert list(m._pending) == ["a"]


# -- 8. start_service ----------------------------------------------------------


@with_env
def test_start_service(env: Env):
    sid = env.mirror.start_service("Dinner", drain_s=0.2)
    calls = [c for c in env.server.calls if c.url.path.endswith("/call/start_service")]
    assert len(calls) == 1 and json.loads(calls[0].content) == [sid, "Dinner"]
    assert env.mirror.service_id == sid and env.mirror.service_name == "Dinner" and env.mirror.connected
    s = env.lines("service")
    assert len(s) == 1 and s[0]["id"] == sid and s[0]["name"] == "Dinner"


@with_env
def test_start_service_failure_still_updates_locally(env: Env):
    env.server.start_service = (500, "boom")
    sid = env.mirror.start_service("Dinner", drain_s=0.2)
    assert env.mirror.service_id == sid and env.mirror.service_name == "Dinner"
    assert env.mirror.last_error and "500" in env.mirror.last_error
    assert len(env.lines("service")) == 1
    env.server.down = True
    sid2 = env.mirror.start_service("Late", drain_s=0.2)
    assert env.mirror.service_id == sid2 and "ConnectError" in env.mirror.last_error


# -- 9. resync -----------------------------------------------------------------


@with_env
def test_resync_requeues_unacked_after_outage(env: Env):
    m = env.mirror
    m.on_change(mk("a"), 1)
    m.on_change(mk("b"), 1)
    m.on_change(mk("c"), 1)
    m._drain(block_s=0)
    m._pending.pop("b")       # lost from the queue (e.g. dropped while failing)
    m._quarantined["c"] = 1
    m._pending.pop("c")
    m._was_failing = True
    m._on_ok("a", 1)
    assert list(m._pending) == ["b"] and not m._was_failing


@with_env
def test_no_resync_without_failure(env: Env):
    m = env.mirror
    m.on_change(mk("a"), 1)
    m.on_change(mk("b"), 1)
    m._drain(block_s=0)
    m._pending.pop("b")
    m._on_ok("a", 1)
    assert "b" not in m._pending


# -- 10. status / worker thread ------------------------------------------------


@with_env
def test_status_keys(env: Env):
    s = env.mirror.status()
    assert set(s) == {"enabled", "url", "database", "service_id", "service_name", "connected", "last_ok_ms",
                      "pending", "sent", "failed", "hydrated", "last_error", "snapshots"}
    env.mirror.on_change(mk("a"), 1)
    assert env.mirror.status()["pending"] == 1          # queued counts
    env.mirror._drain(block_s=0)
    assert env.mirror.status()["pending"] == 1          # pending counts, not double counted


@with_env
def test_worker_thread_sends_and_close_journals(env: Env):
    env.mirror.start()
    env.observer._add(mk("a"))
    for _ in range(40):
        if env.mirror.sent:
            break
        threading.Event().wait(0.05)
    assert env.mirror.sent == 1
    env.server.down = True
    env.observer._add(mk("b"))
    env.mirror.close(send_grace_s=1.0)
    assert {r["id"] for r in env.lines("obs")} == {"a", "b"}     # close always journals the queue
    assert [r["id"] for r in env.lines("ack")] == ["a"]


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
