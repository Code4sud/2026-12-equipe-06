"""Défi 4 — Autonomie agentique : planification et vérification.

Consignes couvertes : « Range la zone de travail et vérifie le résultat », « Range la scène selon les règles annoncées,
puis vérifie le résultat » (S8), « Exécute le rangement. Si la consigne est ambiguë, demande une précision avant
d'agir » (S9).

- Les règles se donnent au fil de la conversation (« Les grands cubes vont sur le plateau rouge ») : l'agent les
  retient (session.py) sans bouger le bras. « Oublie les règles », « Quelles sont les règles ? ».
- Ranger = appliquer, dans l'ordre : les règles de la consigne elle-même, puis les règles annoncées (la plus récente
  d'abord), puis la règle par défaut « chaque cube sur le plateau de sa couleur ».
- Avant d'agir, l'agent vérifie que la consigne est applicable à la scène vue : un cube sans plateau possible (pas de
  plateau vert pour un cube vert) est une ambiguïté, il demande où le mettre (ou s'il faut le laisser) et attend.
  La réponse complète la consigne en attente.
- Puis : plan annoncé, exécution cube par cube avec nouvelle perception après chaque dépôt, contrôle final de chaque
  règle, second passage si le contrôle échoue (tri.solve).

Objectifs : {"action": "tidy", "rules": [...]?}, {"action": "announce", "rules": [...]}, {"action": "forget"},
{"action": "rules"} (rappel des règles).
"""
from __future__ import annotations

import re

from . import tri
from .manipulation import Ambiguity, canon, describe

DEFAULT = {"cube": {}, "tray": {"color": tri.SAME}}
MEMORY = ("announce", "forget", "rules")  # objectifs qui ne touchent pas au bras


class Clarify(Ambiguity):
    """Question posée avant d'agir ; missing = cubes (couleur, taille) pour lesquels il manque une destination."""

    def __init__(self, question: str, goal: dict, missing: list[dict]):
        super().__init__(question)
        self.goal, self.missing = goal, missing


# ---------------------------------------------------------------- compréhension

TIDY_VERB = r"range|ranger|ranges|rangement|nettoie|nettoyer|organise|organiser|remets en ordre|remettre en ordre|" \
            r"mets de l ordre|mettre de l ordre|fais le menage|faire le menage|execute|executer|effectue|effectuer"
TIDY_OBJECT = r"zone de travail|zone|scene|table|plan de travail|espace de travail|espace|atelier|rangement|" \
              r"tout|le reste|bureau|poste de travail"
ANNOUNCED = r"regles? (annoncees?|donnees?|precedentes?|definies?|prevues?|habituelles?|connues?|en vigueur|" \
            r"que je t ai donnees?)"
FUTURE = r"\b(va|vont|doit aller|doivent aller|ira|iront|se range|se rangent|appartient|appartiennent|se met|" \
         r"se mettent|doit etre|doivent etre|ont leur place|a sa place)\b"


def _rules_of(t: str) -> list[dict]:
    rules = tri.clause_rules(t)
    if re.search(tri.BY_COLOR, t):
        rules.append(dict(DEFAULT))
    return rules


def parse(instruction: str) -> dict | None:
    """Rangement ou mémoire des règles, par mots-clés ; None si la consigne relève d'un autre défi."""
    t = canon(instruction)
    t = re.sub(r"[’']", " ", t)
    if re.search(r"\b(oublie|oublier|efface|effacer|supprime|supprimer|annule|annuler|reinitialise)\b.*\bregles?\b", t):
        return {"action": "forget"}
    if re.search(r"\b(quelles?|quoi|lesquelles|liste|rappelle|rappeler|affiche|montre|dis moi|donne moi)\b.*\bregles?\b", t) \
            or re.fullmatch(r"\W*regles?\W*", t) or (re.search(r"\bregles?\b", instruction) and instruction.strip().endswith("?")
                                                     and not tri.clause_rules(t)):
        return {"action": "rules"}
    tidy = re.search(rf"\b({TIDY_VERB})\b.*\b({TIDY_OBJECT})\b", t) or re.search(ANNOUNCED, t) \
        or re.search(r"\b(re)?(mets|mettre)( tout| la scene| la table)? en ordre\b", t) \
        or re.fullmatch(rf"\W*({TIDY_VERB})\W*", t)
    if tidy and not re.search(r"\b(les|tous|toutes|chaque) (petits? |grands? )?(cube|boule|objet)s?\b", t.split(":")[0]):
        rules = _rules_of(t)
        return {"action": "tidy", **({"rules": rules} if rules else {})}
    announce = re.search(r"\b(regles?|desormais|dorenavant|a partir de maintenant|retiens|souviens toi|note que)\b", t)
    imperative = re.match(r"\W*(range|mets|pose|depose|place|trie|classe|prends|deplace|organise|apporte|attrape)\b", t)
    if announce or (re.search(FUTURE, t) and not imperative):  # « range…, sauf le bleu qui va sur… » est un ordre
        rules = _rules_of(t)
        if rules:
            return {"action": "announce", "rules": rules}
        if announce:
            raise Ambiguity("Je n'ai pas compris la règle. Exemple : « Les grands cubes vont sur le plateau rouge ».")
    return None


def from_llm(answer: dict) -> dict:
    action = answer["action"]
    if action in ("forget", "rules"):
        return {"action": action}
    rules = answer.get("rules") or []
    if action == "announce" and not rules:
        raise ValueError("annonce sans règle")
    goal = {"action": action}
    if rules:
        goal["rules"] = tri.from_llm({"rules": rules})["rules"]
    return goal


def answer(pending: dict, text: str) -> dict | None:
    """Réponse à une question « où mettre ces cubes ? » : complète l'objectif en attente, ou None si ce n'en est pas une."""
    if not pending.get("missing"):
        return None
    t = canon(text)
    if re.search(r"\b(laisse|laisser|laisses|ne (le |les )?(bouge|touche)|ignore|ignorer|rien|garde|reste|restent|"
                 r"tel quel|tels quels|en place|pas toucher)\b", t):
        new = [{"cube": m, "tray": {"color": tri.KEEP}} for m in pending["missing"]]
    else:
        clauses = tri.clause_rules(t) or [{"cube": {}, "tray": {k: v for k, v in tri._cube_spec(t).items()
                                                                if k != "size"}}]
        new = []
        for r in clauses:
            if not r["tray"]:
                continue
            if r["cube"]:  # « le vert sur le jaune » : la réponse nomme le cube
                new.append(r)
            else:  # « sur le plateau jaune » : pour tous les cubes sans destination
                new += [{"cube": m, "tray": r["tray"]} for m in pending["missing"]]
        if not new:
            return None
    goal = dict(pending["goal"])
    goal["rules"] = new + list(goal.get("rules") or [])
    return goal


def describe_goal(goal: dict) -> str:
    if goal["action"] == "forget":
        return "oublier les règles annoncées"
    if goal["action"] == "rules":
        return "rappeler les règles annoncées"
    rules = "; ".join(tri.describe_rule(r) for r in goal.get("rules") or [])
    if goal["action"] == "announce":
        return f"retenir la règle : {rules}"
    return "ranger la zone de travail puis vérifier le résultat" + (f" ({rules})" if rules else "")


def describe_rules(rules: list[dict]) -> str:
    return "; ".join(tri.describe_rule(r) for r in rules) or "aucune"


# ---------------------------------------------------------------- mémoire (sans le bras)

def remember(goal: dict, session) -> str:
    """Applique un objectif de mémoire ; rend la réponse de l'agent."""
    if goal["action"] == "forget":
        session.forget()
        return "J'ai oublié les règles annoncées : je rangerai chaque cube sur le plateau de sa couleur."
    if goal["action"] == "announce":
        rules = session.announce(goal["rules"])
        return f"C'est noté. Règles en vigueur : {describe_rules(rules)}."
    rules = session.rules
    return (f"Règles annoncées : {describe_rules(rules)}. Les autres cubes vont sur le plateau de leur couleur."
            if rules else "Aucune règle annoncée : je range chaque cube sur le plateau de sa couleur.")


# ---------------------------------------------------------------- exécution

def solve(ctx, goal: dict, scene: dict) -> dict:
    own = list(goal.get("rules") or [])
    announced = ctx.session.rules if ctx.session else []
    rules = own + announced + [DEFAULT]
    ctx.log("décision", f"règles appliquées : {rules}")
    if own or announced:
        ctx.think("Pour ranger, j'applique dans l'ordre "
                  + (f"les règles de la consigne ({describe_rules(own)}), " if own else "")
                  + (f"les règles annoncées ({describe_rules(announced)}), " if announced else "")
                  + "puis, pour tous les autres cubes, le plateau de leur couleur. Pour chaque cube, la première règle "
                    "qui le désigne l'emporte.")
    else:
        ctx.think("Pour ranger, sans règle donnée ni annoncée, je mets chaque cube sur le plateau de sa couleur.")

    # applicable à la scène vue ? Sinon on demande AVANT d'agir
    _, left = tri.assign(scene, tri.pin_sides(rules, scene))
    if left:
        missing = []
        for cube, _ in left:
            spec = {"color": cube["color"], "size": cube["size"], "shape": cube.get("shape", "cube")}
            if spec not in missing:
                missing.append(spec)
        names = ", ".join(describe(m, "cube") for m in missing)
        trays = ", ".join(t["color"] for t in scene["trays"]) or "aucun"
        ctx.think(f"Avant d'agir, je vérifie que la consigne s'applique à la scène : je ne trouve pas de plateau pour "
                  f"{names} (plateaux présents : {trays}). Plutôt que de deviner, je pose la question.")
        raise Clarify(f"Je ne trouve pas de plateau pour {names} (plateaux : {trays}). Où dois-je "
                      f"{'le' if len(left) == 1 else 'les'} mettre ? Vous pouvez aussi me dire de "
                      f"{'le' if len(left) == 1 else 'les'} laisser en place.", goal, missing)
    return tri.solve(ctx, {"rules": rules}, scene)
