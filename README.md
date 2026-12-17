# Équipe 06 — Hackathon IA Code4Sud × Oreus

Projet de l'équipe 06, réalisé pendant le hackathon (L'Épopée, Marseille, 16-18 décembre 2026). Organisé par Code4Sud avec Oreus, HPE et AMD, avec le soutien de Bpifrance.

## Le projet

Un agent IA qui pilote un bras robotique SO101F simulé (ROS 2 + Gazebo) à partir d'une consigne en français courant : « Dépose le grand cube jaune sur le plateau de droite. » L'agent observe la scène par les caméras (vue de dessus, carte de profondeur, pince), construit un monde symbolique, planifie, agit par l'API REST, vérifie lui-même le résultat et explique chaque décision. Quand la consigne est ambiguë, il demande une précision au lieu de choisir au hasard.

**Comment ça marche, en une boucle :** `consigne → analyse (parser français + LLM) → perception (OpenCV + VLM → monde symbolique) → plan (primitives GRASP/PLACE/VERIFY avec préconditions) → exécution (commandes API avec garde-fous) → vérification (monde perçu vs attendu) → journal explicatif`. Aucune position de cube ou de plateau n'est écrite en dur : tout vient de la perception, la scène peut changer sans toucher au code.

**Architecture :** cinq couches (perception, monde symbolique, planification, exécution, vérification), deux backends interchangeables derrière chaque interface (vision OpenCV ou VLM Oreus, planificateur heuristique ou LLM Oreus). Un simulateur local réplique l'API de la sandbox iQANTO (mêmes chemins, mêmes payloads) : l'agent ne sait pas s'il parle à Gazebo ou au simulateur, le passage en réel se limite à changer `base_url`. Détails dans `Jay/documents/architecture.md`.

## Lancer le projet

```bash
# 1) Python 3.12 requis, puis les dépendances
pip install -r code/requirements.txt

# 2) Terminal 1 : le simulateur (ou la sandbox iQANTO : même API)
cd code && python -m sim.server --port 8020 --scenario s1

# 3) Terminal 2 : l'interface de démo (échange + vues du robot)
cd code && python agent_server.py --port 8100 --robot http://127.0.0.1:8020
#   puis ouvrir http://127.0.0.1:8100

# 4) En ligne de commande, sans UI
python -m agent.cli --base-url http://127.0.0.1:8020 --scenario s1 \
  --instruction "Dépose le cube bleu sur le plateau bleu."

# 5) La suite de tests : 18 unitaires + les 9 scénarios bout en bout
cd code && python -m pytest tests/test_all.py -q && python agent/run_e2e.py
```

## Les neuf scénarios

| Niveau | Scénario | Consigne | Résultat sur le simulateur local |
|---|---|---|---|
| 1 | S1 | Dépose le cube bleu sur le plateau bleu. | OK, vérifié |
| 1 | S2 | Dépose le grand cube jaune sur le plateau de droite. | OK, vérifié |
| 2 | S3 | Range tous les cubes sur les plateaux de même couleur. | OK, 3 cubes vérifiés |
| 2 | S4 | Mets les grands cubes sur le plateau rouge et les petits sur le bleu. | OK, 2 cubes vérifiés |
| 3 | S5 | Prends le cube bleu situé le plus près du cube jaune. | OK, relation spatiale tranchée |
| 3 | S6 | Prends le troisième cube bleu à gauche du dernier jaune. | OK, ordinal + repère tranchés |
| 3 | S7 | Range les petits cubes par couleur, sauf le bleu le plus à droite qui va sur le plateau jaune. | OK, exception gérée |
| 4 | S8 | Range la scène selon les règles annoncées, puis vérifie le résultat. | OK, 4 cubes vérifiés |
| 4 | S9 | Exécute le rangement. Si la consigne est ambiguë, demande une précision avant d'agir. | OK, demande de précision posée |

## Explicabilité (ce que le jury verra)

Chaque étape écrit dans un journal : ce que l'agent a **vu** (perception), ce qu'il a **décidé** (intention + plan), la **commande** envoyée à l'API, ce qu'il a **observé** après coup et le **verdict** de vérification. L'interface affiche ce journal à gauche, les vues du robot à droite, et le compteur de collisions en continu.

## Sécurité

- Pose bornée aux limites du bras **avant** chaque envoi (`clamp_to_limits`), hauteur de transport constante, descentes contrôlées.
- Saisie vérifiée après chaque prise (la pince tient-elle le cube visé ?), dépôt vérifié après chaque pose, vérification finale sur toute la scène.
- Consigne impossible ou ambiguë : l'agent l'explique ou demande une précision, il n'agit pas.

## Ce qui reste à brancher sur la sandbox (mercredi)

1. `base_url` vers la sandbox (via Tailscale) dans la config ou l'UI.
2. Caler les limites réelles du SO101F (`agent/config.py`) et la convention de repère (« à gauche de » est posé sur y croissant, à confirmer sur les images réelles).
3. Brancher le VLM et le LLM Oreus dans `agent/perception/vlm.py` et `agent/planning/llm.py` : les interfaces sont déjà posées, les backends `opencv`/`heuristic` restent le secours déterministe.

## Structure du dépôt

```
code/
  agent/           l'agent (config, client REST, monde, boucle, CLI)
    perception/    vision OpenCV + interface VLM
    planning/      parser de consigne, planificateur, interface LLM
    exec/          gestes physiques + vérification
  sim/             simulateur local (API répliquée, 9 scénarios, 3 vues)
  ui/              interface ClawBot (Vite + React + TypeScript)
  tests/           18 tests unitaires
  agent/run_e2e.py les 9 scénarios bout en bout
Jay/documents/architecture.md   l'architecture détaillée
captures/                       captures du simulateur
```

## Publier sur le site du hackathon

1. `projet.json` est complété (nom, pitch, description, technologies).
2. Les captures sont dans `captures/` et listées dans `projet.json`.
3. La vidéo de démo se pose à la racine sous le nom `video.mp4` (MP4 H.264, 1080p, moins de 50 Mo), avec `"video": "video.mp4"` dans `projet.json`.
4. Pousser sur `main` : la fiche se met à jour en une à deux minutes.

Toute la doc : https://belugo.code4sud.fr/doc/

## Licence

MIT — voir `LICENSE`.
