# Équipe 06 — Hackathon IA Code4Sud × Oreus

Projet de l'équipe 06, réalisé pendant le hackathon (L'Épopée, Marseille, 16-18 décembre 2026). Organisé par Code4Sud avec Oreus, HPE et AMD, avec le soutien de Bpifrance.

## ClawBot

ClawBot pilote le bras SO-101 de la sandbox iQANTO à partir d'un ordre en français courant (« Range les cubes selon
leur couleur », « Range la zone de travail et vérifie le résultat »). Un agent Oreus comprend la consigne, la caméra
du dessus localise cubes et plateaux, l'agent planifie, agit par l'API REST du bras et vérifie chaque étape ; devant
une consigne ambiguë, il pose une question au lieu de deviner, et il explique son raisonnement en direct.

**Démo : http://146.59.131.64:8100/** · documentation technique : [`code/clawbot/README.md`](code/clawbot/README.md)

![Interface ClawBot : la conversation à gauche, les caméras de la sandbox (dessus, pince, profondeur) à droite](captures/clawbot-accueil.jpg)

### Une conversation avec l'agent

Une règle annoncée, puis « Range la zone de travail et vérifie le résultat. » : avant de bouger, l'agent constate
qu'un cube n'a pas de plateau et demande quoi en faire ; la réponse complète la consigne en attente, il annonce son
plan, contrôle la pince avant chaque dépôt et termine par un contrôle final.
(Captures prises en simulation locale, `serve --dry-run` : les gestes sont simulés, le raisonnement est celui de l'agent.)

| Question avant d'agir | Plan annoncé | Contrôles et verdict |
|---|---|---|
| ![](captures/clawbot-question.jpg) | ![](captures/clawbot-plan.jpg) | ![](captures/clawbot-controle.jpg) |

Dans le champ de saisie, ↑ et ↓ rappellent les consignes déjà envoyées, comme dans un terminal : la consigne
rappelée se modifie avant d'être renvoyée avec Entrée, et ↓ après la plus récente rend le texte en cours de saisie.
L'historique (50 consignes, sans doublon ni texte ressemblant à une clé) est gardé par le navigateur.
Au survol d'une réponse de ClawBot (toujours visible sur écran tactile), une ligne discrète donne l'heure de la
réponse, les tokens Oreus réellement consommés (entrée et sortie), puis deux estimations signalées comme telles :
le coût en euros (tarif public de Mistral Small 4 en dollars, converti au taux BCE) et l'énergie (méthode EcoLogits,
avec son équivalent en électricité). Sans usage rapporté par Oreus, la ligne affiche « non disponible ».

### Ce que voient les caméras (essai réel sur la sandbox, S2)

« Dépose le grand cube jaune sur le plateau de droite. »

| Perception avant d'agir | Caméra de pince, cube levé | Contrôle final |
|---|---|---|
| ![](captures/s2-perception-avant.jpg) | ![](captures/s2-camera-pince.jpg) | ![](captures/s2-controle-final.jpg) |
| Cubes et plateaux détectés, identifiés par couleur et taille | 60 % de jaune entre les mâchoires, pince arrêtée à 25° : le cube est tenu | Le grand cube jaune est dans le plateau de droite, les autres n'ont pas bougé |

### Lancer ClawBot

```bash
cd code
python -m clawbot serve                 # interface sur http://127.0.0.1:8100 (sandbox via Tailscale)
python -m clawbot serve --dry-run       # même interface, scène simulée : le bras n'est jamais appelé
python -m clawbot dry-run --bench 30    # justesse de l'agent sur des scènes tirées au hasard
docker compose up -d --build            # déploiement (VM)
```

Défis traités : Manipulation (S1, S2), Compréhension (S3, S4, S7), Autonomie agentique (S8, S9). En simulation
locale, avec un arbitre indépendant : 180 conversations réussies sur 180, aucun succès annoncé à tort.

## Premier prototype : agent et simulateur local

Avant l'accès à la sandbox, nous avons construit un premier agent et un simulateur qui réplique l'API (dossiers
`code/agent` et `code/sim`). Ses captures sont `captures/s1-*.jpg` et `captures/s8-*.jpg`.

### Le projet

Un agent IA qui pilote un bras robotique SO101F simulé (ROS 2 + Gazebo) à partir d'une consigne en français courant : « Dépose le grand cube jaune sur le plateau de droite. » L'agent observe la scène par les caméras (vue de dessus, carte de profondeur, pince), construit un monde symbolique, planifie, agit par l'API REST, vérifie lui-même le résultat et explique chaque décision. Quand la consigne est ambiguë, il demande une précision au lieu de choisir au hasard.

**Comment ça marche, en une boucle :** `consigne → analyse (parser français + LLM) → perception (OpenCV + VLM → monde symbolique) → plan (primitives GRASP/PLACE/VERIFY avec préconditions) → exécution (commandes API avec garde-fous) → vérification (monde perçu vs attendu) → journal explicatif`. Aucune position de cube ou de plateau n'est écrite en dur : tout vient de la perception, la scène peut changer sans toucher au code.

**Architecture :** cinq couches (perception, monde symbolique, planification, exécution, vérification), deux backends interchangeables derrière chaque interface (vision OpenCV ou VLM Oreus, planificateur heuristique ou LLM Oreus). Un simulateur local réplique l'API de la sandbox iQANTO (mêmes chemins, mêmes payloads) : l'agent ne sait pas s'il parle à Gazebo ou au simulateur, le passage en réel se limite à changer `base_url`. Détails dans `Jay/documents/architecture.md`.

### Lancer le projet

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

### Les neuf scénarios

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

### Explicabilité (ce que le jury verra)

Chaque étape écrit dans un journal : ce que l'agent a **vu** (perception), ce qu'il a **décidé** (intention + plan), la **commande** envoyée à l'API, ce qu'il a **observé** après coup et le **verdict** de vérification. L'interface affiche ce journal à gauche, les vues du robot à droite, et le compteur de collisions en continu.

### Sécurité

- Pose bornée aux limites du bras **avant** chaque envoi (`clamp_to_limits`), hauteur de transport constante, descentes contrôlées.
- Saisie vérifiée après chaque prise (la pince tient-elle le cube visé ?), dépôt vérifié après chaque pose, vérification finale sur toute la scène.
- Consigne impossible ou ambiguë : l'agent l'explique ou demande une précision, il n'agit pas.

### Ce qui reste à brancher sur la sandbox (mercredi)

1. `base_url` vers la sandbox (via Tailscale) dans la config ou l'UI.
2. Caler les limites réelles du SO101F (`agent/config.py`) et la convention de repère (« à gauche de » est posé sur y croissant, à confirmer sur les images réelles).
3. Brancher le VLM et le LLM Oreus dans `agent/perception/vlm.py` et `agent/planning/llm.py` : les interfaces sont déjà posées, les backends `opencv`/`heuristic` restent le secours déterministe.

## Structure du dépôt

```
code/
  clawbot/         ClawBot : l'agent qui pilote la sandbox (compréhension, perception, plan, gestes, serveur)
  ui/              interface React de ClawBot (conversation + caméras, Vite)
  agent/           premier prototype (config, client REST, monde, boucle, CLI)
    perception/    vision OpenCV + interface VLM
    planning/      parser de consigne, planificateur, interface LLM
    exec/          gestes physiques + vérification
  sim/             simulateur local (API répliquée, 9 scénarios, 3 vues)
  tests/           18 tests unitaires
  agent/run_e2e.py les 9 scénarios bout en bout
Jay/documents/architecture.md   l'architecture détaillée
captures/                       captures d'écran (ClawBot, essais réels, prototype)
```

## Publier sur le site du hackathon

1. `projet.json` est complété (nom, pitch, description, technologies).
2. Les captures sont dans `captures/` et listées dans `projet.json`.
3. La vidéo de démo se pose à la racine sous le nom `video.mp4` (MP4 H.264, 1080p, moins de 50 Mo), avec `"video": "video.mp4"` dans `projet.json`.
4. Pousser sur `main` : la fiche se met à jour en une à deux minutes.

Toute la doc : https://belugo.code4sud.fr/doc/

## Licence

MIT — voir `LICENSE`.
