"""Planificateur heuristique : but + monde -> plan de primitives.

Déterministe, sans LLM : convertit le but analysé en primitives GRASP/PLACE,
avec préconditions explicites et gestes paramétrés par la géométrie perçue.
Sert de secours ET de validateur des plans proposés par un LLM.
"""
from __future__ import annotations

from dataclasses import dataclass

from agent.world import Color, Size, Tray, WorldState
from agent.planning.intent import Goal, disambiguate, set_reference_cubes


@dataclass
class Step:
    """Une primitive du plan, avec le pourquoi (explicabilité)."""
    kind: str                      # GRASP | PLACE | VERIFY | DONE
    cube_id: str | None = None
    tray_id: str | None = None
    why: str = ""

    def describe(self) -> str:
        if self.kind == "GRASP":
            return f"SAISIR {self.cube_id} : {self.why}"
        if self.kind == "PLACE":
            return f"DÉPOSER sur {self.tray_id} : {self.why}"
        if self.kind == "VERIFY":
            if self.cube_id and self.tray_id:
                return f"VÉRIFIER {self.cube_id} dans {self.tray_id} : {self.why}"
            return f"VÉRIFIER la scène : {self.why}"
        return self.kind


class PlanError(Exception):
    """Le but n'est pas réalisable sur ce monde : l'agent l'expliquera."""


def _tray_for_cube(goal: Goal, cube, world: WorldState, side: str | None = None) -> Tray:
    """Le plateau de destination d'un cube, selon la destination du but."""
    dest = goal.destination
    if dest.kind == "same-color":
        tray = world.tray_of_color(cube.color)
        if tray is None:
            raise PlanError(f"aucun plateau {cube.color.value} pour ranger {cube.id}")
        return tray
    if dest.kind == "color" and dest.color is not None:
        tray = world.tray_of_color(dest.color)
        if tray is None:
            raise PlanError(f"aucun plateau {dest.color.value} dans la scène")
        return tray
    if dest.kind == "side" and side is not None:
        trays = sorted(world.trays.values(), key=lambda t: t.pose.y)
        return trays[0] if side == "left" else trays[-1]
    if dest.kind == "by-size":
        color = dest.large_to if cube.size == Size.LARGE else dest.small_to
        tray = world.tray_of_color(color) if color else None
        if tray is None:
            raise PlanError(f"plateau {color.value if color else '?'} absent pour {cube.id}")
        return tray
    raise PlanError("destination non résolue")


def _targets(goal: Goal, world: WorldState) -> list:
    """Les cubes qui satisfont les filtres du but, sur le monde PERÇU."""
    tg = goal.target
    cubes = [c for c in world.free_cubes() if not _in_tray(c, world)]
    out = []
    for c in cubes:
        if tg.color is not None and c.color != tg.color:
            continue
        if tg.size is not None and c.size.value != tg.size:
            continue
        if tg.exclude_rightmost_color is not None and c.color == tg.exclude_rightmost_color:
            # exception S7 : sauf le plus à droite de cette couleur
            same = [x for x in cubes if x.color == tg.exclude_rightmost_color]
            if same and WorldState.rightmost(same) is c:
                continue
        out.append(c)
    return out


def _in_tray(cube, world: WorldState) -> bool:
    for t in world.trays.values():
        if t.contains(cube.pose) or cube.id in t.contents:
            return True
    return False


def plan(goal: Goal, world: WorldState) -> list[Step]:
    """But + monde -> liste de primitives. Lève PlanError si impossible.

    Le monde est celui PERÇU au moment de la planification ; l'exécuteur
    re-perçoit avant chaque geste et replanifie si le monde a bougé.
    """
    steps: list[Step] = []
    set_reference_cubes(list(world.cubes.values()))

    if goal.action == "sort":
        if goal.rules:
            # S8 : les règles sont annoncées par la plateforme
            steps.extend(_plan_rules(goal, world))
        elif goal.destination.kind == "same-color":
            steps.extend(_plan_sort_same_color(goal, world))
        elif goal.destination.kind == "by-size":
            steps.extend(_plan_sort_by_size(goal, world))
        else:
            raise PlanError("rangement sans règle ni destination résoluble")
        if goal.verify_required:
            steps.append(Step(kind="VERIFY", why="la consigne demande de vérifier le résultat"))
        return steps

    if goal.action == "take":
        steps.extend(_plan_take(goal, world))
        return steps

    # deposit (S1, S2)
    take_steps = _plan_take(goal, world)
    if goal.ambiguity is not None or not take_steps:
        return take_steps   # ambigu : l'agent posera la question au lieu d'agir
    cube_id = take_steps[0].cube_id
    steps = take_steps + _plan_place(goal, world, cube_id)
    if goal.verify_required:
        steps.append(Step(kind="VERIFY", why="la consigne demande de vérifier le résultat"))
    return steps


def _plan_take(goal: Goal, world: WorldState) -> list[Step]:
    targets = _targets(goal, world)
    # les relations spatiales affinent la liste (S5 : le plus près du jaune)
    tg = goal.target
    if tg.nearest_of is not None:
        refs = [c for c in world.free_cubes() if c.color == tg.nearest_of]
        if not refs:
            raise PlanError(f"aucun cube {tg.nearest_of.value} de référence dans la scène")
        ref = refs[0]
        targets = sorted(targets, key=lambda c: c.pose.distance_to(ref.pose))
    elif tg.nearest_last:
        # "le dernier <couleur>" : le plus à droite des cubes de référence
        ref_color = tg.color
        other = [c for c in world.free_cubes()
                 if (ref_color is None or c.color != ref_color)
                 and not _in_tray(c, world)]
        if other:
            ref = WorldState.rightmost(other)
        else:
            ref = None
        if ref is not None:
            # "à gauche du <ref>" : garder les candidats à gauche du repère
            if tg.from_left:
                targets = [c for c in targets if c.pose.y < ref.pose.y]
            targets = sorted(targets, key=lambda c: c.pose.distance_to(ref.pose))
        if tg.ordinal:
            best = WorldState.nth_from_left(targets, tg.ordinal)
            if best is None:
                raise PlanError(f"pas assez de cubes pour « le {tg.ordinal}e »")
            targets = [best]
    elif tg.ordinal:
        best = WorldState.nth_from_left(targets, tg.ordinal)
        if best is None:
            raise PlanError(f"pas assez de cubes pour « le {tg.ordinal}e »")
        targets = [best]
    elif tg.rightmost:
        best = WorldState.rightmost(targets)
        if best is not None:
            targets = [best]

    if not targets:
        raise PlanError("aucun cube ne correspond à la description")

    cube, amb = disambiguate(goal, targets)
    if cube is None:
        goal.ambiguity = amb
        return []   # l'agent posera la question au lieu d'agir

    why = f"cible = {cube.describe()}"
    return [Step(kind="GRASP", cube_id=cube.id, why=why)]


def _plan_place(goal: Goal, world: WorldState, cube_id: str | None = None) -> list[Step]:
    if cube_id is None:
        raise PlanError("rien à déposer : aucun cube saisi dans le plan")
    cube = world.cubes.get(cube_id)
    if cube is None:
        raise PlanError(f"cube {cube_id} absent du monde")
    side = goal.destination.side
    tray = _tray_for_cube(goal, cube, world, side)
    return [Step(kind="PLACE", tray_id=tray.id,
                 why=f"{cube.id} -> plateau {tray.color.value} ({goal.destination.describe()})")]


def _plan_sort_same_color(goal: Goal, world: WorldState) -> list[Step]:
    steps: list[Step] = []
    tg = goal.target
    # exception S7 : le cube le plus à droite de cette couleur va sur le plateau
    # de l'exception (goal.destination.color), pas sur le sien
    exception = None
    if tg.exclude_rightmost_color is not None:
        same = [c for c in _targets(goal, world) if c.color == tg.exclude_rightmost_color]
        exception = WorldState.rightmost(same)
    for c in sorted(_targets(goal, world), key=lambda c: c.pose.y):
        try:
            if exception is not None and c is exception and goal.destination.color is not None:
                tray = world.tray_of_color(goal.destination.color)
                reason = f"exception : {c.id} -> plateau {goal.destination.color.value}"
                if tray is None:
                    raise PlanError(f"plateau {goal.destination.color.value} absent")
            else:
                tray = _tray_for_cube(goal, c, world)
                reason = f"{c.id} -> plateau {tray.color.value} (même couleur)"
        except PlanError as e:
            raise PlanError(f"{c.id} : {e}")
        steps.append(Step(kind="GRASP", cube_id=c.id, why=f"cible = {c.describe()}"))
        steps.append(Step(kind="PLACE", tray_id=tray.id, why=reason))
    return steps


def _plan_sort_by_size(goal: Goal, world: WorldState) -> list[Step]:
    steps: list[Step] = []
    for c in sorted(_targets(goal, world), key=lambda c: c.pose.y):
        tray = _tray_for_cube(goal, c, world)
        label = "grands" if c.size == Size.LARGE else "petits"
        steps.append(Step(kind="GRASP", cube_id=c.id, why=f"cible = {c.describe()}"))
        steps.append(Step(kind="PLACE", tray_id=tray.id,
                          why=f"{c.id} -> plateau {tray.color.value} ({label})"))
    return steps


def _plan_rules(goal: Goal, world: WorldState) -> list[Step]:
    """S8 : les règles sont annoncées ("les grands vont sur X, les petits sur Y").
    On parse la phrase de règles, on ne garde que la DESTINATION (les filtres
    de cible ne s'appliquent pas : tous les cubes de la scène sont rangés)."""
    from agent.planning.intent import Target, parse
    rules_goal = parse(goal.rules)
    rules_goal.target = Target()   # tous les cubes, la règle porte sur la destination
    steps: list[Step] = []
    for c in sorted(_targets(goal, world), key=lambda c: c.pose.y):
        try:
            tray = _tray_for_cube(rules_goal, c, world)
        except PlanError as e:
            raise PlanError(f"{c.id} : {e} (règles : {goal.rules})")
        steps.append(Step(kind="GRASP", cube_id=c.id, why=f"cible = {c.describe()}"))
        steps.append(Step(kind="PLACE", tray_id=tray.id,
                          why=f"{c.id} -> plateau {tray.color.value} (règle : {goal.rules})"))
    return steps
