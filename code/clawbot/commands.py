"""Commandes adressées à l'agent lui-même, pas au bras : charger un scénario, afficher ou masquer les caméras, un flux
de caméra ou les statistiques.

Reconnues par mots-clés avant toute mission (elles n'ont pas besoin de l'agent Oreus). Une phrase qui n'en est pas une
rend None et part en mission.
"""
from __future__ import annotations

import re

from .challenges.manipulation import canon

CAMERAS = {"top": r"top|dessus|haut|du dessus|globale|principale|table",
           "gripper": r"pince|gripper|main|poignet|bras",
           "depth": r"profondeur|depth|relief|3d"}
SHOW = r"affiche|afficher|montre|montrer|active|activer|ouvre|ouvrir|allume|allumer|remets|remettre|voir|vois"
HIDE = r"masque|masquer|cache|cacher|ferme|fermer|eteins|eteindre|desactive|desactiver|retire|retirer|enleve|" \
       r"enlever|coupe|couper|supprime|supprimer"
# display commands also understand English ("Hide the stats panel", "Show me the stats again", "Hide the camera")
SHOW_ANY = SHOW + r"|reaffiche|reafficher|deplie|deplier|show|display|open|reveal|see|unhide|expand"
HIDE_ANY = HIDE + r"|replie|replier|hide|close|collapse|remove|dismiss"
STATS = r"statistiques?|statistics?|stats?|telemetrie|telemetry"
LOAD = r"charge|charger|recharge|recharger|lance|lancer|passe|passer|change|changer|ouvre|ouvrir|bascule|basculer|" \
       r"reinitialise|reinitialiser|reset|remets|remettre|prepare|preparer|va|aller|mets|mettre"


CAMERA_WORDS = r"cameras?|cams?|flux|videos?|vues?|camera"
CHAT = r"chat|chatbot|clawbot|conversation|discussion"
ONLY = r"uniquement|seulement|juste|only|just"
EVERYTHING = r"tout|toutes?\s+les\s+sections?|everything|all"
# « enlève tout de la table » est une mission : « tout » ne vise l'affichage que sans objet de la scène
SCENE = r"cubes?|plateaux?|plateau|table|objets?|boules?|zone|scene|bras"


def _clauses(t: str) -> list[str]:
    """« masque les caméras et affiche les stats » -> deux propositions ; « sans » ouvre une proposition masquante."""
    parts = re.split(r"\s*(?:,|;|\bet\b|\bpuis\b|\bmais\b|\band\b|\bthen\b|\bbut\b)\s*", t)
    out = []
    for p in parts:
        head, sep, tail = p.partition(" sans ")
        out.append(head)
        if sep:
            out.append("masque " + tail)
    return [c for c in out if c.strip()]


def display(t: str) -> dict | None:
    """Commande d'affichage du tableau de bord, ou None.

    {"cmd": "display", "cameras": bool | None, "stats": bool | None, "feeds": {"names": [...], "show": bool} | None}
    cameras / stats : section visible ou masquée (None : inchangée) ; feeds : flux précis (« la caméra pince »).
    L'interface applique la demande à son état d'affichage et confirme ce qu'elle a réellement changé.
    """
    show_any = re.search(rf"\b({SHOW_ANY})\b", t)
    hide_any = re.search(rf"\b({HIDE_ANY})\b", t)
    if not (show_any or hide_any):
        return None
    # « affiche uniquement le chatbot », « cache tout sauf le chatbot », « only the chat »
    if re.search(rf"\b({CHAT})\b", t) and (re.search(rf"\b({ONLY})\b", t) or re.search(r"\bsauf\b|\bexcept\b", t)):
        return {"cmd": "display", "cameras": False, "stats": False, "feeds": None}
    # « masque tout sauf les statistiques » = « affiche uniquement les statistiques »
    rest = re.search(r"\b(tout|everything)\s+(sauf|except)\s+(.+)", t)
    if rest and hide_any:
        return display(f"affiche uniquement {rest.group(3)}")
    out: dict = {"cmd": "display", "cameras": None, "stats": None, "feeds": None}
    verb = None
    for c in _clauses(t):
        if re.search(rf"\b({HIDE_ANY})\b", c):
            verb = False
        elif re.search(rf"\b({SHOW_ANY})\b", c):
            verb = True
        if verb is None:
            continue
        everything = (re.search(rf"\b({EVERYTHING})\b", c) and not re.search(r"\b(toutes|tous)\s+les\s+(cameras?|flux)", c)
                      and not re.search(rf"\b({SCENE})\b", t))
        if everything:
            out["cameras"] = out["stats"] = verb
            continue
        if re.search(rf"\b({STATS})\b", c):
            out["stats"] = verb
        if re.search(rf"\b({CAMERA_WORDS})\b", c):
            names = [k for k, pat in CAMERAS.items() if re.search(rf"\b({pat})\b", c)]
            if names and not re.search(r"\b(toutes|tous)\b", c):
                out["feeds"] = {"names": names, "show": verb}
            else:
                out["cameras"] = verb
                if re.search(r"\b(toutes|tous|all)\b", c) and verb:
                    out["feeds"] = {"names": ["all"], "show": True}
    if out["cameras"] is None and out["stats"] is None and out["feeds"] is None:
        return None
    # « affiche uniquement les statistiques » : the other section goes away, each section keeps its own state
    # (statistics never bring the cameras with them, and the other way round)
    if re.search(rf"\b({ONLY})\b", t):
        cams_on = out["cameras"] is True or bool(out["feeds"] and out["feeds"]["show"])
        if out["stats"] is True and out["cameras"] is None and not out["feeds"]:
            out["cameras"] = False
        elif cams_on and out["stats"] is None:
            out["stats"] = False
    return out


def parse(text: str, scenarios: list[str], current: str | None = None) -> dict | None:
    """{"cmd": "scenario", "id": "S3"} | {"cmd": "display", ...} (voir display()) | {"cmd": "question", "text": ...}
    | None (ce n'est pas une commande : c'est une mission)."""
    t = canon(text)
    cmd = display(t)
    if cmd:
        return cmd

    m = re.search(r"\bscenarios?\b\s*(?:n(?:o|umero)?\s*)?s?\s*(\d+)\b", t) or re.search(r"\bs(\d+)\b", t)
    if m and (re.search(rf"\b({LOAD})\b", t) or re.fullmatch(r"\W*(le\s+)?scenario\W*s?\s*\d+\W*|\W*s\d+\W*", t)):
        sid = f"S{int(m.group(1))}"
        if sid not in scenarios:
            return {"cmd": "question", "text": f"Je ne connais pas le scénario {sid} : les scénarios disponibles sont "
                                               f"{', '.join(scenarios)}."}
        return {"cmd": "scenario", "id": sid}
    if re.search(rf"\b({LOAD})\b", t) and re.search(r"\b(scenario|scene)\b", t) and not re.search(r"\bcubes?\b", t):
        if current:  # « recharge le scénario », « réinitialise la scène » : le scénario en cours
            return {"cmd": "scenario", "id": current}
        return {"cmd": "question", "text": f"Quel scénario dois-je charger ? Disponibles : {', '.join(scenarios)}."}
    return None
