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

from ..api import APIError
from ..perception import point_in_tray
from ..robot import MotionError
from .manipulation import ALLOWED, OBJ_ONLY, Ambiguity, NotFound, canon, describe, find_same, fits, llm_value, move_steps, noun, same_sort, select

SAME = "same"  # destination « plateau de même couleur que le cube »
KEEP = "keep"  # destination « ne pas bouger » (réponse « laisse-le » à une question de l'agent)
SLOTS = 5  # emplacements de dépôt par plateau (tray_slots)
PIN_RADIUS = 0.04  # m : un cube épinglé est retrouvé à moins de 4 cm de sa dernière position connue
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
        elif w in ("cube", "boule"):
            spec["shape"] = w
    for side in ("droite", "gauche", "milieu"):
        if side in text:
            spec["side"] = side
            break
    return spec


def clause_rules(t: str) -> list[dict]:
    """Règles « <cubes> sur/dans <plateau> » d'un texte déjà normalisé (canon), une par proposition.

    « les grands cubes sur le plateau rouge et les petits sur le bleu » -> 2 règles ; « le bleu le plus à droite qui va
    sur le plateau jaune » -> 1 règle (côté compris)."""
    rules, shape = [], None
    for clause in re.split(r"\bet\b|,|;|\bsauf\b|\bmais\b", t):
        m = re.search(r"\b(sur|dans)\b", clause)
        if not m:
            continue
        tray = {k: v for k, v in _cube_spec(clause[m.end():]).items() if k not in OBJ_ONLY}
        cube = _cube_spec(clause[:m.start()])
        # « les grandes boules sur le rouge et les petites sur le bleu » : les petites boules
        if shape and "shape" not in cube and not re.search(r"\bobjet\b", clause[:m.start()]):
            cube["shape"] = shape
        shape = cube.get("shape")
        if tray:
            rules.append({"cube": cube, "tray": tray})
    return rules


def parse(instruction: str) -> dict | None:
    """Règles de tri par mots-clés ; None si la consigne n'est pas un tri (elle relève alors d'un autre défi)."""
    t = canon(instruction)
    plural = bool(re.search(r"\b(les|tous|toutes|chaque|ces)\b", t))
    verb = bool(re.search(SORT_VERB, t))
    if re.search(BY_COLOR, t) and (plural or verb):  # « range les (petits) cubes selon leur couleur »
        main, _, exception = t.partition(" sauf ")
        head = re.split(r"\b(sur|dans|selon|par)\b", main)[0]
        cube = {k: v for k, v in _cube_spec(head).items() if k != "side"}
        # « sauf le bleu le plus à droite qui va sur le plateau jaune » : l'exception passe avant la règle générale
        exceptions = [{"cube": {**cube, **r["cube"]}, "tray": r["tray"]} for r in clause_rules(exception)]
        return {"action": "sort", "rules": exceptions + [{"cube": cube, "tray": {"color": SAME}}]}
    if not plural:  # « range le cube bleu sur le plateau bleu » : un seul cube, c'est une manipulation
        return None
    rules = clause_rules(t)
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
        cube = {k: llm_value(v) for k, v in cube.items() if v is not None}
        tray = {k: llm_value(v) for k, v in tray.items() if v is not None}
        for k, v in cube.items():
            if v not in ALLOWED.get(k, ()):
                raise ValueError(f"cube.{k} = {v!r} non reconnu")
        for k, v in tray.items():
            if k in OBJ_ONLY or (v not in ALLOWED.get(k, ()) and not (k == "color" and v in (SAME, KEEP))):
                raise ValueError(f"tray.{k} = {v!r} non reconnu")
        out.append({"cube": cube, "tray": tray})
    return {"action": "sort", "rules": out}


def describe_rule(rule: dict) -> str:
    c = rule["cube"]
    side = {"gauche": " (le plus à gauche)", "droite": " (le plus à droite)", "milieu": " (celui du milieu)"}
    boule = c.get("shape") == "boule"
    cubes = " ".join(["les"] + ([c["size"] + ("es" if boule else "s")] if c.get("size") else [])
                     + ["boules" if boule else "cubes" if c.get("shape") else "objets"]
                     + ([c["color"] + "s"] if c.get("color") else [])) + side.get(c.get("side"), "")
    if rule["tray"].get("color") == SAME:
        return f"{cubes} sur le plateau de leur couleur"
    if rule["tray"].get("color") == KEEP:
        return f"{cubes} laissés en place"
    return f"{cubes} sur {describe(rule['tray'], 'plateau')}"


def describe_goal(goal: dict) -> str:
    return "ranger " + " ; puis ".join(describe_rule(r) for r in goal["rules"])


# ---------------------------------------------------------------- planification

def _same_kind(cube: dict, spec: dict) -> bool:
    return fits(cube, spec)


def _matches(cube: dict, spec: dict, cubes: list[dict]) -> bool:
    if not _same_kind(cube, spec):
        return False
    if "at" in spec:  # cube épinglé (pin_sides) : le plus proche de sa dernière position connue
        near = [c for c in cubes if _same_kind(c, spec) and math.dist(c["xyz"][:2], spec["at"]) < PIN_RADIUS]
        return bool(near) and min(near, key=lambda c: math.dist(c["xyz"][:2], spec["at"])) is cube
    if "side" not in spec:
        return True
    group = sorted((c for c in cubes if _same_kind(c, spec)), key=lambda c: c["px"][0])
    pick_ = {"gauche": group[0], "droite": group[-1], "milieu": group[len(group) // 2]}[spec["side"]]
    return pick_ is cube


def pin_sides(rules: list[dict], scene: dict) -> list[dict]:
    """« Le bleu le plus à droite » se lit UNE fois, sur la scène de départ : une fois des cubes déplacés, ce ne serait
    plus le même. La règle désigne ensuite ce cube par sa position (mise à jour à chaque dépôt)."""
    out = []
    for r in rules:
        spec = r["cube"]
        if "side" in spec:
            chosen = next((c for c in scene["cubes"] if _matches(c, spec, scene["cubes"])), None)
            spec = {k: v for k, v in spec.items() if k != "side"}
            spec["at"] = list(chosen["xyz"][:2]) if chosen else [99.0, 99.0]  # absent : la règle ne vise rien
        out.append({"cube": spec, "tray": r["tray"]})
    return out


def rule_of(cube: dict, rules: list[dict], cubes: list[dict]) -> dict | None:
    return next((r for r in rules if _matches(cube, r["cube"], cubes)), None)


def target_spec(cube: dict, rule: dict) -> dict:
    spec = dict(rule["tray"])
    if spec.get("color") == SAME:
        spec["color"] = cube["color"]
    return spec


def assign(scene: dict, rules: list[dict]) -> tuple[list[tuple[dict, dict]], list[tuple[dict, str]]]:
    """Destination de chaque cube selon la première règle satisfaite.

    Rend (à déplacer : [(cube, plateau)], laissés : [(cube, raison)]). Les cubes déjà dans leur plateau, ceux
    qu'aucune règle ne vise et ceux qu'une règle dit de laisser ne figurent dans aucune liste.
    Plusieurs plateaux possibles pour un cube -> Ambiguity."""
    todo, left = [], []
    for cube in scene["cubes"]:
        rule = rule_of(cube, rules, scene["cubes"])
        if rule is None or rule["tray"].get("color") == KEEP:
            continue
        spec = target_spec(cube, rule)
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


def _order(todo: list[tuple[dict, dict]]) -> list[tuple[dict, dict]]:
    """Le cube le plus proche du bras d'abord : trajets courts, et la scène se dégage vers l'extérieur."""
    return sorted(todo, key=lambda ct: math.hypot(*ct[0]["xyz"][:2]))


def capacity_issues(scene: dict, rules: list[dict]) -> list[str]:
    """Plateaux qui devraient recevoir plus de cubes qu'ils n'ont d'emplacements."""
    load: dict[str, int] = {}
    for cube in scene["cubes"]:
        rule = rule_of(cube, rules, scene["cubes"])
        if rule is None or rule["tray"].get("color") == KEEP:
            continue
        try:
            tray = select(scene["trays"], target_spec(cube, rule), "plateau")
        except Ambiguity:
            continue
        load[tray["id"]] = load.get(tray["id"], 0) + 1
    return [f"{tid} devrait recevoir {n} cubes pour {SLOTS} emplacements" for tid, n in load.items() if n > SLOTS]


def name(cube: dict) -> str:
    return noun(cube)


def tombe(cube: dict) -> str:
    return "tombée" if cube.get("shape") == "boule" else "tombé"


# ---------------------------------------------------------------- exécution

def solve(ctx, goal: dict, scene: dict, rounds: int = 4) -> dict:
    """Planifier -> enchaîner tous les dépôts sans repasser par la caméra -> contrôle final -> reprise si besoin."""
    rules = pin_sides(goal["rules"], scene)
    initial = scene
    todo, left = assign(scene, rules)
    n_total = len(todo)
    targeted = [c for c in scene["cubes"] if rule_of(c, rules, scene["cubes"])]
    ctx.log("décision", f"{n_total} cube(s) à ranger, {len(left)} sans plateau possible")
    ctx.think(f"J'applique les règles aux {len(scene['cubes'])} cubes visibles : {n_total} à déplacer, "
              f"{len(targeted) - n_total - len(left)} déjà au bon endroit ou à laisser"
              + (f", {len(left)} sans plateau possible" if left else "") + ".")
    if not targeted:  # « range les boules rouges » sans boule rouge en vue : ce n'est pas une réussite
        raise NotFound(f"Je ne vois aucun objet qui corresponde à la consigne ({describe_goal(goal)}) : "
                       f"lequel voulez-vous que je range ?")
    for cube, why in left:
        ctx.think(f"Je laisse {cube['id']} en place : {why}.")
    for issue in capacity_issues(scene, rules):
        ctx.think(f"Attention : {issue} ; je les poserai au plus serré, le contrôle final dira si tout tient.")
    if not todo:
        ctx.think("Rien à déplacer : la scène respecte déjà la consigne.")
        return {"ok": True, "moved": 0, "checks": []}
    plan = _order(todo)
    ctx.plan_steps(*[s for c, t in plan for s in move_steps(c, t)], "Vérifier le résultat")
    ctx.log("plan", "plan : " + " ; ".join(f"{i}. {c['id']} -> {t['id']}" for i, (c, t) in enumerate(plan, 1)))
    ctx.think(f"Mon plan, en {len(plan)} déplacement(s), du cube le plus proche du bras au plus lointain : "
              + " ; ".join(f"{i}. {name(c)} vers {t['id']}" for i, (c, t) in enumerate(plan, 1))
              + ". J'enchaîne tous les dépôts sans revenir à la position d'observation ; un objet que je n'arrive pas "
              "à saisir ou à transporter, je le laisse et j'y reviens à la fin, après avoir regardé la table.")

    moved, failures, step = 0, [], 0
    for rnd in range(1, rounds + 1):
        # premier passage : un seul essai par objet, les récalcitrants attendent la fin ; ensuite, tous les essais
        scene, step, n_moved, fails = _execute(ctx, rules, scene, step, n_total, attempts=1 if rnd == 1 else 3)
        moved += n_moved
        failures += fails
        ctx.step("Vérifier le résultat")
        ctx.park()
        final = ctx.observe("contrôle final" if rnd == 1 else f"contrôle final (passage {rnd})")
        check = evaluate({"rules": goal["rules"]}, initial, final)  # règles d'origine : « le plus à droite » au départ
        ctx.log("vérification", f"contrôle final : {check}")
        ctx.think("Contrôle final sur l'image du dessus : "
                  + ("; ".join(check["presents"]) or "aucun cube attendu")
                  + ("" if check["ok"] else " ; manque : " + "; ".join(check["manquants"]))
                  + (f" ; déplacés sans raison : {', '.join(check['deplaces'])}" if check["deplaces"] else "") + ".")
        if check["ok"]:
            return {"ok": True, "moved": moved, "checks": check["presents"]}
        if rnd < rounds:
            ctx.step("Vérifier le résultat", "failed")  # la reprise ajoute ses gestes et un nouveau contrôle
            ctx.think("Le résultat n'est pas complet : je reprends les cubes manquants, y compris ceux que je "
                      "n'avais pas réussi à saisir.")
            scene = final
    return {"ok": False, "moved": moved, "checks": check["presents"],
            "cause": "après contrôle : " + "; ".join(check["manquants"]) + (f" ({'; '.join(failures)})" if failures else "")}


def _execute(ctx, rules: list[dict], scene: dict, step: int, n_total: int,
             attempts: int = 3) -> tuple[dict, int, int, list[str]]:
    """Un passage : chaque cube à ranger, le plus proche d'abord ; un cube impossible à saisir ou tombé en route est
    mis de côté, et le passage continue avec les autres.

    Les dépôts s'enchaînent sur la dernière perception, sans replier le bras. Les cubes mis de côté sont repris au
    passage suivant, après le contrôle final de solve() qui les relocalise. Seule exception : un cube désigné par sa
    position (« le plus à droite ») tombé en route est cherché tout de suite, pour ne pas le confondre avec un autre."""
    cfg = ctx.cfg
    blocked: list[list[float]] = []  # cubes relocalisés après une chute : repris au passage suivant
    moved, failures = 0, []
    placed: list[dict] = []  # dépôts faits depuis la dernière perception : places prises dans les plateaux
    todo, _ = assign(scene, rules)
    for _ in range(2 * len(todo) + 2):  # garde-fou : un cube bousculé a droit à un nouvel essai
        todo = [(c, t) for c, t in _order(todo) if all(math.dist(c["xyz"][:2], b) > 0.03 for b in blocked)]
        if not todo:
            break
        step += 1
        cube, tray = todo[0]
        occupants = [c for c in scene["cubes"] + placed if c is not cube and point_in_tray(c["xyz"], tray)]
        expected = len(occupants) + sum(1 for _, t in todo if t["id"] == tray["id"])
        slot = choose_slot(tray, occupants, expected)
        ctx.log("plan", f"étape {step} : {cube['id']} -> {tray['id']} en ({slot[0]:.3f}, {slot[1]:.3f})")
        ctx.think(f"Étape {step} : je prends {describe(cube, 'cube')} (le plus proche du bras parmi les {len(todo)} restants) "
                  f"pour {tray['id']}"
                  + (f", où {len(occupants)} cube(s) sont déjà posés : je vise l'emplacement libre le plus éloigné d'eux."
                     if occupants else (", qu'il partagera : je le pose dans un coin pour laisser la place aux suivants."
                                        if expected > 1 else ", au centre.")))
        pinned = [r for r in rules if "at" in r["cube"] and _matches(cube, r["cube"], scene["cubes"])]
        slipped = None
        grab, carry, put = move_steps(cube, tray)
        ctx.step(grab)
        try:
            held, angle, cause = ctx.pick(cube, attempts)
        except (MotionError, APIError) as e:  # hors d'atteinte, mouvement refusé : seul ce cube est en échec
            held, angle, cause = None, None, f"mouvement impossible ({str(e)[:120]})"
        if held is None:
            ctx.step(grab, "failed")
            ctx.step(carry, "skipped")
            ctx.step(put, "skipped")
            ctx.think(f"Je laisse ce cube pour l'instant ({cause}) : je range les autres et j'y reviendrai à la fin.")
            failures.append(f"{cube['id']} : {cause}")
            todo = todo[1:]
            continue
        release = min(cfg.gripper_open, (angle or cfg.gripper_open) + RELEASE_EXTRA)
        ctx.think(f"Je le pose dans {tray['id']} et j'ouvre la pince à {release:.0f}° seulement, "
                  f"pour ne pas heurter les cubes voisins.")
        ctx.step(carry)
        try:
            dropped = ctx.drop(held, tray, slot, release)
        except (MotionError, APIError) as e:  # le cube reste en main : la saisie suivante ouvre la pince d'abord
            ctx.step(carry, "failed")
            ctx.step(put, "skipped")
            ctx.think(f"Je n'arrive pas à poser {describe(cube, 'cube')} dans {tray['id']} ({str(e)[:120]}) : je range les "
                      f"autres et j'y reviendrai à la fin.")
            failures.append(f"{cube['id']} : dépôt impossible")
            todo = todo[1:]
            continue
        if dropped:
            ctx.step(put, "done")
            for r in pinned:  # le cube épinglé est désormais à son emplacement de dépôt
                r["cube"]["at"] = list(slot)
            moved += 1
            placed.append({"xyz": [slot[0], slot[1], 0.0]})
            todo = todo[1:]
            continue  # pas d'incident : cube suivant, sans repasser par la caméra
        slipped = held
        ctx.step(carry, "failed")
        ctx.step(put, "skipped")
        failures.append(f"{cube['id']} : tombé pendant le transport")
        if not pinned:  # le contrôle final le retrouvera sur la table
            ctx.think(f"{describe(cube, 'cube').capitalize()} est {tombe(cube)} en route : je range les autres et j'y reviendrai à la fin.")
            todo = todo[1:]
            continue
        ctx.step("Observer à nouveau la scène")
        ctx.park()
        new = ctx.observe_stable(f"après l'incident de l'étape {step}")
        if slipped and pinned:  # le cube épinglé est le cube de même sorte apparu là où il n'y avait rien
            # les cubes posés depuis la dernière perception sont « apparus » eux aussi : écartés (dépôt à ~1,5 cm près)
            loose = [c for c in new["cubes"] if _same_kind(c, slipped) and find_same(scene, c, max_dist=0.015) is None
                     and all(math.dist(c["xyz"][:2], p["xyz"][:2]) > 0.03 for p in placed)]
            if loose:
                for r in pinned:
                    r["cube"]["at"] = list(loose[0]["xyz"][:2])
                blocked.append(loose[0]["xyz"][:2])  # repris au passage suivant, après les autres
                ctx.think(f"Je retrouve {describe(slipped, 'cube')} {tombe(slipped)} en ({loose[0]['xyz'][0]:.3f}, "
                          f"{loose[0]['xyz'][1]:.3f}) : c'est toujours lui que vise la consigne, je le reprendrai "
                          f"à la fin.")
        scene, placed = new, []
        todo, _ = assign(scene, rules)
        ctx.think(f"Je regarde la table : {len(todo)} cube(s) encore à ranger." if todo else
                  "Je regarde la table : tous les cubes visés sont dans leur plateau.")
        ctx.log("vérification", f"après l'étape {step} : {max(n_total - len(todo), 0)}/{n_total} rangés, "
                                f"{len(todo)} restants")
    return scene, step, moved, failures


# ---------------------------------------------------------------- vérification indépendante (point évalué)

def evaluate(attendu: dict, initial: dict, final: dict) -> dict:
    """Le point évalué : chaque cube visé par les règles est dans son plateau à la fin, les autres n'ont pas bougé.

    Les cubes ne sont pas suivis un par un : on compare, par (couleur, taille, plateau), le nombre attendu au nombre vu.
    Les plateaux sont ceux de la scène initiale (ils ne bougent pas)."""
    rules = pin_sides(attendu["rules"], initial)
    try:
        _, left = assign(initial, rules)
    except Ambiguity as e:
        return {"ok": False, "ecart": f"règles inapplicables à la scène initiale : {e}", "manquants": [str(e)],
                "presents": [], "deplaces": [], "sans_plateau": []}
    expected: dict[tuple, int] = {}
    targets = {}
    still = []  # cubes qui ne doivent pas bouger
    for cube in initial["cubes"]:
        rule = rule_of(cube, rules, initial["cubes"])
        if rule is None or rule["tray"].get("color") == KEEP:
            still.append(cube)
            continue
        try:
            tray = select(initial["trays"], target_spec(cube, rule), "plateau")
        except NotFound:
            still.append(cube)
            continue
        key = (cube["color"], cube["size"], cube.get("shape", "cube"), tray["id"])
        expected[key] = expected.get(key, 0) + 1
        targets[tray["id"]] = tray
    missing, present = [], []
    for (color, size, shape, tray_id), n in expected.items():
        sort = {"color": color, "size": size, "shape": shape}
        seen = sum(1 for c in final["cubes"] if fits(c, sort) and point_in_tray(c["xyz"], targets[tray_id]))
        what = f"{size} {color}" + (" (boule)" if shape == "boule" else "")
        (present if seen >= n else missing).append(
            f"{n} {what} dans {tray_id}" if seen >= n else f"{n - seen} {what} manquant(s) dans {tray_id}")
    moved = [c["id"] for c in still
             if not any(same_sort(c2, c) and math.dist(c2["xyz"][:2], c["xyz"][:2]) < 0.02 for c2 in final["cubes"])]
    return {"ok": not missing, "cubes_attendus": sum(expected.values()), "manquants": missing, "presents": present,
            "deplaces": moved, "sans_plateau": [c["id"] for c, _ in left]}
