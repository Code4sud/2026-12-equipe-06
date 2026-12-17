"""Défi 2 — Compréhension : tri multi-objets.

Consignes couvertes : « Range tous les cubes sur les plateaux de même couleur » (S3), « Mets les grands cubes sur le
plateau rouge et les petits sur le bleu » (S4) et leurs variantes (« trie les boîtes par couleur », « range les petits
cubes selon leur couleur »…).

Objectif : {"action": "sort", "rules": [{"cube": {...}, "tray": {...}}, ...]}. Chaque cube suit la PREMIÈRE règle
qu'il satisfait (une exception s'écrit donc avant la règle générale) ; "tray": {"color": "same"} = plateau de la
couleur du cube. Tout vient de la perception : les règles sont appliquées à la scène vue, puis revues après chaque dépôt.
"""
from __future__ import annotations

import math
import re

import numpy as np

from ..perception import point_in_tray
from .manipulation import ALLOWED, Ambiguity, NotFound, canon, describe, drop, pick, select

SAME = "same"  # destination « plateau de même couleur que le cube »
MAX_RULES = 6
RELEASE_EXTRA = 15.0  # degrés d'ouverture au-delà de l'angle de prise : lâcher sans balayer les voisins


# ---------------------------------------------------------------- compréhension

SORT_VERB = r"\b(range|ranger|ranges|trie|trier|classe|classer|organise|organiser|regroupe|regrouper|separe|separer|" \
            r"repartis|repartir|dispose|disposer)\b"
BY_COLOR = r"(meme couleur|(selon|de) (leur|la|sa|ses) couleurs?|par couleur|couleur correspondante|" \
           r"assorti(e|es|s)?|correspondante?s?|bonne couleur)"


def _cube_spec(text: str) -> dict:
    """Critères de cube d'un morceau de consigne (couleur, taille, côté), après synonymes."""
    spec = {}
    for w in re.findall(r"[a-z]+", text):
        if w in ("rouge", "jaune", "vert", "bleu"):
            spec["color"] = w
        elif w in ("petit", "grand"):
            spec["size"] = w
    for side in ("droite", "gauche", "milieu"):
        if side in text:
            spec["side"] = side
            break
    return spec


def parse(instruction: str) -> dict | None:
    """Règles de tri par mots-clés ; None si la consigne n'est pas un tri (elle relève alors d'un autre défi)."""
    t = canon(instruction)
    plural = bool(re.search(r"\b(les|tous|toutes|chaque|ces)\b", t))
    verb = bool(re.search(SORT_VERB, t))
    if re.search(BY_COLOR, t) and (plural or verb):  # « range les (petits) cubes selon leur couleur »
        head = re.split(r"\b(sur|dans|selon|par)\b", t)[0]
        cube = {k: v for k, v in _cube_spec(head).items() if k != "side"}
        return {"action": "sort", "rules": [{"cube": cube, "tray": {"color": SAME}}]}
    if not plural:  # « range le cube bleu sur le plateau bleu » : un seul cube, c'est une manipulation
        return None
    rules = []
    for clause in re.split(r"\bet\b|,|;", t):  # « les grands cubes sur le plateau rouge et les petits sur le bleu »
        m = re.search(r"\b(sur|dans)\b", clause)
        if not m:
            continue
        tray = {k: v for k, v in _cube_spec(clause[m.end():]).items() if k != "size"}
        if tray:
            rules.append({"cube": _cube_spec(clause[:m.start()]), "tray": tray})
    if not rules and not verb:
        return None  # « prends les cubes » sans destination : pas un tri
    if not rules:
        raise Ambiguity("je comprends qu'il faut ranger, mais pas selon quelle règle : par couleur, par taille ?")
    return {"action": "sort", "rules": rules}


def from_llm(answer: dict) -> dict:
    """Valide les règles rendues par l'agent Oreus : seules passent les valeurs que la perception reconnaît."""
    rules = answer.get("rules")
    if not isinstance(rules, list) or not 0 < len(rules) <= MAX_RULES:
        raise ValueError(f"règles de tri invalides : {rules!r}")
    out = []
    for r in rules:
        cube, tray = r.get("cube"), r.get("tray")
        if not isinstance(cube, dict) or not isinstance(tray, dict) or not tray:
            raise ValueError(f"règle incomplète : {r!r}")
        cube = {k: v for k, v in cube.items() if v is not None}
        tray = {k: v for k, v in tray.items() if v is not None}
        for k, v in cube.items():
            if v not in ALLOWED.get(k, ()):
                raise ValueError(f"cube.{k} = {v!r} non reconnu")
        for k, v in tray.items():
            if k == "size" or (v not in ALLOWED.get(k, ()) and not (k == "color" and v == SAME)):
                raise ValueError(f"tray.{k} = {v!r} non reconnu")
        out.append({"cube": cube, "tray": tray})
    return {"action": "sort", "rules": out}


def describe_rule(rule: dict) -> str:
    c = rule["cube"]
    side = {"gauche": " (le plus à gauche)", "droite": " (le plus à droite)", "milieu": " (celui du milieu)"}
    cubes = " ".join(["les"] + ([c["size"] + "s"] if c.get("size") else []) + ["cubes"]
                     + ([c["color"] + "s"] if c.get("color") else [])) + side.get(c.get("side"), "")
    if rule["tray"].get("color") == SAME:
        return f"{cubes} sur le plateau de leur couleur"
    return f"{cubes} sur {describe(rule['tray'], 'plateau')}"


def describe_goal(goal: dict) -> str:
    return "ranger " + " ; puis ".join(describe_rule(r) for r in goal["rules"])


# ---------------------------------------------------------------- planification

def _matches(cube: dict, spec: dict, cubes: list[dict]) -> bool:
    if any(cube.get(k) != v for k, v in spec.items() if k in ("color", "size")):
        return False
    if "side" not in spec:
        return True
    group = sorted((c for c in cubes if all(c.get(k) == v for k, v in spec.items() if k in ("color", "size"))),
                   key=lambda c: c["px"][0])
    pick_ = {"gauche": group[0], "droite": group[-1], "milieu": group[len(group) // 2]}[spec["side"]]
    return pick_ is cube


def assign(scene: dict, rules: list[dict]) -> tuple[list[tuple[dict, dict]], list[tuple[dict, str]]]:
    """Destination de chaque cube selon la première règle satisfaite.

    Rend (à déplacer : [(cube, plateau)], laissés : [(cube, raison)]). Les cubes déjà dans leur plateau et ceux
    qu'aucune règle ne vise ne figurent dans aucune liste. Plusieurs plateaux possibles pour un cube -> Ambiguity."""
    todo, left = [], []
    for cube in scene["cubes"]:
        rule = next((r for r in rules if _matches(cube, r["cube"], scene["cubes"])), None)
        if rule is None:
            continue
        spec = dict(rule["tray"])
        if spec.get("color") == SAME:
            spec["color"] = cube["color"]
        try:
            tray = select(scene["trays"], spec, "plateau")
        except NotFound:
            left.append((cube, f"aucun plateau ne correspond à « {describe(spec, 'plateau')} »"))
            continue
        if not point_in_tray(cube["xyz"], tray):  # même critère que la vérification : centre du cube sur le plateau
            todo.append((cube, tray))
    return todo, left


def tray_slots(tray: dict) -> list[tuple[float, float]]:
    """Emplacements de dépôt : le centre, puis 4 points à mi-chemin du centre et des coins.

    Mi-chemin et non au coin : le dépôt s'écarte de ~1,5 cm de la cible (constaté), un cube visé au coin finit au bord."""
    c = np.array(tray["corners_xy"], float)
    center = c.mean(axis=0)
    return [tuple(center)] + [tuple((center + corner) / 2) for corner in c]


def choose_slot(tray: dict, occupants: list[dict], expected: int) -> tuple[float, float]:
    """Emplacement libre le plus éloigné des cubes déjà présents ; le centre seulement si le plateau n'en recevra qu'un."""
    slots = tray_slots(tray)
    if expected <= 1 and not occupants:
        return slots[0]
    corners = slots[1:] or slots
    if not occupants:
        return corners[0]
    return max(corners, key=lambda s: min(math.dist(s, o["xyz"][:2]) for o in occupants))


# ---------------------------------------------------------------- exécution

def _order(todo: list[tuple[dict, dict]]) -> list[tuple[dict, dict]]:
    """Le cube le plus proche du bras d'abord : trajets courts, et la scène se dégage vers l'extérieur."""
    return sorted(todo, key=lambda ct: math.hypot(*ct[0]["xyz"][:2]))


def solve(ctx, goal: dict, scene: dict) -> dict:
    cfg = ctx.cfg
    rules = goal["rules"]
    todo, left = assign(scene, rules)
    n_total = len(todo)
    ctx.log("décision", f"{n_total} cube(s) à ranger, {len(left)} sans plateau possible")
    placed_ok = [c for c in scene["cubes"] if any(_matches(c, r["cube"], scene["cubes"]) for r in rules)]
    ctx.think(f"J'applique les règles aux {len(scene['cubes'])} cubes visibles : {n_total} à déplacer, "
              f"{len(placed_ok) - n_total - len(left)} déjà au bon endroit"
              + (f", {len(left)} sans plateau possible" if left else "") + ".")
    for cube, why in left:
        ctx.think(f"Je laisse {cube['id']} en place : {why}.")
    if not todo:
        ctx.think("Rien à déplacer : la scène respecte déjà la consigne.")
        return {"ok": True, "moved": 0}

    blocked: list[list[float]] = []  # positions des cubes qu'on n'a pas réussi à saisir
    moved, failures = 0, []
    for step in range(1, 2 * n_total + 3):  # garde-fou : chaque cube a droit à un second passage
        todo = [(c, t) for c, t in _order(todo) if all(math.dist(c["xyz"][:2], b) > 0.03 for b in blocked)]
        if not todo:
            break
        cube, tray = todo[0]
        occupants = [c for c in scene["cubes"] if c is not cube and point_in_tray(c["xyz"], tray)]
        expected = len(occupants) + sum(1 for _, t in todo if t["id"] == tray["id"])
        slot = choose_slot(tray, occupants, expected)
        ctx.log("plan", f"étape {step} : {cube['id']} -> {tray['id']} en ({slot[0]:.3f}, {slot[1]:.3f})")
        ctx.think(f"Étape {step} : je prends {describe({'color': cube['color'], 'size': cube['size']}, 'cube')} "
                  f"(le plus proche du bras parmi les {len(todo)} restants) pour {tray['id']}"
                  + (f", où {len(occupants)} cube(s) sont déjà posés : je vise l'emplacement libre le plus éloigné d'eux."
                     if occupants else (", qu'il partagera : je le pose dans un coin pour laisser la place aux suivants."
                                        if expected > 1 else ", au centre.")))
        held, angle, cause = pick(ctx, cube)
        if held is None:
            ctx.think(f"Je mets ce cube de côté ({cause}) et je passe au suivant.")
            blocked.append(cube["xyz"][:2])
            failures.append(f"{cube['id']} : {cause}")
            ctx.park()
        else:
            release = min(cfg.gripper_open, (angle or cfg.gripper_open) + RELEASE_EXTRA)
            ctx.think(f"Je le pose dans {tray['id']} et j'ouvre la pince à {release:.0f}° seulement, "
                      f"pour ne pas heurter les cubes voisins.")
            drop(ctx, held, tray, slot, release)
            ctx.park()
            moved += 1
        scene = ctx.observe_stable(f"après l'étape {step}")
        todo, left = assign(scene, rules)
        done = n_total - len(todo)
        ctx.think(f"Je regarde la table : {len(todo)} cube(s) encore à ranger." if todo else
                  "Je regarde la table : tous les cubes visés sont dans leur plateau.")
        ctx.log("vérification", f"après l'étape {step} : {done}/{n_total} rangés, {len(todo)} restants")
    if not todo:
        return {"ok": True, "moved": moved}
    rest = ", ".join(f"{c['id']} -> {t['id']}" for c, t in todo)
    return {"ok": False, "moved": moved, "cause": f"cubes non rangés : {rest}" + (f" ({'; '.join(failures)})" if failures else "")}


# ---------------------------------------------------------------- vérification indépendante (point évalué)

def evaluate(attendu: dict, initial: dict, final: dict) -> dict:
    """Le point évalué : chaque cube visé par les règles est dans son plateau à la fin, les autres n'ont pas bougé.

    Les cubes ne sont pas suivis un par un : on compare, par (couleur, taille, plateau), le nombre attendu au nombre vu."""
    try:
        todo, left = assign(initial, attendu["rules"])
    except Ambiguity as e:
        return {"ok": False, "ecart": f"règles inapplicables à la scène initiale : {e}"}
    expected: dict[tuple, int] = {}
    targets = {}
    for cube in initial["cubes"]:
        rule = next((r for r in attendu["rules"] if _matches(cube, r["cube"], initial["cubes"])), None)
        if rule is None:
            continue
        spec = dict(rule["tray"])
        if spec.get("color") == SAME:
            spec["color"] = cube["color"]
        try:
            tray = select(initial["trays"], spec, "plateau")
        except NotFound:
            continue
        key = (cube["color"], cube["size"], tray["id"])
        expected[key] = expected.get(key, 0) + 1
        targets[tray["id"]] = tray
    missing = []
    for (color, size, tray_id), n in expected.items():
        seen = sum(1 for c in final["cubes"] if c["color"] == color and c["size"] == size
                   and point_in_tray(c["xyz"], targets[tray_id]))
        if seen < n:
            missing.append(f"{n - seen} {size} {color} manquant(s) dans {tray_id}")
    return {"ok": not missing, "cubes_attendus": sum(expected.values()), "manquants": missing,
            "sans_plateau": [c["id"] for c, _ in left]}
