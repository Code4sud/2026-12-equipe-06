"""Un module par défi. Ajouter un défi = un module avec parse(consigne) et solve(ctx, goal, scene), enregistré ici.
Optionnel : from_llm(réponse) pour valider l'objectif rendu par l'agent Oreus de compréhension."""
from . import manipulation

CHALLENGES = {"manipulation": manipulation}
