"""Clarification cards and action-plan states, offline: simulated scenes (clawbot.dryrun), no sandbox, no arm.

The agent's real understanding, selection, planning and checks run; gestures only move objects in a simulated scene.
"""
import math
import random

import pytest

from clawbot import dryrun
from clawbot.challenges.manipulation import Ambiguity
from clawbot.config import Config
from clawbot.perception import point_in_tray
from clawbot.run import close_steps, run_mission, selection_kind
from clawbot.session import Session

NO_NOISE = dryrun.Noise(pick_fail=0, drop_sigma=0, knock=0, slip=0)


def cfg(tmp_path):
    return Config(runs_dir=str(tmp_path), oreus_api_key="")


def scene(cubes):
    trays = [dryrun.make_tray("rouge", 0.12, 0.0), dryrun.make_tray("jaune", 0.25, -0.16),
             dryrun.make_tray("vert", 0.10, 0.26)]
    return dryrun.number({"cubes": [dryrun.make_cube(*c) for c in cubes], "trays": trays})


THREE_BLUE = [("bleu", "petit", 0.15, -0.05), ("bleu", "petit", 0.28, 0.10), ("bleu", "grand", 0.20, 0.18),
              ("rouge", "grand", 0.30, -0.02)]


class Talk:
    """One conversation (one session) on one simulated scene: each message is a mission, as with the server."""

    def __init__(self, tmp_path, cubes, mode="manual"):
        self.cfg, self.tmp, self.mode = cfg(tmp_path), tmp_path, mode
        self.sim, self.session, self.rng, self.n = scene(cubes), Session(), random.Random(0), 0
        self.ctx = None

    def say(self, text, selection=None):
        self.n += 1
        self.events = []
        self.ctx = dryrun.SimContext(self.cfg, self.tmp / f"{self.n:02d}", self.sim, self.rng, NO_NOISE,
                                     on_event=self.events.append, session=self.session)
        report = run_mission(self.cfg, text, ctx=self.ctx, selection_mode=self.mode, selection=selection)
        self.sim = self.ctx.sim
        return report

    def steps(self):
        return [e["steps"] for e in self.events if "steps" in e]

    def in_tray(self, color):
        tray = next(t for t in self.sim["trays"] if t["color"] == color)
        return [c for c in self.sim["cubes"] if point_in_tray(c["xyz"], tray)]


def test_single_selection_cards_carry_real_ids_and_resume_with_the_chosen_object(tmp_path):
    talk = Talk(tmp_path, THREE_BLUE)
    first = talk.say("Dépose le cube bleu sur le plateau jaune.")
    assert first["question"] and not first["ok"]
    cards, kind = first["options"], first["selection"]
    assert kind == {"mode": "single", "min": 1, "max": 1, "required": True}  # « le cube » : one object
    ids = {c["id"] for c in talk.sim["cubes"] if c["color"] == "bleu"}
    assert {c["id"] for c in cards} == ids  # the perceived objects themselves, by their real identifiers
    for c in cards:
        assert c["label"] and c["kind"] == "cube" and c["color"] == "bleu" and c["description"] and len(c["xyz"]) == 2
    assert len({c["label"] for c in cards}) == len(cards)  # each card tells its object apart
    # the plan stops at the question: current step interrupted, nothing marked as failed
    last = talk.steps()[-1]
    assert [s["state"] for s in last] == ["done", "done", "interrupted"]
    assert last[-1]["detail"] == "En attente de votre réponse"

    chosen = next(c for c in cards if c["size"] == "grand")
    target = next(c for c in talk.sim["cubes"] if c["id"] == chosen["id"])
    xy = list(target["xyz"][:2])
    second = talk.say(chosen["label"], selection=[chosen["id"]])
    assert second["ok"] and not second.get("question")
    moved = talk.in_tray("jaune")
    assert len(moved) == 1 and moved[0]["size"] == "grand"  # the chosen cube, not another blue one
    assert all(math.dist(c["xyz"][:2], xy) > 0.03 for c in talk.sim["cubes"] if c["size"] == "grand" and c["color"] == "bleu")
    final = talk.steps()[-1]
    assert final[0]["label"] == "Reprendre la consigne avec votre choix"  # the instruction is not read again
    assert all(s["state"] in ("done", "skipped") for s in final)
    assert any("Vous avez choisi" in e["msg"] for e in talk.events if e["kind"] == "raisonnement")


def test_multiple_selection_for_a_plural_instruction_moves_only_the_chosen_objects(tmp_path):
    talk = Talk(tmp_path, THREE_BLUE)
    first = talk.say("Dépose deux cubes bleus sur le plateau jaune.")
    assert first["question"]
    assert first["selection"] == {"mode": "multiple", "min": 1, "max": 2, "required": True}
    assert "lesquels dois-je utiliser ? (jusqu'à 2)" in first["question"]
    small = [c["id"] for c in first["options"] if c["size"] == "petit"]
    assert len(small) == 2
    second = talk.say("Les deux petits", selection=small)
    assert second["ok"], second.get("cause")
    placed = talk.in_tray("jaune")
    assert sorted(c["size"] for c in placed) == ["petit", "petit"]
    assert not any(c["size"] == "grand" and c["color"] == "bleu" for c in placed)  # the large one stays


def test_selection_rejected_when_it_does_not_match_the_question(tmp_path):
    talk = Talk(tmp_path, THREE_BLUE)
    first = talk.say("Dépose le cube bleu sur le plateau jaune.")
    ids = [c["id"] for c in first["options"]]
    again = talk.say("deux à la fois", selection=ids[:2])  # single selection: two ids are refused, nothing moves
    assert again["question"] and not talk.in_tray("jaune")
    fresh = Talk(tmp_path / "x", THREE_BLUE)
    nothing = fresh.say("Le cube", selection=["cube-bleu-9"])  # no pending question at all
    assert nothing["question"] and not fresh.in_tray("jaune")


def test_no_matching_object_is_explained_and_visible_objects_offered(tmp_path):
    talk = Talk(tmp_path, THREE_BLUE)
    rep = talk.say("Dépose le cube vert sur le plateau jaune.")
    assert rep["question"].startswith("Je ne vois pas le cube vert sur la table")
    assert len(rep["options"]) == len(talk.sim["cubes"]) and rep["selection"]["mode"] == "single"
    assert not talk.in_tray("jaune")


def test_unambiguous_object_goes_ahead_without_asking(tmp_path):
    talk = Talk(tmp_path, THREE_BLUE)
    rep = talk.say("Dépose le cube rouge sur le plateau jaune.")
    assert rep["ok"] and not rep.get("question") and not rep.get("options")


def test_selection_kind_follows_the_instruction_and_the_action():
    place = {"action": "place", "cube": {}, "tray": {"color": "jaune"}}
    assert selection_kind("Dépose le cube bleu sur le plateau jaune", place, "cube", 3)["mode"] == "single"
    assert selection_kind("Dépose des cubes sur le plateau jaune", place, "cube", 3) == \
        {"mode": "multiple", "min": 1, "max": 3, "required": True}
    assert selection_kind("Mets trois cubes sur le plateau jaune", place, "cube", 2)["max"] == 2
    # a destination, « prends » and a single candidate are always a single choice
    assert selection_kind("Dépose des cubes sur les plateaux", place, "tray", 3)["mode"] == "single"
    assert selection_kind("Prends deux cubes", {"action": "take", "cube": {}}, "cube", 3)["mode"] == "single"
    assert selection_kind("Dépose des cubes sur le plateau jaune", place, "cube", 1)["mode"] == "single"


def test_close_steps_gives_every_open_step_a_true_final_state():
    def plan():
        return [{"label": "a", "state": "done"}, {"label": "b", "state": "doing"}, {"label": "c", "state": "todo"}]
    ok = plan()
    close_steps(ok, {"ok": True})
    assert [s["state"] for s in ok] == ["done", "done", "skipped"]
    asked = plan()
    close_steps(asked, {"ok": False, "question": "lequel ?"})
    assert [s["state"] for s in asked] == ["done", "interrupted", "cancelled"]
    failed = plan()
    close_steps(failed, {"ok": False, "cause": "le cube a glissé de la pince"})
    assert [s["state"] for s in failed] == ["done", "failed", "cancelled"]
    assert failed[1]["detail"] == "Le cube a glissé de la pince"


def test_failed_grasp_marks_the_step_failed_with_its_cause(tmp_path):
    talk = Talk(tmp_path, [("rouge", "grand", 0.30, -0.02)])
    events = []  # same scene and session, with a gripper that never holds anything
    ctx = dryrun.SimContext(talk.cfg, tmp_path / "f", talk.sim, random.Random(0),
                            dryrun.Noise(pick_fail=1.0, drop_sigma=0, knock=0, slip=0), on_event=events.append,
                            session=talk.session)
    rep = run_mission(talk.cfg, "Dépose le cube rouge sur le plateau jaune.", ctx=ctx)
    assert not rep["ok"]
    last = [e["steps"] for e in events if "steps" in e][-1]
    failed = [s for s in last if s["state"] == "failed"]
    assert len(failed) == 1 and failed[0]["detail"]
    assert all(s["state"] == "cancelled" for s in last[last.index(failed[0]) + 1:])


def test_ambiguity_is_raised_not_guessed(tmp_path):
    from clawbot.challenges.manipulation import select
    objs = scene(THREE_BLUE)["cubes"]
    with pytest.raises(Ambiguity) as e:
        select(objs, {"color": "bleu"}, "cube")
    assert len(e.value.candidates) == 3 and all(o["id"] for o, _ in e.value.candidates)
    pinned = {"color": "bleu", "size": "petit", "at": objs[1]["xyz"][:2]}
    assert select(objs, pinned, "cube") is objs[1]
