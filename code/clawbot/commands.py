"""Commandes adressées à l'agent lui-même, pas au bras : charger un scénario, afficher ou masquer une caméra ou le
panneau des statistiques.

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


def parse(text: str, scenarios: list[str], current: str | None = None) -> dict | None:
    """{"cmd": "scenario", "id": "S3"} | {"cmd": "camera", "camera": "top"|"gripper"|"depth"|"all", "show": bool}
    | {"cmd": "stats", "show": bool} | {"cmd": "question", "text": ...} | None (ce n'est pas une commande : c'est une
    mission)."""
    t = canon(text)
    cameras = re.search(r"\b(cameras?|cams?|flux|videos?|vues?)\b", t)

    # statistics panel, told apart from the cameras: a sentence naming a camera stays a camera command
    if not cameras and re.search(rf"\b({STATS})\b", t):
        hide = re.search(rf"\b({HIDE_ANY})\b", t)
        if hide or re.search(rf"\b({SHOW_ANY})\b", t):
            return {"cmd": "stats", "show": not hide}

    if cameras:
        hide = re.search(rf"\b({HIDE_ANY})\b", t)
        show = re.search(rf"\b({SHOW_ANY})\b", t)
        if hide or show:
            names = [k for k, pat in CAMERAS.items() if re.search(rf"\b({pat})\b", t)]
            if not names or re.search(r"\b(toutes|tous)\b", t):
                names = ["all"]
            return {"cmd": "camera", "cameras": names, "show": not hide}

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
