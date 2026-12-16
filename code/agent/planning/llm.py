"""Interface LLM : consigne + monde -> but structuré et plan.

Deux usages, interchangeables :
- comprendre une consigne hors règles (but structuré, même objet que le parser) ;
- proposer un plan en primitives, VALIDÉ par le planificateur heuristique
  (un plan LLM jamais exécuté tel quel : préconditions et sécurité en code).

Backend "heuristic" (défaut) : tout passe par le parser + le planificateur.
Backend "oreus" : à brancher dès l'accès à la plateforme (mercredi).
"""
from __future__ import annotations

import json

from agent.world import WorldState
from agent.planning.intent import Goal, parse
from agent.planning.planner import plan, PlanError, Step

PROMPT_INTENT = """Tu es le cerveau d'un agent robotique. Consigne en français :
{instruction}

Monde perçu (mètres) :
{world}

Réponds en JSON strict, sans commentaire :
{{"action": "deposit|take|sort",
  "target": {{"couleur": "bleu|rouge|vert|jaune|null", "taille": "grand|petit|null",
             "ordinal": <1-5|null>, "le_plus_pres_de": "<couleur|null>",
             "dernier": <true|false>, "le_plus_a_droite": <true|false>,
             "sauf_le_plus_a_droite": "<couleur|null>"}},
  "destination": {{"type": "same-color|color|side|by-size",
                  "couleur": "<couleur|null>", "cote": "left|right|null",
                  "grands_vers": "<couleur|null>", "petits_vers": "<couleur|null>"}},
  "verifier": <true|false>,
  "ambigu": <true|false>,
  "question": "<question à poser si ambigu, sinon null>"}}"""


class LLMBackend:
    """Interface commune. Le client Oreus est branché dès l'accès (mercredi)."""

    def __init__(self, backend: str = "heuristic"):
        self.backend = backend
        self._client = None

    def _call(self, prompt: str) -> str:
        if self.backend == "oreus" and self._client is not None:
            return self._client.chat(prompt)
        return ""   # pas de LLM : le parser et le planificateur font le travail

    def interpret(self, instruction: str, world: WorldState) -> Goal:
        """Consigne -> but. Le parser règle d'abord ; le LLM complète si branché."""
        goal = parse(instruction)
        if self.backend == "heuristic" or self._client is None:
            return goal
        raw = self._call(PROMPT_INTENT.format(instruction=instruction, world=_world_text(world)))
        try:
            data = json.loads(raw)
        except json.JSONDecodeError:
            return goal   # réponse invalide : on retombe sur le parser
        merged = _goal_from_llm(data, fallback=goal)
        merged.raw = instruction
        return merged

    def propose_plan(self, goal: Goal, world: WorldState) -> list[Step]:
        """Le plan heuristique fait foi ; le LLM ne le remplace pas."""
        return plan(goal, world)


def _world_text(world: WorldState) -> str:
    lines = []
    for c in world.free_cubes():
        lines.append(f"cube {c.color.value} {c.size.value} à x={c.pose.x:.3f} y={c.pose.y:.3f}")
    for t in world.trays.values():
        lines.append(f"plateau {t.color.value} à x={t.pose.x:.3f} y={t.pose.y:.3f}"
                     + (f", contient {len(t.contents)}" if t.contents else ""))
    return "\n".join(lines)


def _goal_from_llm(data: dict, fallback: Goal) -> Goal:
    """Fusionne une réponse LLM dans un but : le parser fait foi sur ce qu'il couvre."""
    from agent.world import Color
    goal = fallback
    t = data.get("target", {})
    d = data.get("destination", {})
    try:
        if t.get("couleur") in [m.value for m in Color]:
            goal.target.color = Color(t["couleur"])
        if t.get("le_plus_pres_de") in [m.value for m in Color]:
            goal.target.nearest_of = Color(t["le_plus_pres_de"])
        if t.get("ordinal"):
            goal.target.ordinal = int(t["ordinal"])
        if t.get("dernier"):
            goal.target.nearest_last = True
        if t.get("le_plus_a_droite"):
            goal.target.rightmost = True
    except (KeyError, TypeError, ValueError):
        pass
    try:
        kinds = {"same-color": "same-color", "color": "color", "side": "side", "by-size": "by-size"}
        if d.get("type") in kinds:
            goal.destination.kind = d["type"]
        if d.get("couleur") in [m.value for m in Color]:
            goal.destination.color = Color(d["couleur"])
        if d.get("cote") in ("left", "right"):
            goal.destination.side = d["cote"]
    except (KeyError, TypeError, ValueError):
        pass
    return goal
