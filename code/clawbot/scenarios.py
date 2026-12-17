"""Scénarios du PDF (annexe A) : consigne d'entrée et « point évalué » (le résultat attendu, servant à vérifier).

L'attendu est une description déclarative du résultat ; il n'est jamais lu par l'agent pour agir.
"""
SCENARIOS = {
    "S1": {"challenge": "manipulation",
           "consigne": "Dépose le cube bleu sur le plateau bleu.",
           "attendu": {"cube": {"color": "bleu"}, "tray": {"color": "bleu"}}},
    "S2": {"challenge": "manipulation",
           "consigne": "Dépose le grand cube jaune sur le plateau de droite.",
           "attendu": {"cube": {"color": "jaune", "size": "grand"}, "tray": {"side": "droite"}}},
    # niveau 2 : tri multi-objets ; attendu = règles de rangement appliquées à la scène initiale
    "S3": {"challenge": "tri",
           "consigne": "Range tous les cubes sur les plateaux de même couleur.",
           "attendu": {"rules": [{"cube": {}, "tray": {"color": "same"}}]}},
    "S4": {"challenge": "tri",
           "consigne": "Mets les grands cubes sur le plateau rouge et les petits sur le bleu.",
           "attendu": {"rules": [{"cube": {"size": "grand"}, "tray": {"color": "rouge"}},
                                 {"cube": {"size": "petit"}, "tray": {"color": "bleu"}}]}},
    # niveau 4 : autonomie agentique. Sans règle annoncée, ranger = chaque cube sur le plateau de sa couleur
    # (notre lecture : le PDF ne donne pas les « règles annoncées ») ; une question avant d'agir est une réussite
    # quand la scène rend la consigne ambiguë (cube sans plateau possible).
    "S8": {"challenge": "autonomie",
           "consigne": "Range la scène selon les règles annoncées, puis vérifie le résultat.",
           "attendu": {"rules": [{"cube": {}, "tray": {"color": "same"}}], "question_ok": True}},
    "S9": {"challenge": "autonomie",
           "consigne": "Exécute le rangement. Si la consigne est ambiguë, demande une précision avant d'agir.",
           "attendu": {"rules": [{"cube": {}, "tray": {"color": "same"}}], "question_ok": True}},
}

# Scènes que la sandbox sait charger (POST /sandbox/scenario/{id}, openapi.json) : toutes, même celles sans attendu.
LOADABLE = [f"S{i}" for i in range(1, 10)]
