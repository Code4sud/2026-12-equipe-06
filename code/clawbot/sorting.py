"""Sorting status of a perceived scene, for the statistics panel (code/ui/src/lib/scene.ts).

Reuses the agent's own matching rules (challenges/tri.py): each object follows the first rule that designates it, the
operator's announced rules first, then the default « tray of the object's colour » (autonomie.DEFAULT). An object
counts as on a tray with the same test as the final check (tri.evaluate): its centre inside the tray (point_in_tray).

Nothing is detected again here: the input is the scene detect() already produced for the agent, and the agent's
inputs are left untouched. The snapshot only adds what the UI needs, so the NDJSON stream stays small.
"""
from __future__ import annotations

from .challenges import tri
from .challenges.autonomie import DEFAULT
from .challenges.manipulation import fits
from .perception import point_in_tray

# sorted: on a tray its rule designates; misplaced: on another tray; pending: on no tray yet;
# excluded: no rule applies to it (a « leave it » rule) or no perceived tray matches its rule, so it cannot be sorted
STATUSES = ("sorted", "misplaced", "pending", "excluded")


def _tray_of(obj: dict, trays: list[dict]) -> dict | None:
    """The tray the object lies on, if any (centre inside the tray, as the final check measures it)."""
    if not obj.get("xyz"):
        return None
    return next((t for t in trays if t.get("corners_xy") and point_in_tray(obj["xyz"], t)), None)


def status_of(obj: dict, on: dict | None, rules: list[dict], scene: dict) -> str:
    rule = tri.rule_of(obj, rules, scene["cubes"])
    if rule is None or rule["tray"].get("color") == tri.KEEP:
        return "excluded"
    spec = tri.target_spec(obj, rule)
    # every tray the rule accepts: with two trays of the same colour, either one is a correct place
    targets = [t for t in scene["trays"] if fits(t, spec)]
    if not targets:
        return "excluded"
    if on is None:
        return "pending"
    return "sorted" if any(t is on for t in targets) else "misplaced"


def snapshot(scene: dict, announced: list[dict] | None = None) -> dict:
    """Compact view of a perception: each object with its tray and sorting status, each tray with its colour.

    announced: the rules the operator announced in this conversation (Session.rules), applied before the default."""
    trays = scene.get("trays") or []
    cubes = scene.get("cubes") or []
    rules = tri.pin_sides(list(announced or []) + [DEFAULT], scene)
    objects = []
    for c in cubes:
        on = _tray_of(c, trays)
        objects.append({"id": c.get("id"), "shape": c.get("shape", "cube"), "color": c.get("color"),
                        "size": c.get("size"), "tray": on.get("id") if on else None,
                        "status": status_of(c, on, rules, {"cubes": cubes, "trays": trays})})
    return {"objects": objects, "trays": [{"id": t.get("id"), "color": t.get("color")} for t in trays]}
