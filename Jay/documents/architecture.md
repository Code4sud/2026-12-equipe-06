# Agent robotique iQANTO — Architecture de l'équipe 06

## Le problème

Traduire une consigne en français courant (« Dépose le cube bleu sur le plateau bleu ») en une
suite d'actions d'un bras SO101F simulé, en gérant l'ambiguïté (« le troisième cube bleu à gauche
du dernier jaune »), et en vérifiant soi-même le résultat. Sans robot réel : la sandbox iQANTO
(ROS 2 + Gazebo) expose une API REST ; l'agent ne voit le monde qu'à travers trois vues caméra.

## La boucle, en une phrase

**Observer → construire un monde symbolique → planifier → agir → vérifier → (replanifier ou
demander une précision) → expliquer**, chaque étape écrite dans un journal lisible.

## Les cinq couches

1. **Perception** (`agent/perception/`) : les images des trois vues deviennent une scène
   symbolique (cubes : couleur, taille, position ; plateaux : couleur, zone ; parois du bac).
   Deux backends interchangeables derrière la même interface :
   - `opencv` (déterministe, local) : repérage par couleur HSV, taille par aire, profondeur par
     carte de profondeur. C'est le secours qui tourne sans clé API et sert de crible.
   - `vlm` (Oreus ou autre) : description d'image en français, avec extraction structurée vers le
     même monde symbolique. Utilisé pour les scènes que la vision classique lit mal.
2. **Monde symbolique** (`agent/world.py`) : cubes, plateaux, pince, contenu des plateaux.
   Toutes les relations spatiales (« à gauche de », « le plus près de », « le troisième ») sont
   des fonctions pures sur ce monde, testables sans robot.
3. **Planification** (`agent/planning/`) : deux backends interchangeables :
   - `heuristic` (déterministe) : convertit le but analysé de la consigne en primitives
     GRASP/PLACE/VERIFY, avec préconditions explicites et gestes paramétrés par la géométrie.
   - `llm` (Oreus ou autre) : reçoit le monde symbolique sérialisé + la consigne, rend un plan en
     JSON ; le plan est VALIDÉ par le planificateur heuristique avant exécution.
   L'ambiguïté est détectée AVANT l'action : plusieurs candidats satisfont la description → la
   mission s'arrête sur une demande de précision (scénarios S8/S9).
4. **Exécution** (`agent/exec/`) : primitives physiques (approche, descente, fermeture pince,
   transport, dépôt, retrait), garde-fous = limites du bras, hauteur de transport constante,
   stop d'urgence ; le geste de prise (largeur pince) dépend de la taille du cube.
5. **Vérification** (`agent/exec/verify.py`) : après chaque action critique et à la fin, comparaison
   du monde perçu au monde attendu (pose du cube dans le plateau cible, contenu des plateaux).
   Échec → diagnostic (cube tombé, plateau absent, prise ratée) → replanification (2 tentatives),
   sinon le journal expose le pourquoi.

## Flux d'une action (ce que le jury verra)

```
consigne ──▶ analyse (but + ambiguïté ?) ──▶ perception ──▶ plan ──▶ [commande API]
   ▲                                                                    │
   └── journal (décision, commande, observation, vérification) ◀── vérification
```

Chaque étape logue : ce que l'agent a vu, ce qu'il a décidé, la commande envoyée à l'API, ce qu'il
a observé après, et le verdict. C'est la matière de l'écran de démo.

## Le simulateur local (`sim/`)

La sandbox n'est accessible que dès mercredi : on code contre un **simulateur local** qui implémente
LA MÊME API REST (mêmes chemins, mêmes payloads), avec les 9 scénarios posés en dur
(`sim/scenes.py`) et une physique simplifiée (gravité, collisions pince/cube, cubes posés dans les
plateaux). L'agent ne sait pas s'il parle à la sandbox ou au simulateur : le client REST est unique.
Le passage en réel se limite à changer `base_url`.

Rendu des trois vues : vue de dessus RVB et carte de profondeur (numpy), vue pince, en JPEG.

## Les 9 scénarios

| Scénario | Consigne | Ce qu'il teste |
|---|---|---|
| S1 | cube bleu → plateau bleu | geste de base, verification |
| S2 | grand cube jaune → plateau de droite | taille + position relative des plateaux |
| S3 | tous les cubes → plateaux de même couleur | plan multi-objets |
| S4 | grands → plateau rouge, petits → bleu | taille croisée avec couleur |
| S5 | le cube bleu le plus près du jaune | relation spatiale « le plus proche » |
| S6 | le troisième bleu à gauche du dernier jaune | ordinal + repère de référence |
| S7 | petits par couleur, sauf le bleu le plus à droite → plateau jaune | exception dans une règle |
| S8 | ranger selon les règles annoncées, puis vérifier | autonomie + vérification explicite |
| S9 | exécuter ; si ambigu, demander une précision | détection d'ambiguïté |

## Sécurité

- Aucune position écrite en dur : tout vient de la perception (principe d'adaptabilité).
- Garde-fous : limites du bras vérifiées avant chaque commande, hauteur de transport, stop si le
  monde perçu diverge de l'attendu en cours d'action.
- Consigne impossible ou ambiguë → l'agent le dit, n'agit pas (principe de robustesse).

## Démo du vendredi (8 min)

Trois scénarios (S1 ou S2, S5 ou S6, S7/S9), écran partagé : à gauche l'échange avec l'agent
(consigne, demande de précision éventuelle, journal des décisions), à droite les vues du robot en
direct. Chaque action montre : décision → commande → vérification.

## Plan de test

- `tests/test_world.py` : relations spatiales sur des mondes construits à la main.
- `tests/test_plan.py` : plan attendu pour chaque consigne type.
- `tests/test_e2e.py` : agent complet sur le simulateur local, les 9 scénarios.
- `tests/test_safety.py` : consignes ambiguës/impossibles, hors limites du bras.
