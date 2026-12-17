"""Sorting status for the statistics panel (clawbot/sorting.py), offline: simulated scenes, no sandbox, no arm."""
import random

from clawbot import dryrun
from clawbot.config import Config
from clawbot.run import run_mission
from clawbot.server import to_entry
from clawbot.session import Session
from clawbot.sorting import snapshot

NO_NOISE = dryrun.Noise(pick_fail=0, drop_sigma=0, knock=0, slip=0)
RED, BLUE = (0.12, 0.0), (0.25, -0.16)  # tray centres


def scene(cubes, trays=(("rouge", *RED), ("bleu", *BLUE))):
    sc = {"cubes": [], "trays": [dryrun.make_tray(*t) for t in trays]}
    for c in cubes:
        color, size, x, y, *shape = c
        cube = dryrun.make_cube(color, size, x, y)
        if shape:
            cube["shape"] = shape[0]
        sc["cubes"].append(cube)
    return dryrun.number(sc)


def statuses(snap):
    return sorted((o["color"], o["status"]) for o in snap["objects"])


def test_empty_scene_has_no_objects_and_keeps_its_trays():
    snap = snapshot(scene([]))
    assert snap["objects"] == []
    assert sorted(t["color"] for t in snap["trays"]) == ["bleu", "rouge"]
    assert snapshot({"cubes": [], "trays": []}) == {"objects": [], "trays": []}
    assert snapshot({}) == {"objects": [], "trays": []}  # missing keys: no crash


def test_same_colour_tray_is_sorted_other_colour_misplaced_table_pending():
    snap = snapshot(scene([("bleu", "petit", *BLUE), ("rouge", "grand", *RED),
                           ("bleu", "grand", *RED), ("rouge", "petit", 0.30, 0.20, "boule")]))
    by_id = {o["id"]: o for o in snap["objects"]}
    assert statuses(snap) == [("bleu", "misplaced"), ("bleu", "sorted"), ("rouge", "pending"), ("rouge", "sorted")]
    ball = next(o for o in by_id.values() if o["shape"] == "boule")
    assert ball["tray"] is None and ball["status"] == "pending"
    misplaced = next(o for o in by_id.values() if o["status"] == "misplaced")
    assert misplaced["tray"].startswith("plateau-rouge")


def test_object_without_a_tray_of_its_colour_is_excluded_not_pending():
    snap = snapshot(scene([("vert", "petit", 0.30, 0.20), ("vert", "petit", *RED)]))
    assert statuses(snap) == [("vert", "excluded"), ("vert", "excluded")]
    assert {o["tray"] for o in snap["objects"]} == {None, "plateau-rouge-0"}  # still reported as on a tray


def test_announced_rules_come_first_then_the_default_colour_rule():
    sc = scene([("bleu", "grand", *RED), ("bleu", "petit", *RED)])
    rules = [{"cube": {"size": "grand"}, "tray": {"color": "rouge"}}]  # « les grands cubes vont sur le plateau rouge »
    assert sorted(o["size"] + ":" + o["status"] for o in snapshot(sc, rules)["objects"]) == \
        ["grand:sorted", "petit:misplaced"]
    keep = [{"cube": {"size": "petit"}, "tray": {"color": "keep"}}]  # « laisse les petits »
    assert sorted(o["size"] + ":" + o["status"] for o in snapshot(sc, keep)["objects"]) == \
        ["grand:misplaced", "petit:excluded"]


def test_either_tray_of_the_right_colour_counts():
    sc = scene([("bleu", "petit", *BLUE), ("bleu", "petit", *RED)],
               trays=(("bleu", *RED), ("bleu", *BLUE)))
    assert statuses(snapshot(sc)) == [("bleu", "sorted"), ("bleu", "sorted")]


def test_object_without_position_is_pending():
    sc = scene([("bleu", "petit", *BLUE)])
    del sc["cubes"][0]["xyz"]
    assert statuses(snapshot(sc)) == [("bleu", "pending")]


def test_snapshot_follows_a_moved_object():
    sc = scene([("bleu", "petit", 0.30, 0.20)])
    assert statuses(snapshot(sc)) == [("bleu", "pending")]
    sc["cubes"][0]["xyz"] = [*RED, 0.005]
    assert statuses(snapshot(sc)) == [("bleu", "misplaced")]
    sc["cubes"][0]["xyz"] = [*BLUE, 0.005]
    assert statuses(snapshot(sc)) == [("bleu", "sorted")]


def test_perception_entries_carry_the_snapshot_through_a_simulated_mission(tmp_path):
    """A whole tidy-up in the simulator: the first perception has everything pending, the final check all sorted."""
    sim = scene([("bleu", "petit", 0.30, 0.20), ("rouge", "grand", 0.15, 0.20), ("bleu", "grand", *RED)])
    events = []
    ctx = dryrun.SimContext(Config(runs_dir=str(tmp_path), oreus_api_key=""), tmp_path, sim, random.Random(0),
                            NO_NOISE, on_event=events.append, session=Session())
    report = run_mission(ctx.cfg, "Range les cubes sur le plateau de leur couleur", ctx=ctx)
    assert report["ok"]
    entries = [to_entry(e) for e in events]
    snaps = [e["scene"] for e in entries if "scene" in e]
    assert all(e["event"] == "perception" for e in entries if "scene" in e)
    assert len(snaps) >= 2
    assert statuses(snaps[0]) == [("bleu", "misplaced"), ("bleu", "pending"), ("rouge", "pending")]
    assert statuses(snaps[-1]) == [("bleu", "sorted"), ("bleu", "sorted"), ("rouge", "sorted")]
    assert [o["id"] for o in snaps[-1]["objects"]] == [c["id"] for c in ctx.sim["cubes"]]  # same ids as the JSON
