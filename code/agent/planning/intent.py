"""Analyse de consigne en français : texte -> but structuré, ambiguïté détectée.

Parser à règles, couvrant les neuf scénarios et leurs variations courantes.
Un LLM prendra le relais pour les consignes hors règles (interface dans llm.py),
mais le but STRUCTURÉ reste le même objet pour le planificateur.

Le but :
  action    : "deposit" | "take" | "sort"
  target    : filtres du cube visé (couleur, taille, ordinal, relations spatiales, exceptions)
  destination : "same-color" | par couleur | "left" | "right" | par taille (grand->X, petit->Y)
  rules     : texte des règles annoncées (S8)
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

from agent.world import Color


@dataclass
class Target:
    color: Color | None = None
    size: str | None = None            # "grand" | "petit"
    ordinal: int | None = None         # "le troisième" -> 3
    from_left: bool = False            # "à gauche du"
    nearest_of: Color | None = None    # "le plus près du cube jaune"
    nearest_last: bool = False         # "du dernier jaune"
    rightmost: bool = False            # "le plus à droite"
    exclude_rightmost_color: Color | None = None  # "sauf le bleu le plus à droite"

    def describe(self) -> str:
        parts = []
        if self.size:
            parts.append(self.size)
        if self.color:
            parts.append(self.color.value)
        if self.ordinal:
            parts.append(f"n°{self.ordinal} depuis la gauche")
        if self.nearest_of:
            parts.append(f"le plus près du {self.nearest_of.value}")
        if self.rightmost:
            parts.append("le plus à droite")
        return " ".join(parts) or "non précisé"


@dataclass
class Destination:
    kind: str = "same-color"           # "same-color" | "color" | "side" | "by-size"
    color: Color | None = None
    side: str | None = None            # "left" | "right"
    large_to: Color | None = None      # grands -> plateau X
    small_to: Color | None = None      # petits -> plateau Y

    def describe(self) -> str:
        if self.kind == "same-color":
            return "plateau de même couleur"
        if self.kind == "color":
            return f"plateau {self.color.value if self.color else '?'}"
        if self.kind == "side":
            return f"plateau de {self.side}"
        if self.kind == "by-size":
            return (f"grands -> {self.large_to.value if self.large_to else '?'}, "
                    f"petits -> {self.small_to.value if self.small_to else '?'}")
        return "non précisé"


@dataclass
class Ambiguity:
    reason: str
    candidates: list[str] = field(default_factory=list)


@dataclass
class Goal:
    action: str = "deposit"
    target: Target = field(default_factory=Target)
    destination: Destination = field(default_factory=Destination)
    rules: str = ""
    verify_required: bool = False
    ask_if_ambiguous: bool = False
    ambiguity: Ambiguity | None = None
    raw: str = ""

    def describe(self) -> str:
        verb = {"deposit": "déposer", "take": "prendre", "sort": "ranger"}[self.action]
        return f"{verb} {self.target.describe()} sur {self.destination.describe()}"


COLOR_WORDS = {m.value: m for m in Color}
_ORDINALS = {"premier": 1, "deuxième": 2, "deuxieme": 2, "troisième": 3, "troisieme": 3,
             "quatrième": 4, "quatrieme": 4, "cinquième": 5, "cinquieme": 5, "dernier": None}


def parse(text: str) -> Goal:
    """Texte français -> Goal. Couvre les consignes des neuf scénarios."""
    t = text.lower().strip()
    g = Goal(raw=text)
    g.target = _parse_target(t)
    g.destination = _parse_destination(t)
    g.action = _parse_action(t)
    # une destination « par taille » (grands -> X, petits -> Y) est un rangement
    if g.destination.kind == "by-size":
        g.action = "sort"
    g.verify_required = "vérifie" in t or "vérifier" in t or "puis vérifie" in t
    g.ask_if_ambiguous = "si la consigne est ambigu" in t or "demande" in t and "précision" in t
    return g


def _parse_action(t: str) -> str:
    if "range" in t or "ranger" in t or "trier" in t:
        return "sort"
    if "prends" in t or "prendre" in t:
        return "take"
    return "deposit"


def _parse_target(t: str) -> Target:
    tg = Target()
    for word, color in COLOR_WORDS.items():
        m = re.search(rf"\b{word}\b", t)
        if m:
            # la couleur appartient-elle à une relation ou à la destination ?
            before = t[:m.start()]
            if before.endswith(("plateau ", "plateau de ", "sur le ", "sur ", "au ", "de ", "du ")):
                continue   # c'est la destination (plateau rouge, sur le bleu...)
            if f"près du {word}" in t or f"près de la {word}" in t or f"près du cube {word}" in t:
                tg.nearest_of = color
            elif tg.color is None:
                tg.color = color
    if re.search(r"\bgrand[s]?\b", t):
        tg.size = "grand"
    if re.search(r"\bpetit[s]?\b", t):
        tg.size = "petit"
    for word, n in _ORDINALS.items():
        if n is None and f"du dernier" in t:
            tg.nearest_last = True
        elif re.search(rf"\b{word}\b", t):
            tg.ordinal = n
    if "à gauche du" in t or "a gauche du" in t:
        tg.from_left = True
    if "le plus à droite" in t or "plus a droite" in t:
        tg.rightmost = True
    if "sauf" in t:
        # "sauf le bleu le plus à droite qui va sur le plateau jaune"
        m = re.search(r"sauf le (bleu|rouge|vert|jaune)", t)
        if m:
            tg.exclude_rightmost_color = COLOR_WORDS[m.group(1)]
            tg.rightmost = True
    return tg


def _parse_destination(t: str) -> Destination:
    d = Destination()
    # S7 : « ... sauf le bleu le plus à droite qui va sur le plateau jaune »
    # le rangement reste « par couleur », la couleur du plateau = celle de l'exception
    if "sauf" in t:
        m = re.search(r"va sur le plateau\s+(?:de\s+)?(bleu|rouge|vert|jaune)", t)
        if m:
            d.kind = "same-color"
            d.color = COLOR_WORDS[m.group(1)]
            return d
    if re.search(r"plateau[s]? de droite|plateau de droite", t):
        d.kind, d.side = "side", "right"
        return d
    if re.search(r"plateau[s]? de gauche", t):
        d.kind, d.side = "side", "left"
        return d
    # "grands cubes vont sur le plateau rouge" / "grands cubes sur le plateau rouge"
    m = re.search(r"grands?\s+cubes?\s+(?:vont\s+|sont\s+|:?\s*)?sur\s+(?:le\s+)?plateau\s+(bleu|rouge|vert|jaune)", t)
    if m:
        d.kind = "by-size"
        d.large_to = COLOR_WORDS[m.group(1)]
        m2 = re.search(r"petits?\s+(?:cubes?\s+)?(?:vont\s+|sont\s+|:?\s*)?sur\s+(?:le\s+plateau\s+|plateau\s+|le\s+)?(bleu|rouge|vert|jaune)", t)
        if m2:
            d.small_to = COLOR_WORDS[m2.group(1)]
        return d
    # "même couleur" / "par couleur"
    if "même couleur" in t or "meme couleur" in t or "par couleur" in t:
        d.kind = "same-color"
        return d
    # "plateau <couleur>" (dernière couleur citée après "plateau")
    m = re.search(r"plateau[s]?\s+(?:de\s+)?(bleu|rouge|vert|jaune)", t)
    if m:
        d.kind, d.color = "color", COLOR_WORDS[m.group(1)]
        return d
    return d


def disambiguate(goal: Goal, candidates: list) -> tuple[object | None, Ambiguity | None]:
    """Choisit UN cube parmi les candidats selon les relations du but.

    Rend (cube, None) si un choix est tranché, (None, Ambiguity) sinon.
    Les relations utilisent le monde (positions mesurées) : aucune valeur en dur.
    """
    from agent.world import WorldState

    if not candidates:
        return None, Ambiguity(reason="aucun cube ne correspond à la description")
    if len(candidates) == 1:
        return candidates[0], None

    pool = list(candidates)

    # la taille tranche d'abord
    if goal.target.size:
        pool = [c for c in pool if c.size.value == goal.target.size]
        if len(pool) == 1:
            return pool[0], None

    # "le plus près du cube X" / "du dernier X"
    if goal.target.nearest_of is not None or goal.target.nearest_last:
        if goal.target.nearest_of is not None:
            refs = [c for c in _all_cubes_of(pool) if c.color == goal.target.nearest_of]
        else:
            refs = [c for c in _all_cubes_of(pool) if c.color != _main_color(goal)]
            refs = refs[-1:] if refs else []
        if refs:
            ref = refs[0]
            pool = sorted(pool, key=lambda c: c.pose.distance_to(ref.pose))
            if len(pool) >= 2 and pool[0].pose.distance_to(ref.pose) < pool[1].pose.distance_to(ref.pose) - 0.001:
                return pool[0], None

    # "le plus à droite"
    if goal.target.rightmost:
        best = WorldState.rightmost(pool)
        if best is not None:
            return best, None

    # "le troisième à gauche du dernier X"
    if goal.target.ordinal:
        if goal.target.from_left:
            best = WorldState.nth_from_left(pool, goal.target.ordinal)
            if best is not None:
                return best, None
        else:
            best = WorldState.nth_from_left(pool, goal.target.ordinal)
            if best is not None:
                return best, None

    # rien ne tranche : ambiguïté réelle, l'agent doit demander
    return None, Ambiguity(
        reason=f"{len(pool)} cubes correspondent à la description, sans critère pour les départager",
        candidates=[c.id for c in pool],
    )


def _main_color(goal: Goal) -> Color | None:
    return goal.target.color


def _all_cubes_of(pool: list) -> list:
    """Pour les relations de référence, l'agent doit voir TOUS les cubes de la scène,
    pas seulement les candidats. Le monde est passé au planificateur ; ici on garde
    la référence via la closure du monde (set par le planificateur)."""
    return getattr(_all_cubes_of, "world_cubes", pool)


def set_reference_cubes(world_cubes: list) -> None:
    """Le planificateur passe la liste complète des cubes de la scène."""
    _all_cubes_of.world_cubes = world_cubes
