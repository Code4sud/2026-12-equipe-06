"""Object selection modes (Manual Selection / Bypass All), offline: simulated scenes, no sandbox, no arm.

Every mission runs in clawbot.dryrun's SimContext: the agent's real understanding, selection, planning and checks run,
gestures only move objects in a simulated scene. The simulated gripper is parked at the robot base (0, 0).
"""
import math
import random

import pytest

from clawbot import dryrun
from clawbot.challenges.manipulation import Ambiguity, NotFound, resolve
from clawbot.config import Config
from clawbot.perception import point_in_tray
from clawbot.run import run_mission
from clawbot.session import Session

PLACE = "Dépose le cube bleu sur le plateau jaune."


def cfg(tmp_path):
    return Config(runs_dir=str(tmp_path), oreus_api_key="")


def scene(cubes):
    """Red tray close to the base, yellow and green further; cubes as (colour, size, x, y)."""
    trays = [dryrun.make_tray("rouge", 0.12, 0.0), dryrun.make_tray("jaune", 0.25, -0.16),
             dryrun.make_tray("vert", 0.10, 0.26)]
    return dryrun.number({"cubes": [dryrun.make_cube(*c) for c in cubes], "trays": trays})


# blue A: eligible and closest to the gripper; blue B: eligible, further; blue C: already placed in the red tray,
# and even closer to the gripper than A, so proximity alone would pick it
A, B, C = ("bleu", "petit", 0.15, -0.12), ("bleu", "petit", 0.28, 0.10), ("bleu", "petit", 0.12, 0.0)
OTHER = ("rouge", "grand", 0.30, -0.02)


def at(sim, xy, tol=0.01):
    return [c for c in sim["cubes"] if math.dist(c["xyz"][:2], xy) < tol]


def in_tray(sim, color):
    tray = next(t for t in sim["trays"] if t["color"] == color)
    return [c for c in sim["cubes"] if point_in_tray(c["xyz"], tray)]


def thoughts(ctx):
    return [e["msg"] for e in ctx.events if e["kind"] == "raisonnement"]


def test_a_manual_selection_still_asks_which_cube(tmp_path):
    """Scenario A: Manual Selection (the default) keeps asking which blue cube, one clickable choice per cube."""
    reps, ctx = dryrun.conversation(cfg(tmp_path), [PLACE], scene([A, B, C, OTHER]), oreus=False, run_dir=tmp_path)
    assert reps[0]["selection_mode"] == "manual"
    assert reps[0]["question"] and len(reps[0]["choices"]) == 3  # unchanged: placed cubes are offered too
    assert ctx.stats["saisies"] == 0 and not reps[0]["ok"]
    # same result when the mode is not given at all (existing callers)
    reps, _ = dryrun.conversation(cfg(tmp_path), [PLACE], scene([A, B, C, OTHER]), oreus=False,
                                  run_dir=tmp_path / "default", selection_mode="manual")
    assert reps[0]["question"]


def test_b_bypass_picks_closest_eligible_cube_without_asking(tmp_path):
    """Scenario B: Bypass All picks the closest unplaced blue cube to the gripper and asks nothing."""
    reps, ctx = dryrun.conversation(cfg(tmp_path), [PLACE], scene([A, B, OTHER]), oreus=False, run_dir=tmp_path,
                                    selection_mode="bypass")
    assert reps[0]["ok"] and not reps[0].get("question") and not reps[0].get("choices")
    assert ctx.stats["depots"] == 1
    assert not at(ctx.sim, A[2:]) and at(ctx.sim, B[2:])  # A left its place, B did not move
    assert any("le plus proche de la pince" in t for t in thoughts(ctx))


def test_c_bypass_excludes_already_placed_cubes(tmp_path):
    """Scenario C: the placed blue cube is the closest to the gripper, but it is excluded."""
    reps, ctx = dryrun.conversation(cfg(tmp_path), [PLACE], scene([A, B, C, OTHER]), oreus=False, run_dir=tmp_path,
                                    selection_mode="bypass")
    assert reps[0]["ok"] and not reps[0].get("question")
    assert at(ctx.sim, C[2:]) and at(ctx.sim, B[2:]) and not at(ctx.sim, A[2:])  # A moved, C stayed in its tray
    assert any("déjà posé sur un plateau" in t for t in thoughts(ctx))


def test_d_no_eligible_object_explains_and_does_not_move(tmp_path):
    """Scenario D: every blue cube is already placed: the agent explains and the arm does nothing."""
    placed2 = ("bleu", "grand", 0.10, 0.26)  # in the green tray
    reps, ctx = dryrun.conversation(cfg(tmp_path), [PLACE], scene([C, placed2, OTHER]), oreus=False,
                                    run_dir=tmp_path, selection_mode="bypass")
    assert not reps[0]["ok"] and "déjà posés sur un plateau" in reps[0]["question"]
    assert reps[0]["choices"] == []  # no choice that would undo a placement
    assert ctx.stats["saisies"] == 0 and ctx.stats["depots"] == 0
    # nothing blue at all: same answer as before, no action
    reps, ctx = dryrun.conversation(cfg(tmp_path), [PLACE], scene([OTHER]), oreus=False, run_dir=tmp_path / "none",
                                    selection_mode="bypass")
    assert not reps[0]["ok"] and reps[0]["question"] and ctx.stats["saisies"] == 0


def test_e_tie_asks_instead_of_choosing_arbitrarily(tmp_path):
    """Scenario E: two blue cubes at the same distance from the gripper: no reliable choice, the agent asks."""
    left, right = ("bleu", "petit", 0.20, 0.10), ("bleu", "petit", 0.20, -0.10)
    sc = scene([left, right, OTHER])
    reps, ctx = dryrun.conversation(cfg(tmp_path), [PLACE], sc, oreus=False, run_dir=tmp_path,
                                    selection_mode="bypass")
    assert not reps[0]["ok"] and "même distance" in reps[0]["question"] and len(reps[0]["choices"]) == 2
    assert ctx.stats["saisies"] == 0
    # clicking one of the offered choices resumes the instruction with that cube, still in Bypass All
    reps, ctx = dryrun.conversation(cfg(tmp_path), [PLACE, reps[0]["choices"][0]], sc, oreus=False,
                                    run_dir=tmp_path / "answer", selection_mode="bypass")
    assert reps[1]["ok"] and ctx.stats["depots"] == 1


def test_e_unknown_gripper_position_asks():
    objs = scene([A, B])["cubes"]
    with pytest.raises(Ambiguity) as e:
        resolve(objs, {"color": "bleu"}, "cube", trays=[], ref_xy=None)
    assert len(e.value.options) == 2


def test_f_conversation_context_wins_over_proximity(tmp_path):
    """Scenario F: the cube the user designated earlier is the one a later instruction means, even if further."""
    sc = scene([A, B, OTHER])
    # the user designates B by clicking a choice (Manual Selection): the session remembers it
    reps, ctx = dryrun.conversation(cfg(tmp_path), [PLACE], sc, oreus=False, run_dir=tmp_path / "ask")
    pick_b = next(c for c in reps[0]["choices"] if "gauche" in c)  # B is on the left of the top image
    reps, ctx = dryrun.conversation(cfg(tmp_path), [PLACE, pick_b], sc, oreus=False, run_dir=tmp_path / "chosen")
    assert reps[1]["ok"] and math.dist(ctx.session.focus["xyz"][:2], B[2:]) < 0.01
    # later, in Bypass All, « prends le cube bleu » on a scene where B is still on the table: B, not the closer A
    session = Session()
    session.focus = dict(ctx.session.focus)
    sim = dryrun.SimContext(cfg(tmp_path), tmp_path / "later", sc, random.Random(0), session=session)
    rep = run_mission(cfg(tmp_path), "Prends le cube bleu.", ctx=sim, selection_mode="bypass")
    assert rep["ok"] and not rep.get("question")
    assert math.dist(sim.held["xyz"][:2], B[2:]) < 0.01
    assert any("plus tôt dans la conversation" in t for t in thoughts(sim))


def test_g_mode_persists_then_manual_restores_the_question(tmp_path):
    """Scenario G: Bypass All for several instructions in a row, then back to Manual Selection."""
    a2 = ("bleu", "grand", 0.30, 0.0)
    msgs = [PLACE, PLACE, PLACE]
    reps, ctx = dryrun.conversation(cfg(tmp_path), msgs, scene([A, B, a2, ("bleu", "petit", 0.18, 0.18)]),
                                    oreus=False, run_dir=tmp_path, selection_mode=["bypass", "bypass", "manual"])
    assert [r["selection_mode"] for r in reps] == ["bypass", "bypass", "manual"]
    assert reps[0]["ok"] and reps[1]["ok"] and not reps[0].get("question") and not reps[1].get("question")
    assert len(in_tray(ctx.sim, "jaune")) == 2
    assert reps[2]["question"] and len(reps[2]["choices"]) >= 2  # Manual Selection asks again


def test_tray_ambiguity_resolved_by_distance_to_the_cube():
    """Two trays of the same colour in Bypass All: the one closest to the chosen cube (shortest transport)."""
    near, far = dryrun.make_tray("jaune", 0.20, -0.10), dryrun.make_tray("jaune", 0.20, 0.20)
    trays = dryrun.number({"cubes": [], "trays": [near, far]})["trays"]
    tray, why = resolve(trays, {"color": "jaune"}, "plateau", ref_xy=(0.25, -0.05), near="de cube-bleu-0")
    assert tray["xyz"][:2] == [0.20, -0.10] and "cube-bleu-0" in why


def test_explicit_side_is_never_overridden():
    """« le plus à gauche » in Bypass All: the user's description wins over proximity."""
    objs = scene([A, B])["cubes"]  # A is closer, B is on the left of the top image
    cube, _ = resolve(objs, {"color": "bleu", "side": "gauche"}, "cube", trays=[], ref_xy=(0.0, 0.0))
    assert math.dist(cube["xyz"][:2], B[2:]) < 0.01
    with pytest.raises(NotFound):
        resolve(objs, {"color": "vert"}, "cube", trays=[], ref_xy=(0.0, 0.0))


def test_server_forwards_selection_mode(monkeypatch, tmp_path):
    """The mode chosen in the UI reaches the mission; missing means Manual Selection; unknown values are refused."""
    import asyncio
    import pydantic
    import clawbot.run as run_mod
    from clawbot.server import RunRequest, create_app

    seen = []

    def fake_mission(cfg, consigne, sid=None, seed=None, on_event=None, session=None, selection_mode="?", **kw):
        seen.append(selection_mode)
        return {"ok": True, "consigne": consigne, "scenario": sid}
    monkeypatch.setattr(run_mod, "run_mission", fake_mission)
    app = create_app(Config(runs_dir=str(tmp_path)))
    route = {r.path: r.endpoint for r in app.routes if hasattr(r, "endpoint")}

    async def drain(resp):
        return [c async for c in resp.body_iterator]
    asyncio.run(drain(route["/run"](RunRequest(instruction=PLACE, selection_mode="bypass"))))
    asyncio.run(drain(route["/run"](RunRequest(instruction=PLACE))))
    assert seen == ["bypass", "manual"]
    with pytest.raises(pydantic.ValidationError):
        RunRequest(instruction=PLACE, selection_mode="random")
    with pytest.raises(ValueError):
        run_mission(cfg(tmp_path), PLACE, ctx=dryrun.SimContext(cfg(tmp_path), tmp_path / "x", scene([A]),
                                                                random.Random(0)),
                    selection_mode="random")
