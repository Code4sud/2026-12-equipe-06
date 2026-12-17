"""Un module par défi, chacun avec parse(consigne), from_llm(réponse Oreus), describe_goal(objectif) et
solve(ctx, objectif, scène). L'objectif porte son action ; c'est elle qui désigne le module qui l'exécute.

Ajouter un défi : écrire son module, puis l'enregistrer dans CHALLENGES et ACTIONS.
"""
from . import manipulation, tri

CHALLENGES = {"manipulation": manipulation, "tri": tri}
ACTIONS = {"place": manipulation, "take": manipulation, "sort": tri}


def parse(consigne: str) -> dict:
    """Analyse par règles : le tri reconnaît les consignes au pluriel, le reste relève de la manipulation."""
    return tri.parse(consigne) or manipulation.parse(consigne)


def from_llm(answer: dict) -> dict:
    if "question" in answer:
        raise manipulation.Ambiguity(str(answer["question"]))
    module = ACTIONS.get(answer.get("action"))
    if module is None:
        raise ValueError(f"action inconnue : {answer.get('action')!r}")
    return module.from_llm(answer)


def describe_goal(goal: dict) -> str:
    return ACTIONS[goal["action"]].describe_goal(goal)


def solve(ctx, goal: dict, scene: dict) -> dict:
    return ACTIONS[goal["action"]].solve(ctx, goal, scene)
