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
}
