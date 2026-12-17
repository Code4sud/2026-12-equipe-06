"""Immediate cancellation of a ClawBot execution, offline: simulated scenes and mocked HTTP, never the real arm.

The real chain runs (server queue, run_mission, Context, RobotAPI, Robot); only the arm's gestures are replaced, by
clawbot.dryrun's SimContext or by a mocked requests session. A fake `solve` stands in for the planner so that a
command can have exactly the 14 steps of the brief.
"""
import asyncio
import json
import threading
import time

import pytest
import requests

import clawbot.challenges as challenges
from clawbot import api as api_mod
from clawbot import dryrun
from clawbot.cancel import Cancelled, CancelToken
from clawbot.config import Config
from clawbot.run import Context, run_mission
from clawbot.server import Execution, RunRequest, create_app

TIDY = "Range la zone de travail"  # an arm mission once understood (no Oreus key: keyword rules)
LABELS = [f"Étape {i}" for i in range(1, 15)]


def cfg(tmp_path):
    return Config(runs_dir=str(tmp_path), oreus_api_key="")


class Plan:
    """A fake planner: 14 steps, each one records that it started; `slow` steps wait (interruptibly) for `hold`."""

    def __init__(self, slow=("Étape 2",), hold=5.0, uninterruptible=None):
        self.started: list[str] = []
        self.reached = {label: threading.Event() for label in LABELS}
        self.slow, self.hold = set(slow), hold
        self.uninterruptible = uninterruptible  # an Event a step waits on WITHOUT the token (a request already sent)
        self.calls = 0

    def __call__(self, ctx, goal, scene):
        self.calls += 1
        ctx.plan_steps(*LABELS)
        for label in LABELS:
            ctx.step(label)
            self.started.append(label)
            self.reached[label].set()
            if label in self.slow:
                if self.uninterruptible is not None:
                    self.uninterruptible.wait(5)  # e.g. a sandbox request blocked in the network: not interruptible
                else:
                    ctx.cancel.sleep(self.hold)
        return {"ok": True, "moved": 0, "checks": []}


def sim_ctx(tmp_path, cancel, pace=0.0):
    scene = dryrun.random_scene(__import__("random").Random(1))
    return dryrun.SimContext(cfg(tmp_path), tmp_path, scene, __import__("random").Random(1), cancel=cancel, pace=pace)


def in_thread(fn, *args, **kw):
    out = {}

    def run():
        try:
            out["value"] = fn(*args, **kw)
        except BaseException as e:  # noqa: BLE001 - the test inspects Cancelled too
            out["error"] = e
    t = threading.Thread(target=run, daemon=True)
    t.start()
    return t, out


# ---------------------------------------------------------------- run_mission: the execution chain itself


def test_1_2_9_stop_at_step_2_of_14_runs_none_of_the_remaining_steps(monkeypatch, tmp_path):
    plan = Plan()
    monkeypatch.setattr(challenges, "solve", plan)
    token = CancelToken()
    ctx = sim_ctx(tmp_path, token)
    t, out = in_thread(run_mission, cfg(tmp_path), TIDY, ctx=ctx)
    assert plan.reached["Étape 2"].wait(5)
    t0 = time.monotonic()
    assert token.cancel() is True
    t.join(2)
    assert not t.is_alive() and time.monotonic() - t0 < 1.0  # immediate, not at the end of step 2's 5 s
    report = out["value"]
    assert report["cancelled"] and not report["ok"]  # final status: stopped, never success
    assert "arrêtée" in report["cause"]
    assert plan.started == ["Étape 1", "Étape 2"]  # steps 3 to 14 never started
    states = {s["label"]: s["state"] for s in report["steps"]}
    assert states["Étape 1"] == "done"  # history of what was done is kept
    assert states["Étape 2"] == "interrupted"
    assert all(states[f"Étape {i}"] == "cancelled" for i in range(3, 15))  # clearly "not executed"
    assert not any(s["state"] in ("doing", "todo", "skipped") for s in report["steps"])
    assert "ARRÊTÉE" in (tmp_path / "report.md").read_text(encoding="utf-8")


def test_3_stop_during_a_subtask_interrupts_a_simulated_gesture(tmp_path):
    """A gesture (sub-task of a step) waiting on the arm stops at once, and the next step is refused."""
    token = CancelToken()
    ctx = sim_ctx(tmp_path, token, pace=10.0)
    cube = ctx.sim["cubes"][0]
    t, out = in_thread(ctx.pick, cube)
    time.sleep(0.1)
    t0 = time.monotonic()
    token.cancel()
    t.join(2)
    assert not t.is_alive() and time.monotonic() - t0 < 1.0
    assert isinstance(out.get("error"), Cancelled)
    assert ctx.held is None  # the gesture did not complete after the stop
    with pytest.raises(Cancelled):
        ctx.step("Déposer le cube")


def test_cancelled_is_not_swallowed_by_the_agent_s_broad_except():
    """`except Exception` blocks (a failed grasp moves to the next cube) must not catch a stop and carry on."""
    assert not issubclass(Cancelled, Exception)
    token = CancelToken()
    token.cancel()
    with pytest.raises(Cancelled):
        try:
            token.check()
        except Exception:  # noqa: BLE001
            pytest.fail("a stop was caught as an ordinary error")


def test_cancel_before_start_never_touches_the_scene(monkeypatch, tmp_path):
    plan = Plan()
    monkeypatch.setattr(challenges, "solve", plan)
    token = CancelToken()
    token.cancel()
    ctx = sim_ctx(tmp_path, token)
    report = run_mission(cfg(tmp_path), TIDY, ctx=ctx)
    assert report["cancelled"] and plan.calls == 0 and ctx.stats["perceptions"] == 0


# ---------------------------------------------------------------- RobotAPI: network waits, in-flight requests, the arm


class Ok:
    status_code, ok, text = 200, True, '{"success": true}'
    headers = {}

    def json(self):
        return {"success": True}


def test_4_stop_during_a_network_wait(monkeypatch, tmp_path):
    """The sandbox is unreachable and the client waits it out (up to 180 s): the stop ends the wait at once."""
    token = CancelToken()
    client = api_mod.RobotAPI("http://sandbox", net_patience=1e9, cancel=token)
    sent = []

    def down(*a, **k):
        sent.append(time.monotonic())
        raise requests.ConnectionError("coupure")
    monkeypatch.setattr(client.http, "request", down)
    t, out = in_thread(client.top_rgb)
    time.sleep(0.2)  # first attempt failed, now in its 10 s wait
    t0 = time.monotonic()
    token.cancel()
    t.join(2)
    assert not t.is_alive() and time.monotonic() - t0 < 1.0
    assert isinstance(out.get("error"), Cancelled)
    assert len(sent) == 1  # no new attempt after the stop


def test_5_8_10_in_flight_move_gets_the_sandbox_stop_and_its_late_answer_is_ignored(monkeypatch, tmp_path):
    """A joint move is in flight when the operator stops: /move/stop goes out at once on its own connection, the
    move's late answer is never used, and nothing else is sent (no settle polling, no park, no gripper)."""
    token = CancelToken()
    ctx = Context(cfg(tmp_path), tmp_path, cancel=token)
    ctx.robot.joints_known = dict(ctx.cfg.park_joints)
    release, sent, stops = threading.Event(), [], []

    def blocked(method, url, **k):
        sent.append((method, url.removeprefix("http://paiper-sandox.tail21cccc.ts.net:3013")))
        release.wait(5)  # the arm moves; the HTTP answer comes when the motion ends
        return Ok()
    monkeypatch.setattr(ctx.api.http, "request", blocked)
    monkeypatch.setattr(api_mod.requests, "post", lambda url, timeout: stops.append(url) or Ok())
    t, out = in_thread(ctx.robot.joints, shoulder_pan=10.0)
    time.sleep(0.1)
    token.cancel()
    assert stops and stops[0].endswith("/move/stop")  # sent while the move request is still blocked
    assert token.halt == [{"stop_sent": True, "stop_ok": True, "status": 200}]
    release.set()  # late answer of the move
    t.join(2)
    assert isinstance(out.get("error"), Cancelled)
    assert sent == [("POST", "/move/joints/manipulator")]  # nothing after the stop
    log = [json.loads(l) for l in (tmp_path / "api.jsonl").read_text(encoding="utf-8").splitlines()]
    assert any(e["path"] == "/move/stop" and e.get("reason") == "annulation" for e in log)


def test_no_arm_stop_when_no_motion_was_commanded(monkeypatch, tmp_path):
    """Stopped while Oreus was reading the instruction: the arm never got an order, so no /move/stop is sent."""
    stops = []
    monkeypatch.setattr(api_mod.requests, "post", lambda url, timeout: stops.append(url) or Ok())
    token = CancelToken()
    Context(cfg(tmp_path), tmp_path, cancel=token)
    token.cancel()
    assert stops == [] and token.halt == [{"stop_sent": False, "detail": "aucun mouvement du bras n'avait été commandé"}]


def test_failed_arm_stop_is_reported_not_hidden(monkeypatch, tmp_path):
    def down(url, timeout):
        raise requests.ConnectionError("injoignable")
    monkeypatch.setattr(api_mod.requests, "post", down)
    token = CancelToken()
    ctx = Context(cfg(tmp_path), tmp_path, cancel=token)
    ctx.api.motion_sent = True
    token.cancel()
    assert token.halt[0]["stop_sent"] and token.halt[0]["stop_ok"] is False
    from clawbot.server import stopped_summary
    text = stopped_summary({"cancelled": True, "steps": [], "arret_bras": token.halt})
    assert "n'a pas été confirmé" in text and "réussi" not in text


def test_settle_wait_stops_at_once(monkeypatch, tmp_path):
    """Robot.wait_settled polls the arm for up to 30 s: the stop ends it without another request."""
    token = CancelToken()
    ctx = Context(cfg(tmp_path), tmp_path, cancel=token)
    state = {"status": {"connected": True}, "joints": {"data": {j: 0.0 for j in (*api_mod.JOINTS, "gripper")}},
             "move": {"data": {"planning": True, "executing": True}}}
    polls = []
    monkeypatch.setattr(ctx.api, "state", lambda: polls.append(1) or state)
    t, out = in_thread(ctx.robot.wait_settled)
    time.sleep(0.2)
    token.cancel()
    t.join(1)
    n = len(polls)
    time.sleep(0.4)
    assert not t.is_alive() and isinstance(out.get("error"), Cancelled) and len(polls) == n


# ---------------------------------------------------------------- server: run ids, queue, races, stream


class Stream:
    """Reads a /run NDJSON stream in a thread, line by line, as the UI does."""

    def __init__(self, resp):
        self.lines: list[dict] = []
        self.closed = threading.Event()

        async def read():
            async for chunk in resp.body_iterator:
                text = chunk if isinstance(chunk, str) else chunk.decode()
                self.lines += [json.loads(line) for line in text.splitlines() if line.strip()]
            self.closed.set()
        threading.Thread(target=lambda: asyncio.run(read()), daemon=True).start()

    def run_id(self, timeout=5):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if self.lines:
                return self.lines[0]["run_id"]
            time.sleep(0.01)
        raise AssertionError("no status line")

    def result(self, timeout=5):
        assert self.closed.wait(timeout), "stream still open"
        assert self.lines[-1]["type"] == "result"
        return self.lines[-1]

    def statuses(self):
        return [line["status"] for line in self.lines if line["type"] == "status"]


@pytest.fixture
def server(monkeypatch, tmp_path):
    def make(plan, cancel_wait=2.0):
        monkeypatch.setattr(challenges, "solve", plan)
        app = create_app(cfg(tmp_path), dry_run=True, cancel_wait=cancel_wait)
        return {r.path: r.endpoint for r in app.routes if hasattr(r, "endpoint")}
    return make


def test_server_stop_5_6_7_9_11(server):
    plan = Plan()
    route = server(plan)
    run, cancel = route["/run"], route["/runs/{run_id}/cancel"]

    s1 = Stream(run(RunRequest(instruction=TIDY)))
    rid = s1.run_id()
    assert plan.reached["Étape 2"].wait(5)
    out = cancel(rid)
    assert out == {"run_id": rid, "status": "cancelled", "arm": {"stop_sent": False,
                                                                 "detail": "aucun mouvement du bras n'avait été commandé"}}
    res = s1.result()
    assert res["status"] == "cancelled" and res["run_id"] == rid and not res["ok"]
    assert res["verification"].startswith("Commande arrêtée à votre demande")
    assert "réussi" not in res["verification"].lower()
    assert s1.statuses() == ["pending", "running", "cancelling"]
    last_steps = [l["entry"]["steps"] for l in s1.lines if l["type"] == "log" and l["entry"]["event"] == "steps"][-1]
    assert [s["state"] for s in last_steps if s["label"].startswith("Étape")] == \
        ["done", "interrupted"] + ["cancelled"] * 12
    assert plan.started == ["Étape 1", "Étape 2"]

    # 5. repeated clicks: idempotent, nothing restarted
    assert cancel(rid) == {"run_id": rid, "status": "cancelled", "already": True,
                           "arm": {"stop_sent": False, "detail": "aucun mouvement du bras n'avait été commandé"}}
    time.sleep(0.2)
    assert plan.calls == 1 and route["/health"]()["busy"] is False

    # 7. a new command after the stop runs normally, with its own id
    plan.slow = set()
    s2 = Stream(run(RunRequest(instruction=TIDY)))
    res2 = s2.result()
    assert res2["status"] == "completed" and res2["ok"] and res2["run_id"] != rid
    assert plan.started[2:] == LABELS

    # 6. stopping a command that has just finished changes nothing and says so
    assert cancel(res2["run_id"]) == {"run_id": res2["run_id"], "status": "completed", "already": True}

    with pytest.raises(Exception) as e:  # unknown id: 404, nothing else is touched
        cancel("inconnu")
    assert getattr(e.value, "status_code", None) == 404


def test_server_stop_one_execution_does_not_touch_another_11(server):
    """Two commands: the first runs, the second waits its turn. Stopping the queued one never starts it and leaves
    the running one alone; stopping the running one does not cancel a later one."""
    plan = Plan(hold=0.6)
    route = server(plan)
    run, cancel = route["/run"], route["/runs/{run_id}/cancel"]
    first = Stream(run(RunRequest(instruction=TIDY)))
    rid1 = first.run_id()
    assert plan.reached["Étape 2"].wait(5)
    second = Stream(run(RunRequest(instruction=TIDY)))
    rid2 = second.run_id()
    assert cancel(rid2)["status"] == "cancelled"  # queued: removed at once, the arm never sees it
    assert second.result()["status"] == "cancelled" and second.statuses() == ["pending"]
    res1 = first.result()
    assert res1["status"] == "completed" and res1["ok"]  # untouched by the other stop
    time.sleep(0.2)
    assert plan.calls == 1  # the cancelled one never ran

    # the reverse: stopping the running one leaves the queued one to run
    plan.started.clear()
    for e in plan.reached.values():
        e.clear()
    a = Stream(run(RunRequest(instruction=TIDY)))
    assert plan.reached["Étape 2"].wait(5)
    b = Stream(run(RunRequest(instruction=TIDY)))
    assert cancel(a.run_id())["status"] == "cancelled"
    assert a.result()["status"] == "cancelled"
    assert b.result(10)["status"] == "completed"


def test_server_late_answer_never_restarts_a_cancelled_command_8_10(server):
    """Step 2 is blocked in a request that cannot be interrupted. The stop reports « cancelling » (the truth), the
    late answer arrives, and the command still ends « cancelled » without starting step 3."""
    late = threading.Event()
    plan = Plan(uninterruptible=late)
    route = server(plan, cancel_wait=0.2)
    s = Stream(route["/run"](RunRequest(instruction=TIDY)))
    rid = s.run_id()
    assert plan.reached["Étape 2"].wait(5)
    assert route["/runs/{run_id}/cancel"](rid)["status"] == "cancelling"  # not claimed stopped while it isn't
    assert route["/health"]()["busy"] is True
    late.set()  # the late answer
    res = s.result()
    assert res["status"] == "cancelled" and plan.started == ["Étape 1", "Étape 2"]
    time.sleep(0.2)
    assert route["/health"]()["busy"] is False


def test_execution_ignores_events_after_its_end():
    exe = Execution()
    assert exe.emit({"type": "log"})
    assert exe.finish("cancelled", {"ok": False})
    assert not exe.emit({"type": "log", "entry": "late"})  # a late callback writes nothing
    assert not exe.finish("completed", {"ok": True})  # and cannot turn a stopped command into a success
    items = []
    while (item := exe.q.get_nowait()) is not None:
        items.append(item)
    assert [i["type"] for i in items] == ["log", "result"] and items[-1]["status"] == "cancelled"
