"""Défi 1 — Manipulation : détection puis pick & place d'un cube désigné vers un plateau désigné.

Consignes couvertes (et leurs variantes) : « Dépose le [grand|petit] cube <couleur> [le plus à droite|gauche]
sur le plateau <couleur|de droite|de gauche|du milieu> », « Prends le cube <couleur> ».
Tout vient de la perception : aucune position, aucun identifiant d'objet n'est connu à l'avance.
"""
from __future__ import annotations

import re
import unicodedata

import numpy as np

from ..perception import point_in_tray
from ..robot import MotionError

COLORS = {"bleu": "bleu", "rouge": "rouge", "jaune": "jaune", "vert": "vert"}
SIZES = {"grand": "grand", "gros": "grand", "petit": "petit"}
SHAPES = ("cube", "boule")  # « objet » ne fixe pas la forme
OBJECT = r"\b(cube|boule|objet)\b"
# verbes d'une consigne de saisie : avec eux, un objet au nom inconnu (« prends le stylo ») est une question, pas une erreur
ACTION = r"\b(?:prend|attrap|saisi|depos|pose|met|plac|deplac|amen|apport|ramass|soulev|leve)\w*"
NAMED = r"(?:\bl'|\b(?:le|la|les|un|une|ce|cet|cette)\s+)(?:(?:grand|petit)\s+)?([a-z]+)"


class Ambiguity(Exception):
    """La consigne désigne plusieurs objets, ou aucun : on demande au lieu d'agir."""


class NotFound(Ambiguity):
    """Aucun objet de la scène ne correspond (distinct de « plusieurs objets correspondent »)."""


# synonymes ramenés au vocabulaire de la perception (texte sans accents, en minuscules)
SYNONYMS = [
    (r"plate-?formes?|bacs?|plaques?|zones?(?! de travail)|supports?|socles?|tablettes?|paniers?|receptacles?", "plateau"),
    (r"boites?|blocs?|briques?|caisses?|paves?|cubes?", "cube"),
    (r"spheres?|balles?|ballons?|billes?|boulettes?|boules?", "boule"),
    (r"objets?|pieces?|elements?", "objet"),  # sans forme : cube ou boule
    (r"azure?s?|marine|cyan|ciel|indigo|saphir|bleute?e?s?|bleuatres?|bleux|bleue?s?", "bleu"),
    (r"ecarlates?|bordeaux|carmin|vermillon|vermeil(le|les|s)?|grenat|rubis|cerises?|rougeatres?|rouges?", "rouge"),
    (r"dore(e|es|s)?|citron|moutarde|safran|canaris?|jaunatres?|jaunes?", "jaune"),
    (r"emeraudes?|kaki|olives?|menthe|sapin|jade|pistache|verdatres?|vert(e|es|s)?", "vert"),
    (r"gros(se|ses)?|large(s)?|enormes?|immenses?|geant(e|es|s)?|maxi|grand(e|es|s)?", "grand"),
    (r"mini|minuscules?|petiot(e|es|s)?|riquiqui|petit(e|es|s)?", "petit"),
    (r"teintes?|coloris|couleurs", "couleur"),
]


def _norm(s: str) -> str:
    s = unicodedata.normalize("NFD", s.lower())
    return "".join(c for c in s if unicodedata.category(c) != "Mn")


def canon(text: str) -> str:
    """« Pose la grosse boîte azur sur la plateforme » -> « pose la grand cube bleu sur la plateau »."""
    t = _norm(text)
    for pattern, word in SYNONYMS:
        t = re.sub(rf"\b(?:{pattern})\b", word, t)
    return t


def _spec(text: str) -> dict:
    spec = {}
    for w in re.findall(r"[a-z]+", text):
        root = re.sub(r"(e?s|e)$", "", w)  # bleues -> bleu, grands -> grand, petite -> petit
        if root in COLORS or w in COLORS:
            spec["color"] = COLORS.get(root) or COLORS[w]
        if root in SIZES or w in SIZES:
            spec["size"] = SIZES.get(root) or SIZES[w]
        if w in SHAPES:
            spec["shape"] = w
    if "droite" in text:
        spec["side"] = "droite"
    elif "gauche" in text:
        spec["side"] = "gauche"
    elif "milieu" in text or "centr" in text:
        spec["side"] = "milieu"
    return spec


def parse(instruction: str) -> dict:
    t = canon(instruction)
    m = re.search(r"\b(sur|dans)\b", t)
    cube_txt, tray_txt = (t[:m.start()], t[m.end():]) if m else (t, "")
    goal = {"action": "place" if tray_txt else "take", "cube": _spec(cube_txt)}
    if not re.search(OBJECT, cube_txt):
        if not re.search(ACTION, cube_txt):
            raise Ambiguity("je ne trouve pas d'objet (cube ou boule) dans la consigne")
        named = re.search(NAMED, cube_txt)  # solve() demandera lequel, une fois la scène vue
        goal["cube"]["unknown"] = named.group(1) if named else "objet"
    if tray_txt:
        if "plateau" not in tray_txt:
            raise Ambiguity("la destination n'est pas un plateau")
        goal["tray"] = _spec(tray_txt)
    return goal


ALLOWED = {"color": set(COLORS.values()), "size": {"petit", "grand"}, "side": {"gauche", "droite", "milieu"},
           "shape": set(SHAPES)}
OBJ_ONLY = ("size", "shape")  # critères qu'un plateau n'a pas


def llm_value(v):
    """« bleue », « Grandes », « boules » rendus par l'agent Oreus -> vocabulaire de la perception."""
    return canon(v).strip() if isinstance(v, str) else v


def from_llm(answer: dict) -> dict:
    """Valide l'objectif rendu par l'agent Oreus : seules passent les valeurs que la perception sait reconnaître."""
    if "question" in answer:
        raise Ambiguity(str(answer["question"]))
    action = answer.get("action")
    if action not in ("place", "take"):
        raise ValueError(f"action inconnue : {action!r}")
    goal = {"action": action}
    for key in ("cube", "tray") if action == "place" else ("cube",):
        spec = answer.get(key)
        if not isinstance(spec, dict):
            raise ValueError(f"{key} manquant dans {answer}")
        spec = {k: llm_value(v) for k, v in spec.items() if v is not None}
        for k, v in spec.items():
            if v not in ALLOWED.get(k, ()) or (key == "tray" and k in OBJ_ONLY):
                raise ValueError(f"{key}.{k} = {v!r} non reconnu")
        goal[key] = spec
    return goal


def fits(obj: dict, spec: dict) -> bool:
    """L'objet a-t-il la couleur, la taille et la forme demandées ? (objet sans forme connue = cube)"""
    return all((obj.get("shape", "cube") if k == "shape" else obj.get(k)) == v
               for k, v in spec.items() if k in ("color", "size", "shape"))


def same_sort(a: dict, b: dict) -> bool:
    """Même couleur, même taille, même forme : de quoi retrouver un objet d'une perception à l'autre."""
    return fits(a, {k: b.get(k, "cube" if k == "shape" else None) for k in ("color", "size", "shape")})


PIN_RADIUS = 0.04  # m: an object chosen by the operator is found again within 4 cm of where it was perceived


def plural_of(words: str) -> str:
    """« plateau » -> « plateaux », « petite boule bleue » -> « petites boules bleues »."""
    return " ".join(w if w.endswith(("s", "x")) else w + ("x" if w.endswith("au") else "s") for w in words.split())


def offer(e: Ambiguity, what: str, cands: list[dict], objs: list[dict]) -> Ambiguity:
    """Attaches to a question the objects the operator can choose from: the short descriptions kept for typed answers
    (options) and the perceived objects themselves, with their real identifiers (candidates)."""
    e.what, e.options, e.candidates = what, options(cands, objs, what), candidates(cands, objs, what)
    return e


def select(objs: list[dict], spec: dict, what: str) -> dict:
    """Filtre par couleur/taille/forme, puis départage par côté (gauche/droite = image du dessus).

    An object chosen by the operator in a clarification is pinned by its perceived position ("at", see choice_goal):
    it is the object of the same sort found nearest to that position, within PIN_RADIUS."""
    if "at" in spec:
        near = [o for o in objs if fits(o, spec) and _dist(o, spec["at"]) < PIN_RADIUS]
        if near:
            return min(near, key=lambda o: _dist(o, spec["at"]))
        ref = spec.get("id") or describe(spec, what)
        e = NotFound(f"Je ne retrouve plus {ref} à l'endroit où vous l'avez choisi : la scène a changé. "
                     f"Lequel dois-je utiliser maintenant ?")
        raise offer(e, what, [o for o in objs if fits(o, spec)] or objs, objs)
    cands = [o for o in objs if fits(o, spec)]
    cands.sort(key=lambda o: o["px"][0])
    side = spec.get("side")
    if cands and side == "gauche":
        cands = cands[:1]
    elif cands and side == "droite":
        cands = cands[-1:]
    elif cands and side == "milieu":
        if len(cands) % 2 == 0:
            raise Ambiguity(f"pas de {what} au milieu parmi {len(cands)}")
        cands = [cands[len(cands) // 2]]
    if not cands:
        attrs = {k: v for k, v in spec.items() if k in ("color", "size", "shape", "side")}
        if not objs:
            raise NotFound(f"Je ne vois aucun {what} sur la table : il n'y a rien à utiliser pour cette consigne.")
        e = NotFound(f"Je ne vois pas {describe(attrs, what)} sur la table. Voici les {plural_of(what)} que je vois : "
                     f"lequel voulez-vous utiliser ?" if attrs else f"Je ne trouve pas de {what} pour cette consigne : "
                     f"lequel voulez-vous utiliser ?")
        raise offer(e, what, objs, objs)  # proposer ce qui est visible
    if len(cands) > 1:
        attrs = {k: v for k, v in spec.items() if k in ("color", "size", "shape")}
        label = describe(attrs, what)[3:] if attrs else what
        e = Ambiguity(f"Je vois {len(cands)} {plural_of(label)} qui correspondent "
                      f"à la consigne ({', '.join(o['id'] for o in cands)}) : lequel dois-je utiliser ?")
        raise offer(e, what, [o for o in objs if fits(o, spec)], objs)
    return cands[0]


# object selection modes, chosen in the chat UI and sent with every instruction
MANUAL, BYPASS = "manual", "bypass"
SELECTION_MODES = (MANUAL, BYPASS)
FOCUS_RADIUS = 0.03  # m: an object still within 3 cm of where the user last designated it is that same object
TIE_MARGIN = 0.01    # m: two candidates closer than 1 cm in distance to the gripper are a tie, not a choice


def placed_in(obj: dict, trays: list[dict]) -> dict | None:
    """The tray the object already sits in, if any (an object in a tray has been placed: it is not to be picked)."""
    return next((t for t in trays if point_in_tray(obj["xyz"], t)), None)


def _dist(obj: dict, ref) -> float:
    return ((obj["xyz"][0] - ref[0]) ** 2 + (obj["xyz"][1] - ref[1]) ** 2) ** 0.5


def resolve(objs: list[dict], spec: dict, what: str, *, trays: list[dict] | None = None, ref_xy=None,
            focus: dict | None = None, near: str = "de la pince") -> tuple[dict, str]:
    """Bypass All: picks the object the instruction means without asking, when the scene makes it clear.

    Criteria, in order: the user's description (colour, size, shape, then side), availability (an object already in a
    tray is excluded when trays are given), the object the user designated earlier in the conversation (focus), then
    proximity to ref_xy (the gripper for an object to pick; near names it in the explanation). Never an arbitrary
    choice: with no eligible object it raises NotFound, and when nothing separates the candidates (proximity tie,
    unknown gripper position) it raises Ambiguity, exactly like select(). Returns (object, one-sentence explanation shown to the user).
    """
    plural = what + ("x" if what.endswith("au") else "s")
    attrs = {k: v for k, v in spec.items() if k in ("color", "size", "shape")}
    label = describe(attrs, what)[3:] if attrs else plural
    matching = [o for o in objs if fits(o, attrs)]
    eligible = [o for o in matching if trays is None or placed_in(o, trays) is None]
    if matching and not eligible:
        e = NotFound(f"Tous les {plural} qui correspondent à « {label} » ({len(matching)}) sont déjà posés sur un "
                     f"plateau : aucun n'est disponible pour cette consigne, je n'agis pas.")
        e.what, e.options, e.candidates = what, [], []  # nothing to offer: picking a placed object would undo the user's work
        raise e
    # the user's own description first: nothing matches (same answer as Manual Selection), a single eligible
    # object, or « le plus à gauche »… applied among the eligible objects
    chosen = None
    if not eligible or spec.get("side") or "at" in spec:  # « at »: the object the operator chose in a clarification
        chosen = select(eligible or objs, spec, what)
    elif len(eligible) == 1:
        chosen = eligible[0]
    skipped = len(matching) - len(eligible)
    excl = f", {skipped} déjà posé{'s' if skipped > 1 else ''} sur un plateau" if skipped else ""
    head = f"Mode Bypass All : {len(matching)} {plural if len(matching) > 1 else what} " \
           f"correspond{'ent' if len(matching) > 1 else ''} à « {label} »{excl}"
    if chosen is not None and "at" in spec:
        return chosen, f"{head} ; vous avez choisi {chosen['id']} : je le retrouve à sa place et je le prends."
    if chosen is not None:
        why = f"la consigne dit « {SIDE_TXT[spec['side']]} »" if spec.get("side") and len(eligible) > 1 else \
            "c'est le seul disponible"
        return chosen, f"{head} ; {why} : je prends {chosen['id']}."
    if focus is not None:
        again = [o for o in eligible if same_sort(o, focus) and _dist(o, focus["xyz"]) <= FOCUS_RADIUS]
        if len(again) == 1:
            return again[0], (f"{head} ; vous avez désigné {again[0]['id']} plus tôt dans la conversation et il est "
                              f"toujours à sa place : je reprends celui-là.")
    ranked = sorted(eligible, key=lambda o: _dist(o, ref_xy)) if ref_xy is not None else []
    if len(ranked) >= 2 and _dist(ranked[1], ref_xy) - _dist(ranked[0], ref_xy) >= TIE_MARGIN:
        best, second = ranked[0], ranked[1]
        return best, (f"{head} ; je choisis sans vous demander {best['id']}, le plus proche {near} "
                      f"({_dist(best, ref_xy) * 100:.1f} cm contre {_dist(second, ref_xy) * 100:.1f} cm pour le suivant).")
    tied = ranked[:2] if ranked else eligible
    why = f"je ne connais pas la position {near}" if ref_xy is None else \
        f"{tied[0]['id']} et {tied[1]['id']} sont à la même distance {near} (moins de {TIE_MARGIN * 100:.0f} cm d'écart)"
    e = Ambiguity(f"Mode Bypass All : {len(eligible)} {plural} disponibles correspondent à « {label} » et rien ne "
                  f"permet d'en choisir un sûrement ({why}) : lequel ?")
    raise offer(e, what, eligible, eligible)


def precise(goal: dict, key: str, answer: str) -> dict | None:
    """Réponse tapée à « lequel ? » (« celui de gauche », « le grand rouge ») -> objectif précisé ;
    None si le message est une nouvelle consigne ou ne désigne rien."""
    t = canon(answer)
    if re.search(ACTION, t) or re.search(r"\b(sur|dans)\b", t):
        return None
    spec = {k: v for k, v in _spec(t).items() if not (key == "tray" and k in OBJ_ONLY)}
    if not spec:
        return None
    return {**goal, key: {**{k: v for k, v in goal[key].items() if k != "unknown"}, **spec}}


def options(cands: list[dict], objs: list[dict], what: str) -> list[dict]:
    """Une description par candidat qui le désigne seul parmi objs (couleur, taille, forme, puis côté).
    shortcut: au-delà de 3 objets identiques, ceux du milieu n'ont pas de description ; les désigner autrement si besoin."""
    out = []
    for o in cands:
        spec = {k: o[k] for k in ("color", "size") if o.get(k) and not (what == "plateau" and k in OBJ_ONLY)}
        if what != "plateau" and o.get("shape") == "boule":
            spec["shape"] = "boule"
        twins = sorted((t for t in objs if fits(t, spec)), key=lambda t: t["px"][0])
        if len(twins) > 1:
            i = twins.index(o)
            side = "gauche" if i == 0 else "droite" if i == len(twins) - 1 else \
                "milieu" if len(twins) == 3 else None
            if side is None:
                continue
            spec["side"] = side
        if spec not in out:
            out.append(spec)
    return out


def candidates(cands: list[dict], objs: list[dict], what: str) -> list[tuple[dict, dict]]:
    """Every candidate object with the description that names it among objs (as options(), without leaving any out:
    the middle ones of 4+ identical objects get no side and are named by their rank from the left)."""
    out = []
    for o in sorted(cands, key=lambda c: c["px"][0]):
        spec = {k: o[k] for k in ("color", "size") if o.get(k) and not (what == "plateau" and k in OBJ_ONLY)}
        if what != "plateau" and o.get("shape") == "boule":
            spec["shape"] = "boule"
        twins = sorted((t for t in objs if fits(t, spec)), key=lambda t: t["px"][0])
        if len(twins) > 1 and o in twins:
            i = twins.index(o)
            side = "gauche" if i == 0 else "droite" if i == len(twins) - 1 else "milieu" if len(twins) == 3 else None
            spec["side"] = side or f"rang {i + 1}"
        out.append((o, spec))
    return out


def choice_label(spec: dict, what: str) -> str:
    """« Le petit cube rouge le plus à gauche », « Le cube rouge, 2e en partant de la gauche »."""
    rank = spec.get("side", "")
    if rank.startswith("rang "):
        n = int(rank.split()[1])
        text = f"{describe({k: v for k, v in spec.items() if k != 'side'}, what)}, {n}e en partant de la gauche"
    else:
        text = describe(spec, what)
    return text[0].upper() + text[1:]


def choice_card(obj: dict, spec: dict, what: str, trays: list[dict] | None = None) -> dict:
    """What a selection card shows for one perceived object: its real identifier, a name, a short description and the
    details that tell it apart from the others (size, shape, side, where it sits)."""
    tray = placed_in(obj, trays) if trays and what != "plateau" else None
    shape = "plateau" if what == "plateau" else obj.get("shape", "cube")
    side = spec.get("side", "")
    where = (f"{n}e en partant de la gauche" if (n := side.removeprefix("rang ")) != side else
             SIDE_TXT.get(side, "") if what != "plateau" else {"gauche": "de gauche", "droite": "de droite",
                                                               "milieu": "du milieu"}.get(side, ""))
    details = [d for d in (obj.get("size", "").capitalize() if what != "plateau" else "",
                           where[0].upper() + where[1:] if where else "",
                           f"Dans le plateau {tray['color']}" if tray else ("Sur la table" if what != "plateau" else ""))
               if d]
    card = {"id": obj["id"], "label": choice_label(spec, what), "kind": shape, "color": obj.get("color"),
            "size": obj.get("size"), "description": " · ".join(details), "placed": bool(tray)}
    if obj.get("xyz"):
        card["xyz"] = [round(float(c), 3) for c in obj["xyz"][:2]]
    return card


def choice_goal(goal: dict, key: str, obj: dict, spec: dict) -> dict:
    """The instruction resumed with the object the operator chose: pinned by its real identifier and its perceived
    position (select() finds it again there), with the attributes that describe it."""
    pinned = {k: v for k, v in spec.items() if k != "side"}
    pinned.update(id=obj["id"], at=[float(c) for c in obj["xyz"][:2]])
    return {**goal, key: pinned}


SIDE_TXT = {"gauche": "le plus à gauche", "droite": "le plus à droite", "milieu": "du milieu"}


FEMININE = {"bleu": "bleue", "vert": "verte", "grand": "grande", "petit": "petite"}  # rouge, jaune : inchangés


def noun(obj: dict, what: str = "cube") -> str:
    """{'size': 'petit', 'shape': 'boule', 'color': 'bleu'} -> « petite boule bleue » : accordé, sans article."""
    fem = what == "cube" and obj.get("shape") == "boule"
    agree = (lambda w: FEMININE.get(w, w)) if fem else (lambda w: w)
    words = [agree(obj.get("size")), "boule" if fem else what, agree(obj.get("color"))]
    return " ".join(w for w in words if w)


def describe(spec: dict, what: str) -> str:
    """{'color': 'jaune', 'size': 'grand'} -> « le grand cube jaune » (pour expliquer, pas pour décider)."""
    if spec.get("unknown"):
        return "cet objet" if spec["unknown"] == "objet" else f"l'objet « {spec['unknown']} »"
    fem = what == "cube" and spec.get("shape") == "boule"
    words = ["la" if fem else "le", noun(spec, what)]
    if spec.get("side"):
        side = (SIDE_TXT[spec["side"]] if what == "cube" or spec.get("color") else
                {"gauche": "de gauche", "droite": "de droite", "milieu": "du milieu"}[spec["side"]])
        words.append(side.replace("le plus", "la plus") if fem else side)
    return " ".join(words)


def describe_goal(goal: dict) -> str:
    cube = describe(goal["cube"], "cube")
    return f"déposer {cube} sur {describe(goal['tray'], 'plateau')}" if goal["action"] == "place" else f"prendre {cube}"


def describe_scene(scene: dict) -> str:
    cubes = ", ".join(noun(c) for c in scene["cubes"]) or "aucun"
    trays = ", ".join(t["color"] for t in scene["trays"]) or "aucun"
    return f"{len(scene['cubes'])} objet(s) ({cubes}) et {len(scene['trays'])} plateau(x) ({trays})"


def explain_choice(objs: list[dict], spec: dict, what: str, chosen: dict) -> str:
    """Pourquoi select() a retenu cet objet, en une phrase."""
    attrs = {k: v for k, v in spec.items() if k in ("color", "size", "shape")}
    cands = [o for o in objs if fits(o, attrs)]
    plural = what + ("x" if what.endswith("au") else "s")
    if not attrs:
        head = f"La consigne ne donne pas la couleur du {what} : je compare les {len(cands)} {plural} visibles"
    else:
        head = f"Parmi les {len(objs)} {plural} visibles, {len(cands)} " \
               f"{'correspond' if len(cands) == 1 else 'correspondent'} à « {describe(attrs, what)[3:]} »"
    if "at" in spec:
        return f"Vous avez choisi {chosen['id']} : je le retrouve à sa place sur l'image du dessus et je le prends."
    if len(cands) > 1 and spec.get("side"):
        return f"{head} ; la consigne dit « {SIDE_TXT[spec['side']]} » : je prends celui-là sur l'image du dessus ({chosen['id']})."
    return f"{head} : c'est {chosen['id']}, sans ambiguïté."


def find_same(scene: dict, cube: dict, max_dist: float = 0.03) -> dict | None:
    """Retrouve un cube (même couleur et taille) près de sa position précédente."""
    best = None
    for c in scene["cubes"]:
        if same_sort(c, cube):
            d = ((c["xyz"][0] - cube["xyz"][0]) ** 2 + (c["xyz"][1] - cube["xyz"][1]) ** 2) ** 0.5
            if d <= max_dist and (best is None or d < best[0]):
                best = (d, c)
    return best[1] if best else None


# géométrie de prise (m) : la pointe donnée par la cinématique est le bout de la mâchoire FIXE
GRASP_HEIGHT = 0.020   # pointe 2 cm au-dessus de la surface ; la mâchoire mobile fermée descend plus bas que la fixe :
                       # sous ~1,2 cm, MoveIt la voit dans la table et refuse ensuite tout mouvement (départ en collision)
JAW_OFFSET = 0.004     # demi-épaisseur de la mâchoire fixe : du repère pointe à sa face de serrage
APPROACH = 0.05        # marge d'approche au-dessus de l'objet
# près de la base, la pince verticale ne monte pas si haut (poignet en butée) : marges de repli, la plus basse
# laisse encore ~1 cm entre le bas des mâchoires (~1,6 cm sous la pointe) et le dessus de l'objet
APPROACH_FALLBACK = (0.04, 0.03, 0.025)
RELEASE_GAP = 0.006    # le cube est lâché quelques mm au-dessus du plateau
HELD_MIN = 0.22        # part minimale de la couleur du cube entre les mâchoires (caméra de pince)
# boules (mesuré sur la sandbox) : seule la mâchoire droite bouge. Centrée entre les mâchoires ouvertes, la boule
# roulait ~2,5 cm devant elle ; serrée jusqu'à 0°, elle était éjectée au levage ; à 2 cm, la mâchoire fixe ne
# touchait que sa calotte et la chassait vers le bas
BALL_GAP = 0.004       # jeu entre la mâchoire fixe et la boule à la descente (2 mm : la mâchoire la heurte)
BALL_BELOW_EQUATOR = 0.003  # pointe sous l'équateur : les mâchoires serrent la boule, pas sa calotte
BALL_FLOOR = 0.012     # pointe la plus basse : plus bas, pince fermée, MoveIt la voit dans la table et refuse de lever
BALL_CONTACT = {"petit": 17.0, "grand": 25.0}  # angle où la mâchoire droite bute sur la boule
BALL_SQUEEZE = 2.0     # degrés de fermeture au-delà du contact : assez pour tenir, pas pour éjecter
BALL_HELD_MIN = 0.12   # part de couleur d'une boule tenue : petite ~17 %, grande ~35-40 % (mesuré)


def grip(obj: dict, cfg) -> tuple[float, float, float]:
    """(largeur passée à jaw_pose, hauteur de la pointe au-dessus de la surface, angle de fermeture) pour l'objet."""
    if obj.get("shape") == "boule":
        r = obj["height_mm"] / 2000
        return 2 * (r + BALL_GAP), max(BALL_FLOOR, r - BALL_BELOW_EQUATOR), BALL_CONTACT[obj["size"]] - BALL_SQUEEZE
    return (cfg.cube_large if obj["size"] == "grand" else cfg.cube_small), GRASP_HEIGHT, cfg.gripper_closed


def jaw_pose(rb, center_xy, z_tip: float, side: float, yaw: float) -> dict:
    """Articulations qui mettent l'objet (centre center_xy) entre les mâchoires, pince verticale.

    La mâchoire mobile s'ouvre vers -x local : la pointe (mâchoire fixe) est décalée du centre de side / 2 dans ce
    sens. side = côté du cube (la mâchoire fixe longe une face), ou écart des mâchoires ouvertes pour centrer une boule.
    """
    _, R = rb.plan(center_xy[0], center_xy[1], z_tip, yaw)
    open_dir = -R[:2, 0] / max(np.linalg.norm(R[:2, 0]), 1e-6)
    tip = np.array(center_xy) - open_dir * (side / 2 + JAW_OFFSET)
    q, _ = rb.plan(tip[0], tip[1], z_tip, yaw)
    return q


def above_pose(rb, center_xy, z_top: float, side: float, yaw: float) -> tuple[dict, dict | None]:
    """Pose d'approche au-dessus de l'objet, et pose de passage en hauteur quand l'approche a dû descendre.

    Approche : APPROACH si atteignable, sinon la plus haute marge de repli atteignable. Dans ce cas (près de la base,
    poignet en butée) l'objet tenu passerait bas au-dessus de ses voisins : la pose de passage remet la pointe à
    APPROACH en l'écartant de la base juste assez pour l'atteindre (None si rien n'est atteignable)."""
    for margin in (APPROACH, *APPROACH_FALLBACK):
        try:
            q = jaw_pose(rb, center_xy, z_top + margin, side, yaw)
            break
        except MotionError as e:
            err = e
    else:
        raise err
    if margin == APPROACH:
        return q, None
    tip = rb.kin.frame(q)[0][:2]
    out = tip / max(np.linalg.norm(tip), 1e-6)  # la base est à l'origine du repère robot
    for shift in (0.01, 0.02, 0.03, 0.05):
        try:
            return q, rb.plan(*(tip + out * shift), z_top + APPROACH, yaw)[0]
        except MotionError:
            pass
    return q, None


def move_steps(cube: dict, tray: dict | None = None) -> list[str]:
    """Libellés du plan d'action pour un objet : saisir, puis, s'il y a un plateau, le déplacer et le poser."""
    c = describe(cube, "cube")
    if tray is None:
        return [f"Saisir {c}"]
    t = describe(tray, "plateau")
    return [f"Saisir {c}", f"Déplacer {c} vers {t}", f"Poser {c} dans {t}"]


def the(obj: dict) -> str:
    """« le cube » ou « la boule », pour les messages de l'agent."""
    return "la boule" if obj.get("shape") == "boule" else "le cube"


def holds(ctx, cube: dict, angle: float | None, label: str) -> tuple[bool, float, bool]:
    """Caméra de pince et angle des mâchoires : le cube est-il entre les mâchoires ? Rend (tenu, part de couleur, vide)."""
    frac = ctx.held_fraction(cube["color"], label)
    # pince arrivée à sa consigne = rien ne l'a arrêtée entre les mâchoires (une boule l'arrête au contact)
    empty = angle is not None and angle < grip(cube, ctx.cfg)[2] + (1.0 if cube.get("shape") == "boule" else 3.0)
    ctx.log("saisie", f"{label} : angle de pince {angle if angle is None else round(angle, 1)}°, "
                      f"{frac:.0%} de {cube['color']} entre les mâchoires")
    return frac > held_min(cube) and not empty, frac, empty


def held_min(obj: dict) -> float:
    """Part minimale de la couleur entre les mâchoires : une petite boule tenue n'en montre que ~17 % (mesuré)."""
    return BALL_HELD_MIN if obj.get("shape") == "boule" else HELD_MIN


def check_transport(ctx, cube: dict) -> bool:
    """Bras au-dessus du plateau, avant d'ouvrir : le cube est-il toujours dans la pince ?"""
    held, frac, empty = holds(ctx, cube, ctx.gripper_angle(), "pince au-dessus du plateau")
    if held:
        ctx.log("vérification", "cube toujours tenu au-dessus du plateau")
        ctx.think(f"Au-dessus du plateau, la caméra de la pince voit encore {frac:.0%} de {cube['color']} entre les "
                  f"mâchoires : {the(cube)} n'a pas glissé de la pince pendant le transport, je {the(cube)[:2]} pose.")
        return True
    ctx.log("vérification", "cube perdu pendant le transport")
    ctx.think(("Les mâchoires se sont refermées à fond" if empty else
               f"La caméra de la pince ne voit plus que {frac:.0%} de {cube['color']}")
              + f" : {the(cube)} a glissé de la pince pendant le transport. Je n'ouvre pas la pince et je regarde la table.")
    return False


def pick(ctx, cube: dict, max_attempts: int = 3) -> tuple[dict | None, float | None, str | None]:
    """Saisit le cube, contrôle par la caméra de pince, reprend sur échec. Rend (cube tenu, angle de pince, cause)."""
    cfg, rb = ctx.cfg, ctx.robot
    for attempt in range(1, max_attempts + 1):
        x, y, z_top = cube["xyz"]
        yaw = -cube["yaw_img_deg"] % 90  # image -> robot : les axes sont échangés et inversés
        # un cube : la mâchoire fixe longe une face ; une boule : la mâchoire fixe à BALL_GAP d'elle, la mobile la
        # pousse à peine avant de la serrer (voir grip)
        width, height, close = grip(cube, cfg)
        ball = cube.get("shape") == "boule"
        q_grasp = jaw_pose(rb, (x, y), cfg.z_table + height, width, yaw)
        q_above, q_high = above_pose(rb, (x, y), z_top, width, yaw)
        ctx.log("plan", f"essai {attempt} : saisie du cube centré en ({x:.3f}, {y:.3f}), mâchoires à {yaw:.0f}°")
        size = f"{cube['height_mm']:.0f} mm de diamètre" if ball else f"{width * 1000:.0f} mm de côté"
        ctx.think(f"{'Premier essai' if attempt == 1 else f'Essai {attempt}'} : {the(cube)} ({size}) est à "
                  f"{x * 100:.1f} cm devant et {y * 100:+.1f} cm de côté. J'oriente les mâchoires à {yaw:.0f}°"
                  + (f", je pose la mâchoire fixe à {BALL_GAP * 1000:.0f} mm d'elle pour que la mobile ne la fasse pas "
                     f"rouler, je descends la pointe à {height * 1000:.0f} mm de la table, sous son équateur, et je ne "
                     f"ferme qu'à {close:.0f}° pour la serrer sans l'éjecter." if ball else
                     f" sur ses faces, j'approche par le dessus puis je descends à {height * 100:.0f} cm de la table "
                     f"pour ne pas la toucher."))
        rb.gripper(cfg.gripper_open)
        rb.go(q_above, "au-dessus du cube :")
        rb.go(q_grasp, "en position de saisie :")
        angle = rb.gripper(close)
        rb.go(q_above, "cube levé :")
        # vérification par la caméra de pince, cube levé : on ne replie PAS le bras cube en main (il accroche le rebord)
        held, frac, empty = holds(ctx, cube, angle, f"pince après saisie et levée (essai {attempt})")
        if held:
            ctx.log("vérification", "saisie réussie : le cube est entre les mâchoires")
            if q_high:  # approche basse près de la base : on remonte avant le transport, à l'écart des voisins
                rb.go(q_high, "cube levé plus haut, écarté de la base :")
            ctx.think(f"Bras levé, la caméra de la pince voit {frac:.0%} de {cube['color']} entre les mâchoires (il en "
                      f"faut plus de {held_min(cube):.0%}) et la pince ne s'est pas refermée à fond : je tiens {the(cube)}.")
            return cube, angle, None
        last = attempt == max_attempts
        ctx.log("vérification", "saisie ratée" + ("" if last else " : nouvelle perception de la scène"))
        ctx.think(("La pince s'est refermée complètement : je n'ai rien attrapé." if empty else
                   f"Je ne vois que {frac:.0%} de {cube['color']} entre les mâchoires : je n'ai pas saisi {the(cube)}.")
                  + ("" if last else f" Je replie le bras et je regarde à nouveau la table, car {the(cube)} a pu bouger."))
        rb.gripper(cfg.gripper_open)
        if last:  # plus d'essai : une nouvelle perception ne servirait à rien ici
            break
        ctx.park()
        after = ctx.observe_stable(f"après saisie ratée (essai {attempt})")
        moved = find_same(after, cube, max_dist=0.10)
        if moved is None:
            ctx.think(f"Je ne retrouve plus {the(cube)} à moins de 10 cm de sa position : j'arrête plutôt que de deviner.")
            return None, None, "cube perdu de vue après une saisie ratée"
        shift = ((moved["xyz"][0] - x) ** 2 + (moved["xyz"][1] - y) ** 2) ** 0.5
        ctx.think(f"Je retrouve {the(cube)} à {shift * 100:.1f} cm de sa position précédente : je recommence la saisie.")
        cube = moved
    return None, None, f"saisie impossible après {max_attempts} essais"


def drop(ctx, cube: dict, tray: dict, xy=None, release: float | None = None) -> bool:
    """Pose le cube tenu dans le plateau, en xy (centre du plateau par défaut), puis dégage le bras.

    release : angle d'ouverture au lâcher ; une ouverture modérée évite de heurter les cubes voisins.
    Rend False, sans ouvrir, si la caméra de pince montre que le cube a glissé pendant le transport."""
    cfg, rb = ctx.cfg, ctx.robot
    width, height, _ = grip(cube, cfg)  # même hauteur de pointe qu'à la saisie : l'objet arrive à RELEASE_GAP du fond
    tx, ty = xy if xy is not None else tray["xyz"][:2]
    tz = tray["xyz"][2]
    yaw = -tray["angle_deg"] % 90
    q_drop = jaw_pose(rb, (tx, ty), tz + height + RELEASE_GAP, width, yaw)
    q_above, q_high = above_pose(rb, (tx, ty), tz + width, width, yaw)
    if q_high:  # plateau près de la base : on arrive en hauteur avant de descendre à l'approche basse
        rb.go(q_high, "au-dessus du plateau, en hauteur :")
    rb.go(q_above, "au-dessus du plateau :")
    if not check_transport(ctx, cube):
        return False
    rb.go(q_drop, "dépôt :")
    rb.gripper(cfg.gripper_open if release is None else release)
    rb.go(q_above, "dégagement :")
    if q_high:
        rb.go(q_high, "dégagement en hauteur :")
    return True


def solve(ctx, goal: dict, scene: dict, max_attempts: int = 3) -> dict:
    """Comprendre -> percevoir -> planifier -> agir -> vérifier, avec reprise sur échec de saisie."""
    if goal["cube"].get("unknown"):  # objet que la perception ne sait pas nommer : demander lequel, scène vue
        known = {k: v for k, v in goal["cube"].items() if k != "unknown"}
        cands = [o for o in scene["cubes"] if fits(o, known)] or scene["cubes"]
        e = Ambiguity(f"Je ne sais pas reconnaître {describe(goal['cube'], 'cube')} : je ne vois que des cubes et des "
                      f"boules. Lequel voulez-vous dire ? Choisissez-le ci-dessous ou situez-le (à gauche, à droite, "
                      f"au milieu, le grand, le rouge…).")
        raise offer(e, "cube", cands, scene["cubes"])
    session = getattr(ctx, "session", None)
    if getattr(ctx, "selection_mode", MANUAL) == BYPASS:
        # Bypass All: the agent settles an ambiguous reference itself from the perceived scene, or still asks
        cube, why_cube = resolve(scene["cubes"], goal["cube"], "cube", trays=scene["trays"],
                                 ref_xy=ctx.gripper_xy(), focus=getattr(session, "focus", None))
        tray, why_tray = resolve(scene["trays"], goal["tray"], "plateau", ref_xy=cube["xyz"][:2],
                                 near=f"de {cube['id']}") if goal["action"] == "place" else (None, None)
        ctx.log("décision", f"mode Bypass All : cube visé : {cube['id']} en {cube['xyz']}"
                + (f", plateau visé : {tray['id']} en {tray['xyz']}" if tray else ""))
        ctx.think(why_cube)
        if tray:
            ctx.think(why_tray)
    else:
        cube = select(scene["cubes"], goal["cube"], "cube")
        tray = select(scene["trays"], goal["tray"], "plateau") if goal["action"] == "place" else None
        ctx.log("décision", f"cube visé : {cube['id']} en {cube['xyz']}" + (f", plateau visé : {tray['id']} en {tray['xyz']}" if tray else ""))
        ctx.think(explain_choice(scene["cubes"], goal["cube"], "cube", cube))
        if tray:
            ctx.think(explain_choice(scene["trays"], goal["tray"], "plateau", tray))
    if session is not None:  # conversation context: the object the user's instruction last designated
        session.focus = dict(cube)

    target = cube
    steps = move_steps(cube, tray)
    ctx.plan_steps(*steps, "Vérifier le résultat")
    for transport in (1, 2):
        ctx.step(steps[0])
        cube, _, cause = ctx.pick(cube, max_attempts)
        if cube is None:
            ctx.step(steps[0], "failed")
            return {"ok": False, "cause": cause}
        if goal["action"] == "take":
            ctx.step("Vérifier le résultat")
            ctx.think(f"Contrôle final : la caméra de la pince confirme que je tiens {the(cube)}, bras levé. La consigne "
                      f"demandait seulement de {the(cube)[:2]} prendre : c'est fait, je le garde en main.")
            return {"ok": True, "cube": cube}
        ctx.think(f"Je transporte {the(cube)} au-dessus de {tray['id']} ; avant d'ouvrir je vérifie à la caméra de pince "
                  f"que je {the(cube)[:2]} tiens toujours, puis je {the(cube)[:2]} pose à {RELEASE_GAP * 1000:.0f} mm du fond et je replie le bras "
                  f"pour que la caméra du dessus voie le résultat.")
        ctx.step(steps[1])
        if ctx.drop(cube, tray):
            ctx.step(steps[2], "done")
            break
        ctx.step(steps[1], "failed")
        ctx.step("Retrouver l'objet tombé")
        ctx.park()
        fallen = ctx.observe_stable("après la chute du cube en transport")
        # le cube tombé est celui de même sorte qui n'est plus à une place connue ; le plus proche du plateau
        loose = [c for c in fallen["cubes"] if same_sort(c, cube) and find_same(scene, c, max_dist=0.015) is None]
        if not loose or transport == 2:
            return {"ok": False, "cause": "le cube a glissé de la pince pendant le transport"
                                          + ("" if loose else " et je ne le retrouve pas sur la table")}
        cube = min(loose, key=lambda c: (c["xyz"][0] - tray["xyz"][0]) ** 2 + (c["xyz"][1] - tray["xyz"][1]) ** 2)
        ctx.think(f"Je retrouve {the(cube)} au sol en ({cube['xyz'][0]:.3f}, {cube['xyz'][1]:.3f}) : je le reprends.")
    else:
        return {"ok": False, "cause": "le cube a glissé de la pince pendant le transport"}
    ctx.step("Vérifier le résultat")
    ctx.park()
    final = ctx.observe("contrôle final")
    tx, ty = tray["xyz"][:2]
    placed = [c for c in final["cubes"] if same_sort(c, cube) and point_in_tray(c["xyz"], tray)]
    # les autres cubes doivent être restés à leur place (2 cm de tolérance de perception)
    bumped = [c for c in scene["cubes"] if c is not target and find_same(final, c, max_dist=0.02) is None]
    others = (f" Les {len(scene['cubes']) - 1} autres objets n'ont pas bougé." if not bumped else
              f" Attention : {', '.join(noun(c) for c in bumped)} a/ont bougé de plus de 2 cm.")
    if placed:
        ctx.log("vérification", f"réussi : {placed[0]['id']} est dans {tray['id']}"
                                + (f" ; déplacés par mégarde : {[c['id'] for c in bumped]}" if bumped else ""))
        gap = ((placed[0]["xyz"][0] - tx) ** 2 + (placed[0]["xyz"][1] - ty) ** 2) ** 0.5
        ctx.think(f"Contrôle final sur l'image du dessus : {the(cube)} est dans le plateau, à {gap * 100:.1f} cm de son "
                  f"centre : la tâche est faite.{others}")
        return {"ok": True, "cube": cube, "tray": tray}
    ctx.think(f"Contrôle final sur l'image du dessus : je ne vois pas {the(cube)} dans le plateau visé.{others}")
    return {"ok": False, "cause": "le cube n'est pas dans le plateau visé après le dépôt", "cube": cube, "tray": tray}
