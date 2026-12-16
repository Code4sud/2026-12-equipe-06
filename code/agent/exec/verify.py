"""Vérification : comparer le monde perçu au monde attendu.

Les ids perçus sont dérivés de la position : ils changent quand le cube bouge.
La vérification porte donc sur les ATTRIBUTS (couleur, taille) du cube attendu
dans le plateau visé, jamais sur l'id du premier plan.
"""
from __future__ import annotations

from dataclasses import dataclass

from agent.world import WorldState


@dataclass
class Verification:
    ok: bool
    detail: str


def cube_in_tray(world: WorldState, color: str, size: str, tray_id: str, margin: float = 0.05) -> Verification:
    """Un cube de cette couleur/taille est-il dans le plateau visé ?"""
    tray = world.trays.get(tray_id)
    if tray is None:
        return Verification(False, f"plateau {tray_id} introuvable dans la scène perçue")
    # 1) pose mesurée : un cube de ces attributs, dans les bornes du plateau
    for c in world.cubes.values():
        if c.color.value == color and c.size.value == size and tray.contains(c.pose, margin):
            return Verification(True, f"{c.id} ({color}/{size}) dans {tray_id} à ({c.pose.x:.3f},{c.pose.y:.3f})")
    # 2) contenu perçu du plateau : un cube listé avec ces attributs
    for cid in tray.contents:
        c = world.cubes.get(cid)
        if c is not None and c.color.value == color and c.size.value == size:
            return Verification(True, f"{cid} ({color}/{size}) listé dans {tray_id}")
    return Verification(False, f"aucun cube {color}/{size} dans {tray_id}")


def verify_scene(world: WorldState, expected: list[tuple[str, str, str]], margin: float = 0.05) -> Verification:
    """Vérification finale : (couleur, taille, plateau) attendus."""
    if not expected:
        return Verification(True, "rien à vérifier")
    problems = []
    for color, size, tray_id in expected:
        v = cube_in_tray(world, color, size, tray_id, margin)
        if not v.ok:
            problems.append(v.detail)
    if problems:
        return Verification(False, " ; ".join(problems))
    return Verification(True, f"{len(expected)} cube(s) dans leur plateau attendu")


def holding_matches(world: WorldState, cube) -> Verification:
    """La pince tient-elle bien le cube visé ? (attributs, pas l'id)

    Le simulateur expose l'id du cube tenu ; sur la scène perçue ce cube est
    marqué held. Si l'id diverge, on retombe sur les attributs.
    """
    holding = world.gripper.holding
    if holding is None:
        return Verification(False, "la pince ne tient rien")
    # 1) l'id exposé existe dans la scène perçue
    held = world.cubes.get(holding)
    if held is not None:
        same = held.color == cube.color and held.size == cube.size
        return Verification(same, f"pince tient {held.id} ({held.color.value}/{held.size.value}),"
                                  f" attendu {cube.color.value}/{cube.size.value}")
    # 2) un cube tenu (held) dans la scène perçue, même attributs
    for c in world.cubes.values():
        if c.held and c.color == cube.color and c.size == cube.size:
            return Verification(True, f"pince tient {c.id} ({c.color.value}/{c.size.value})")
    # 3) la sandbox peut exposer une couleur plutôt qu'un id
    if isinstance(holding, str) and holding == cube.color.value:
        return Verification(True, f"pince tient un cube {holding}")
    return Verification(False, f"pince tient {holding}, attendu {cube.color.value}/{cube.size.value}")
