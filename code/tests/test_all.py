"""Tests unitaires : monde symbolique, planification, sécurité et ambiguïté.

Lancement (depuis code/) : python -m pytest tests/ -v
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import pytest

from agent.world import Color, Cube, Size, Tray, Vector3, WorldState
from agent.planning.intent import parse
from agent.planning.planner import plan, PlanError, Step


def mk_world(cubes, trays):
    w = WorldState()
    for i, (color, size, x, y) in enumerate(cubes):
        cid = f"{color}-{i}"
        w.cubes[cid] = Cube(id=cid, color=Color(color), size=Size(size), pose=Vector3(x, y, 0.0))
    for color, x, y in trays:
        tid = f"plateau-{color}"
        w.trays[tid] = Tray(id=tid, color=Color(color), pose=Vector3(x, y, 0.0))
    return w


S1 = mk_world([("bleu", "petit", 0.20, -0.04), ("rouge", "petit", 0.16, 0.06)],
              [("bleu", 0.32, -0.09), ("rouge", 0.32, 0.09)])


# --- monde symbolique : relations spatiales
def test_left_of():
    a = Cube("a", Color.BLUE, Size.SMALL, Vector3(0.2, -0.1, 0))
    b = Cube("b", Color.RED, Size.SMALL, Vector3(0.2, 0.1, 0))
    assert WorldState.left_of(a, b) is True
    assert WorldState.left_of(b, a) is False


def test_nth_from_left():
    cubes = [Cube(f"c{i}", Color.BLUE, Size.SMALL, Vector3(0.2, y, 0))
             for i, y in enumerate([0.06, 0.0, -0.06])]
    assert WorldState.nth_from_left(cubes, 1) is cubes[2]
    assert WorldState.nth_from_left(cubes, 2) is cubes[1]
    assert WorldState.nth_from_left(cubes, 3) is cubes[0]
    assert WorldState.nth_from_left(cubes, 4) is None


def test_rightmost_and_nearest():
    ref = Cube("ref", Color.YELLOW, Size.SMALL, Vector3(0.24, 0.0, 0))
    near = Cube("near", Color.BLUE, Size.SMALL, Vector3(0.27, 0.04, 0))
    far = Cube("far", Color.BLUE, Size.SMALL, Vector3(0.14, -0.09, 0))
    assert WorldState.nearest_to(ref, [far, near]) is near
    assert WorldState.rightmost([far, near]) is near


# --- analyse de consigne
def test_parse_s1():
    g = parse("Dépose le cube bleu sur le plateau bleu.")
    assert g.action == "deposit"
    assert g.target.color == Color.BLUE
    assert g.destination.kind == "color" and g.destination.color == Color.BLUE


def test_parse_s2():
    g = parse("Dépose le grand cube jaune sur le plateau de droite.")
    assert g.target.color == Color.YELLOW and g.target.size == "grand"
    assert g.destination.kind == "side" and g.destination.side == "right"


def test_parse_s4():
    g = parse("Mets les grands cubes sur le plateau rouge et les petits sur le bleu.")
    assert g.destination.kind == "by-size"
    assert g.destination.large_to == Color.RED and g.destination.small_to == Color.BLUE


def test_parse_s5():
    g = parse("Prends le cube bleu situé le plus près du cube jaune.")
    assert g.action == "take" and g.target.color == Color.BLUE
    assert g.target.nearest_of == Color.YELLOW


def test_parse_s6():
    g = parse("Prends le troisième cube bleu à gauche du dernier jaune.")
    assert g.target.ordinal == 3 and g.target.from_left
    assert g.target.nearest_last


def test_parse_s7_exception():
    g = parse("Range les petits cubes par couleur, sauf le bleu le plus à droite qui va sur le plateau jaune.")
    assert g.action == "sort"
    assert g.destination.kind == "same-color"
    assert g.destination.color == Color.YELLOW
    assert g.target.exclude_rightmost_color == Color.BLUE


def test_parse_s8_rules():
    g = parse("Les grands cubes vont sur le plateau rouge, les petits sur le plateau bleu.")
    assert g.destination.kind == "by-size"
    assert g.destination.large_to == Color.RED and g.destination.small_to == Color.BLUE


# --- planification
def test_plan_s1():
    steps = plan(parse("Dépose le cube bleu sur le plateau bleu."), S1)
    kinds = [s.kind for s in steps]
    assert kinds == ["GRASP", "PLACE"]
    assert steps[0].cube_id == "bleu-0"
    assert steps[1].tray_id == "plateau-bleu"


def test_plan_s5_nearest():
    w = mk_world([("jaune", "petit", 0.24, 0.0), ("bleu", "petit", 0.27, 0.04),
                  ("bleu", "petit", 0.14, -0.09), ("bleu", "grand", 0.34, 0.10)],
                 [("jaune", 0.32, -0.09), ("bleu", 0.32, 0.09)])
    steps = plan(parse("Prends le cube bleu situé le plus près du cube jaune."), w)
    assert len(steps) == 1 and steps[0].kind == "GRASP"
    assert steps[0].cube_id == "bleu-1"   # le plus près du jaune


def test_plan_s6_ordinal():
    w = mk_world([("bleu", "petit", 0.20, -0.12), ("bleu", "petit", 0.20, -0.06),
                  ("bleu", "petit", 0.20, 0.0), ("bleu", "petit", 0.20, 0.06),
                  ("jaune", "petit", 0.30, 0.10), ("jaune", "petit", 0.34, 0.03)],
                 [("bleu", 0.32, -0.12), ("jaune", 0.32, 0.12)])
    steps = plan(parse("Prends le troisième cube bleu à gauche du dernier jaune."), w)
    assert len(steps) == 1 and steps[0].cube_id == "bleu-2"


def test_plan_ambiguity_s9():
    w = mk_world([("bleu", "grand", 0.18, -0.04), ("bleu", "petit", 0.22, 0.06)],
                 [("bleu", 0.32, -0.07)])
    goal = parse("Dépose le cube bleu sur le plateau bleu.")
    steps = plan(goal, w)
    assert steps == [] and goal.ambiguity is not None
    assert len(goal.ambiguity.candidates) == 2


def test_plan_impossible_missing_tray():
    w = mk_world([("jaune", "petit", 0.20, 0.0)], [("bleu", 0.32, 0.09)])
    with pytest.raises(PlanError):
        plan(parse("Dépose le cube jaune sur le plateau jaune."), w)


# --- sécurité : hors limites du bras
def test_config_clamp():
    from agent.config import AgentConfig
    cfg = AgentConfig()
    assert cfg.clamp_to_limits(0.2, 0.05, 0.1) == (0.2, 0.05, 0.1)
    assert cfg.clamp_to_limits(0.6, 0.05, 0.1) is None      # hors volume x
    assert cfg.clamp_to_limits(0.2, 0.25, 0.1) is None      # hors volume y
    clamped = cfg.clamp_to_limits(0.2, 0.05, 0.6)
    assert clamped[2] == cfg.limits.z_max                   # z borné, pas refusé


def test_config_load_roundtrip(tmp_path):
    from agent.config import AgentConfig, load_config
    p = tmp_path / "cfg.json"
    p.write_text('{"base_url": "http://1.2.3.4:9000", "max_replans": 5}', encoding="utf-8")
    cfg = load_config(str(p))
    assert cfg.base_url == "http://1.2.3.4:9000" and cfg.max_replans == 5
