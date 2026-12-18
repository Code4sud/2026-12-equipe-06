# ClawBot — documentation technique

ClawBot pilote le bras SO-101 de la sandbox IQ.Robotics à partir d'une consigne en français. Il n'utilise que les
endpoints de la spec OpenAPI de la sandbox et suit la boucle **comprendre → percevoir → planifier → agir → vérifier**.

| Défi du hackathon | Scénarios | Module |
|---|---|---|
| 1 · Manipulation (pick & place) | S1, S2 | `challenges/manipulation.py` |
| 2 · Compréhension (tri multi-objets, règle et exception) | S3, S4, S7 | `challenges/tri.py` |
| 3 · Relations spatiales entre cubes | S5, S6 | **non traité** |
| 4 · Autonomie agentique (rangement, règles annoncées, question avant d'agir) | S8, S9 | `challenges/autonomie.py` |

Sommaire : [Architecture](#architecture) · [Installation](#installation) · [Configuration](#configuration) ·
[Ligne de commande](#ligne-de-commande) · [Serveur HTTP](#serveur-http) · [Interface](#interface) ·
[Fonctionnement de l'agent](#fonctionnement-de-lagent) · [Simulation et banc d'essai](#simulation-et-banc-dessai) ·
[Tests](#tests) · [Déploiement](#déploiement) · [Journaux d'exécution](#journaux-dexécution) ·
[Ajouter un défi](#ajouter-un-défi) · [Anomalies de la sandbox](#anomalies-de-la-sandbox)

---

## Architecture

```
navigateur (code/ui, React)  ──HTTP──▶  serveur ClawBot (clawbot/server.py, FastAPI)  ──HTTP──▶  sandbox iQANTO (Tailscale)
                                              │                                         └──▶  Oreus (compréhension, dictée)
                                              ▼
                              agent : run.py → challenges/* → perception, kinematics, robot → api.py
```

| Étape | Module | Endpoints de la sandbox |
|---|---|---|
| Préparer | `run.py:Context.prepare` | `/sandbox/scenario/{id}` |
| Comprendre | agent Oreus + `challenges/__init__.py:from_llm` (validation), sinon `parse` (règles) | — (Oreus `/chat/completions`) |
| Percevoir | `perception.py`, `calibration.py` | `/image/top/rgb`, `/image/top/depth` |
| Planifier | `challenges/manipulation.py:solve` (un cube), `challenges/tri.py:solve` (tri) | — |
| Agir | `robot.py`, `kinematics.py` | `/move/joints/manipulator`, `/move/pose/manipulator`, `/move/gripper`, `/kinematics/forward`, `/state/robot`, `/move/stop` |
| Vérifier | `challenges/*.py`, `run.py:evaluate`, `challenges/tri.py:evaluate` | `/image/gripper/rgb`, `/image/top/*` |

### Modules (`code/clawbot/`)

| Fichier | Rôle |
|---|---|
| `__main__.py` | ligne de commande (`calibrate`, `run`, `run-all`, `dry-run`, `serve`) |
| `config.py` | configuration : variables `IQ_*`, sinon `config.json` ; aucun réglage de scène |
| `api.py` | client de l'API sandbox, limité à la spec ; chaque appel journalisé dans `api.jsonl` |
| `robot.py` | primitives de mouvement, attente d'arrêt, absorption des réponses non fiables de la sandbox |
| `kinematics.py` | cinématique inverse numérique construite sur `/kinematics/forward` |
| `perception.py` | détection des cubes et plateaux sur la caméra du dessus (couleur + profondeur) |
| `calibration.py` | calibration automatique caméra → repère du robot |
| `run.py` | chaîne complète d'une mission (`Context`), contrôle final, rapport |
| `challenges/` | un module par défi : `parse`, `from_llm`, `describe_goal`, `solve` |
| `scenarios.py` | consignes officielles et « point évalué » (jamais lu par l'agent pour agir) |
| `session.py` | mémoire de conversation : règles annoncées, question en attente |
| `commands.py` | commandes adressées à ClawBot lui-même (scénario, caméras, statistiques), reconnues par mots-clés |
| `interface_actions.py` | actions sur l'interface demandées en français, liste fermée (voir [`INTERFACE_ACTIONS.md`](INTERFACE_ACTIONS.md)) |
| `sandbox_policy.py` | politique de sécurité des adresses de sandbox appelées par le serveur |
| `cancel.py` | annulation coopérative d'une mission |
| `sorting.py` | état de rangement de la scène pour le panneau de statistiques |
| `transcription.py` | dictée : Qwen3-ASR-1.7B via Oreus |
| `dryrun.py` | simulation : le vrai raisonnement de l'agent sur une scène simulée |
| `server.py` | serveur HTTP de l'interface, file de missions, relais caméras et état |
| `oreus_agent.md` | instructions de l'agent Oreus « ClawBot - Compréhension des consignes » |

Les autres dossiers de `code/` : `ui/` (interface React + TypeScript, Vite), `tests/` (pytest), et le premier prototype
`agent/` + `sim/` (agent en cinq couches et simulateur de l'API, voir
[`Jay/documents/architecture.md`](../../Jay/documents/architecture.md)).

---

## Installation

Prérequis : Python 3.12, Node 22, et **Tailscale connecté** (la sandbox n'est joignable que par le tailnet).

```powershell
cd code
pip install -r requirements.txt
cd ui; npm install; npm run build; cd ..    # interface servie depuis ui/dist
```

## Configuration

Chaque réglage se donne par variable d'environnement (prioritaire), ou dans `code/config.json` (chemin modifiable par
`IQ_CONFIG`) avec le nom du champ de `clawbot/config.py`. `config.json` et `.env` sont ignorés par git : les clés y
restent. Pour Docker, partir de `code/.env.example`.

| Variable | Champ `config.json` | Défaut | Rôle |
|---|---|---|---|
| `IQ_API_URL` | `api_url` | `http://paiper-sandox.tail21cccc.ts.net:3013` | adresse de la sandbox |
| `IQ_OREUS_KEY` | `oreus_api_key` | vide | clé de l'agent Oreus de compréhension ; vide : analyse par mots-clés |
| `IQ_OREUS_URL` | `oreus_url` | `https://app.oreus.ai/api/v1/external/inference` | API Oreus |
| `IQ_OREUS_AGENT` | `oreus_agent` | `hackathon-team-6.iqclawbot-compr-hension-des-consignes.1` | identifiant de l'agent |
| `IQ_OREUS_ASR_KEY` | `oreus_asr_api_key` | vide | clé *modèle* Oreus pour la dictée ; vide : micro masqué |
| `IQ_OREUS_ASR_MODEL` | `oreus_asr_model` | `qwen3-asr` | identifiant du modèle de dictée |
| `IQ_OREUS_ASR_INPUT` | `oreus_asr_input` | `audio_url` | envoi de l'audio : `audio_url` (data URL base64) ou `file` (`POST /files`) |
| `IQ_SANDBOX_ALLOWED_HOSTS` | `sandbox_allowed_hosts` | vide | autres sandbox autorisées : `hôte`, `hôte:port`, `*.suffixe:port`, séparés par des virgules |
| `IQ_SANDBOX_ALLOW_PRIVATE` | `sandbox_allow_private` | `0` | développement local : accepte adresses privées et `http` (jamais les métadonnées cloud) |
| `IQ_RUNS_DIR` | `runs_dir` | `code/runs` | journaux et rapports |
| `IQ_CALIBRATION_FILE` | `calibration_file` | `code/calibration.json` | calibration caméra → robot |
| `IQ_HOST`, `IQ_PORT` | — | `127.0.0.1`, `8100` | adresse d'écoute de `serve` |

Le fournisseur IA, l'agent et les clés ne se règlent que côté serveur : ils ne sont jamais envoyés au navigateur.

---

## Ligne de commande

Depuis `code/` :

```powershell
python -m clawbot calibrate                          # une fois : calibration auto caméra -> robot (~5 min)
python -m clawbot run S1                             # un scénario (seed aléatoire)
python -m clawbot run S2 --seed 3                    # seed fixée
python -m clawbot run S1 --consigne "Dépose le cube rouge sur le plateau bleu."
python -m clawbot run-all --seeds 1 2 3              # S1-S4, S8, S9 ; bilan dans runs/bilan.md
python -m clawbot run-all --scenarios S3 S4 --seeds 1 2
python -m clawbot serve                              # interface sur http://127.0.0.1:8100, vrai bras
python -m clawbot serve --dry-run                    # interface en simulation : la sandbox n'est jamais appelée
python -m clawbot dry-run "Les grands cubes vont sur le plateau rouge." "Range la zone de travail et vérifie le résultat."
python -m clawbot dry-run --bench 30 --no-oreus      # justesse de l'agent sur 30 scènes par cas
```

Options de `dry-run` : `--scene runs/.../obs02.json` (scène enregistrée), `--seed`, `--no-oreus` (règles seules),
`--noise` (facteur des aléas, 0 = gestes parfaits).

---

## Serveur HTTP

`python -m clawbot serve` (`clawbot/server.py`) sert l'interface construite (`code/ui/dist`) et l'API suivante.

| Route | Rôle |
|---|---|
| `GET /health` | état : `busy`, `queue`, `scenarios`, `understanding` (`oreus` ou `rules`), `transcription` |
| `POST /run` | `{instruction, robot_url?, scenario?, seed?, selection_mode?, selection?}` → flux NDJSON |
| `POST /runs/{run_id}/cancel` | arrête cette mission et elle seule ; idempotent → `{run_id, status, already?, arm?}` |
| `GET /robot-state` | relais de `/state/robot` |
| `GET /camera/{top\|gripper}` | relais des caméras |
| `GET /depth-preview` | carte de profondeur rendue lisible (PNG 8 bits) |
| `POST /sandbox/check` | `{url}` → `{ok, url?, error?}` : politique de sécurité appliquée à une adresse saisie |
| `POST /interface-actions/{id}/confirm` | réponse de l'opérateur à une action sensible (`confirm` / `cancel`) |
| `POST /interface-actions/{id}/ack` | l'interface rend compte de ce qu'elle a réellement fait |
| `POST /transcribe` | corps `audio/wav` → `{text}` (dictée) |
| `GET /{path}` | fichiers de l'interface |

**Flux NDJSON de `POST /run`.** Première ligne `{"type": "status", "run_id", "status": "pending"|"running"}`
(`"cancelling"` quand l'arrêt est demandé), puis une ligne `{"type": "log", "entry": {ts, event, detail}}` par étape,
dès qu'elle a lieu : raisonnement de l'agent, plan d'action (`event: "steps"`, `entry.steps = [{label, state}]`),
attente en file (`event: "queue"`). Dernière ligne `{"type": "result", "run_id", "status":
"completed"|"failed"|"cancelled", ...}` ; une commande d'affichage y ajoute `ui: {cameras?, stats?, feeds?}`, une
question de l'agent ses cartes de choix (`options`, `selection: {mode, min, max, required}`).

**File de missions.** Un seul bras : les missions du bras passent une par une, dans l'ordre d'envoi. Une commande
qui ne touche pas au bras (affichage, règles, question) s'exécute tout de suite. La mémoire de conversation est
commune à tous les clients.

**Relais partagés.** État et caméras sont lus au plus une fois par seconde par le serveur, et la même copie est
servie à tous les clients, quel que soit leur nombre (la sandbox n'envoie pas d'en-têtes CORS et reste sur le
tailnet).

**Annulation** (`cancel.py`). La mission tourne dans un fil bloquant : l'arrêt est coopératif. Un jeton est vérifié
avant et après chaque requête (`RobotAPI._call`), dans chaque attente et au début de chaque étape (`Context.step`).
`Cancelled` dérive de `BaseException` pour ne jamais être avalé par un `except Exception`. Si un mouvement a été
commandé, seul `POST /move/stop` est envoyé (ni repli, ni ouverture de pince), et la réponse dit si la sandbox l'a
accepté. Une mission en file est retirée sans démarrer ; une mission finie n'est pas touchée.

**Sécurité des adresses** (`sandbox_policy.py`). Toute adresse de sandbox appelée par le serveur passe par la même
politique : `https` port 443 public, l'hôte de `IQ_API_URL` ou les hôtes de `IQ_SANDBOX_ALLOWED_HOSTS` ; jamais
d'adresse interne ou de métadonnées, pas de redirection.

---

## Interface

Code dans `code/ui` (React 19, TypeScript, Vite). Développement : `cd ui; npm run dev` (Vite relaie vers le serveur
sur le port 8100). La logique testable est dans `ui/src/lib/`, les composants dans `ui/src/components/`.

- **Conversation** : tout passe par le chat. Les consignes officielles et les commandes sont proposées en
  suggestions ; ↑ / ↓ rappellent les 50 dernières consignes (`lib/history.ts`). Au survol d'une réponse : heure,
  tokens Oreus consommés, coût et énergie estimés.
- **Raisonnement en direct** : chaque décision (ce qu'il voit, ce qu'il a compris, pourquoi ce cube, la caméra de
  pince, le contrôle final) s'affiche en phrases ; le journal technique reste dépliable.
- **Plan d'action animé** (`lib/plan.ts`) : en attente, en cours, terminée, échec, interrompue, inutile.
- **Questions** : une consigne ambiguë donne une question ; le message suivant est lu comme la réponse. Quand
  plusieurs objets correspondent, chaque objet perçu est une **carte de sélection** (unique par défaut, multiple si
  la consigne en désigne plusieurs) ; les identifiants choisis repartent dans `selection` de `POST /run`.
- **Mode de sélection** (paramètres) : *Sélection manuelle* (l'agent demande) ou *Bypass All* (il choisit seul :
  description, objets pas encore rangés, objet désigné plus tôt, puis le plus proche de la pince ; il demande encore
  en cas d'égalité à moins de 1 cm).
- **Règles annoncées** : « Les grands cubes vont sur le plateau rouge », « Quelles sont les règles ? », « Oublie les
  règles » ; « Range la zone de travail » les applique.
- **Plusieurs ordres d'affilée** et **bouton ■** pour arrêter les commandes lancées depuis cette fenêtre (« Annulation
  en cours… » puis « Arrêtée »).
- **Affichage piloté par la conversation** (« Affiche les caméras », « Masque la caméra pince », « Affiche uniquement
  le chatbot »…) : un seul état d'affichage (`lib/layout.ts`, `displayReducer`) reçoit les paramètres, le chat et
  l'onglet des statistiques ; caméras et statistiques sont indépendantes. Seule la disposition choisie dans les
  paramètres est gardée au rechargement.
- **Actions sur l'interface** demandées à ClawBot (documentation, thème, Bypass All, statut ou adresse de la sandbox,
  tutoriel, présentation) : liste fermée validée par le serveur, détails dans [`INTERFACE_ACTIONS.md`](INTERFACE_ACTIONS.md).
- **Paramètres** : adresse de la sandbox (validée par `POST /sandbox/check`), disposition (chatbot ; + caméras ;
  + caméras et statistiques), état de la liaison, mode de sélection, agent IA (lecture seule).
- **Caméras** du dessus, de la pince et de profondeur, et **panneau de statistiques** (état du bras, rangement de la
  scène, consommation).
- **Tutoriel et présentation** au premier lancement (cookies), relançables depuis le chat.

### Dictée (Qwen3-ASR-1.7B)

Masquée pour l'instant (`DICTATION_UI_ENABLED` dans `ui/src/lib/useDictation.ts`) ; le code et `POST /transcribe`
sont conservés. Le navigateur enregistre le micro, convertit en WAV PCM 16 kHz mono et l'envoie au serveur, qui
valide l'audio (vide, silencieux, trop court ou trop long, format) puis appelle Oreus avec une clé *modèle*
(`IQ_OREUS_ASR_KEY` ; la clé d'agent ne donne pas accès aux modèles). Le texte reconnu est inséré dans le champ pour
relecture, jamais envoyé directement. Limites : 0,3 s à 2 min côté interface, 8 Mo et 3 min côté serveur. Le micro
n'est disponible que sur une page sécurisée (`https://` ou `localhost`).

---

## Fonctionnement de l'agent

- **Préparation** : le scénario est rechargé (`/sandbox/scenario/{id}`), ce qui remet sa scène à l'état initial
  (`/sandbox/reset` n'est pas utilisé). L'agent attend que la caméra réponde, puis que les objets aient fini de tomber
  (deux perceptions identiques).
- **Compréhension** : la consigne part à l'agent Oreus (Mistral-Small-4, instructions dans
  [`oreus_agent.md`](oreus_agent.md)), qui rend un objectif JSON (`{action: place|take, cube, tray}` ou
  `{action: sort, rules: [...]}`) ou une question. Synonymes et tournures libres passent (plateforme, bac, boîte,
  bloc, azur, doré, gros, mini…) ; l'analyse par règles connaît les mêmes (`manipulation.py:SYNONYMS`). La réponse est
  validée : seules les valeurs que la perception sait reconnaître sont acceptées. L'agent Oreus ne choisit ni objet
  ni mouvement : la sélection reste déterministe (`select`). Oreus injoignable ou réponse invalide : analyse par
  règles, signalée dans le journal.
- **Détection** : cubes = couleur saturée, plateaux = même teinte pâle. Taille d'un cube = sa hauteur sur la carte
  de profondeur (25 mm petit, 35 mm grand). Gauche/droite = l'image de la caméra du dessus. Aucune position n'est
  écrite en dur.
- **Calibration** : aucun paramètre caméra n'est documenté. Le bras parcourt une grille de positions ; sa pointe
  réelle est donnée par `/kinematics/forward`, sa position image par la carte de profondeur. Modèle sténopé : centre
  optique au milieu de l'image, focale unique (914 px, soit 70° de champ), pose de la caméra par Kabsch. Un
  ajustement libre à 12 coefficients se trompait de 15 mm au bord de la table. Points mesurés gardés dans
  `runs/<date>-calibration/points.json`.
- **Mouvement** : `/move/pose` ne place pas la pointe au point demandé (plusieurs cm, orientation imprévisible).
  `kinematics.py` résout donc la cinématique inverse sur `/kinematics/forward` (pointe au point voulu, pince
  verticale, mâchoires alignées sur les faces du cube) puis commande `/move/joints`. La pointe renvoyée est le bout
  de la mâchoire fixe : la prise est décalée d'un demi-côté de cube.
- **Vérification** :
  - *saisie* : la caméra de pince doit montrer plus de 22 % de la couleur du cube entre les mâchoires, avec une pince
    pas refermée à fond (vrais essais : 25 à 66 % et 17 à 26° cube tenu ; 9 à 19 % et ~2° pince vide) ; sinon
    nouvelle perception et nouvel essai, 3 au plus ;
  - *avant de lâcher* : nouveau contrôle au-dessus du plateau ; si le cube a glissé, la pince ne s'ouvre pas, l'agent
    le retrouve sur la table et le reprend une fois ;
  - *contrôle final* sur l'image du dessus, bras replié : le cube dans le plateau, les autres restés en place.
  Le rapport compare enfin la scène au « point évalué » du scénario (`scenarios.py`), indépendamment de l'agent.
- **Tri multi-objets** (`tri.py`) : l'objectif est une liste de règles `{cube: critères, tray: critères}`
  (`tray: {color: "same"}` = plateau de la couleur du cube). Chaque cube suit la première règle qui le désigne (une
  exception passe avant la règle générale) ; un cube visé par aucune règle ne bouge pas, un cube sans plateau possible
  est laissé et signalé. Plan annoncé avant d'agir, cube le plus proche du bras d'abord. Un plateau (11 cm) qui
  reçoit plusieurs cubes est rempli par les coins, loin des cubes déjà posés, et la pince ne s'ouvre que de 15° au
  lâcher. Après chaque dépôt : nouvelle perception, un cube bousculé est repris, un cube impossible à saisir est mis
  de côté. « Le bleu le plus à droite » est lu une fois sur la scène de départ, puis suivi par sa position. Contrôle
  final règle par règle, et second passage s'il échoue.
- **Autonomie** (`autonomie.py`, `session.py`) : « Range la zone de travail » applique dans l'ordre les règles de la
  consigne, les règles annoncées (la plus récente d'abord), puis « chaque cube sur le plateau de sa couleur ». Avant
  d'agir, l'agent vérifie que c'est applicable : un cube sans plateau possible est une ambiguïté, il demande où le
  mettre et attend la réponse. Pour S8 et S9, faute de règles données par le sujet, notre lecture est « par
  couleur » ; poser la question quand la scène est ambiguë compte comme une réussite (`question_ok`).

---

## Simulation et banc d'essai

`dryrun.py` fait tourner le vrai code de l'agent (compréhension, règles, questions, plan, exécution, contrôles) sur
une scène simulée ; seuls les gestes sont remplacés, avec des aléas : saisie ratée 15 % du temps, dépôt à ~1 cm près,
10 % de chances de bousculer un voisin, 5 % de cubes qui glissent de la pince. Un arbitre indépendant de l'agent
vérifie chaque cube par son identité.

`dry-run --bench 30 --no-oreus`, 6 cas (S3, rangement, règle annoncée + S8, exception S7, S9 avec « laisse-le »,
cube sans plateau + destination) :

| Aléas | Résultat | Succès annoncé à tort |
|---|---|---|
| normaux | **180/180** | 0 |
| 25 % de glissades | 180/180 | 0 |
| doublés | 177/180 | 0 |
| triplés | 158/180 | 0 |

Chaque échec est reconnu et expliqué (cube impossible à saisir 3 fois). Avec l'agent Oreus pour la compréhension :
48/48 (8 scènes par cas). Sur les 31 scènes enregistrées lors des vrais essais : 31/31 rangées, question posée dans
les 22 où un cube n'avait pas de plateau de sa couleur. Limite : la perception est parfaite en simulation, c'est le
raisonnement qui est mesuré, pas la vision ni les gestes.

---

## Tests

**395 tests automatisés**, tous hors ligne (ni sandbox, ni bras, ni Oreus) :

| Suite | Tests | Commande (depuis `code/`) |
|---|---|---|
| Python (pytest, `code/tests/`) | 264 | `python -m pytest tests -q` |
| Interface (`node --test`, `code/ui/tests/`) | 131 | `cd ui; npm test` |

Les tests Python du serveur utilisent le client de test de FastAPI, qui demande `httpx` : `pip install httpx pytest`.

| Fichier | Ce qui est testé |
|---|---|
| `test_clawbot.py` | lecture de consigne, sélection, calibration |
| `test_clarification.py` | questions, cartes de sélection, états du plan d'action |
| `test_selection_mode.py` | Sélection manuelle / Bypass All |
| `test_cancellation.py` | arrêt d'une mission (file, `RobotAPI`, `Context`, HTTP simulé) |
| `test_display_layout.py` | commandes d'affichage |
| `test_interface_actions.py` | actions sur l'interface et politique d'adresse de sandbox |
| `test_settings.py` | réglages IA côté serveur uniquement |
| `test_sorting.py` | état de rangement pour les statistiques |
| `test_transcription.py` | dictée (Oreus simulé) |
| `test_all.py` | premier prototype (`code/agent`) : monde symbolique, planification, sécurité, ambiguïté |

S'y ajoutent des **contrôles navigateur** dans `code/ui/qa/*.mjs` (interface, plan d'action, arrêt, disposition,
statistiques, historique, actions sur l'interface, tutoriel, dictée), à lancer avec `node` contre
`python -m clawbot serve --dry-run` ou `npm run preview` ; ils ne sont pas comptés ci-dessus.

---

## Déploiement

### Docker (VM Linux)

L'image (`code/Dockerfile`) construit l'interface avec Node puis embarque l'agent Python (OpenCV headless,
utilisateur non root, `HEALTHCHECK` sur `/health`). `code/docker-compose.yml` la lance en `network_mode: host` : le
conteneur voit le tailnet et résout les noms `*.ts.net` comme la VM.

```bash
curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up   # une fois
git clone <dépôt> && cd <dépôt>/code
cp .env.example .env        # renseigner IQ_OREUS_KEY
docker compose up -d --build
```

L'interface est sur `http://<VM>:8100`. Elle pilote le bras et consomme la clé Oreus : pour ne l'exposer qu'au
tailnet, mettre `IQ_HOST` à l'IP Tailscale de la VM (`tailscale ip -4`) dans `.env`.

Le volume `clawbot-data` (`/data`) garde `calibration.json` (copiée depuis l'image au premier démarrage) et `runs/`.

```bash
docker compose logs -f                                # journal du serveur
docker compose run --rm clawbot run S1 --seed 3       # un scénario en ligne de commande
docker compose run --rm clawbot calibrate             # recalibration, gardée dans le volume
docker compose cp clawbot:/data/runs ./runs           # récupérer les rapports
```

Ne pas lancer de `run` en ligne de commande pendant qu'une mission tourne depuis l'interface : les deux
piloteraient le même bras.

### Intégration continue

- `.github/workflows/deploy.yml` : à chaque push sur `main` qui touche `code/`, SSH sur la VM (via Tailscale si
  `TS_AUTHKEY` est renseigné), `git pull --ff-only`, `docker compose up -d --build`, puis attente du healthcheck.
  Secrets : `VM_HOST`, `VM_USER`, `VM_SSH_KEY`, `VM_KNOWN_HOSTS`, `VM_PATH`, `TS_AUTHKEY` (facultatif).
- Un second workflow publie la page de démo sur GitHub Pages.

---

## Journaux d'exécution

Chaque exécution écrit dans `runs/<date>-<scénario>-seed<n>/` :

- `api.jsonl` : chaque appel à l'API (requête, réponse, durée, tentative) ;
- `journal.jsonl` : ce que l'agent a vu, décidé, fait, vérifié (dont la catégorie `raisonnement`) ;
- `obsNN.png` / `obsNN.json` : chaque perception, annotée ;
- `report.json` / `report.md` : réussi ou échoué, écart avec le point évalué, cause d'échec.

`run-all` résume toutes les exécutions dans `runs/bilan.md`.

---

## Ajouter un défi

1. Écrire un module dans `challenges/` avec `parse(consigne)`, `from_llm(réponse)`, `describe_goal(objectif)` et
   `solve(ctx, objectif, scène)`.
2. L'enregistrer dans `challenges/__init__.py` (`CHALLENGES` et `ACTIONS`).
3. Ajouter ses scénarios et leur point évalué dans `scenarios.py`.

---

## Anomalies de la sandbox

Constatées pendant le hackathon et absorbées par l'agent (`robot.py`, `run.py`) :

1. `POST /move/gripper` répond toujours 500 alors que la pince bouge : pas de nouvel essai, l'angle est lu dans
   `/state/robot`.
2. `GET /state/robot` répond 500 pour certaines poses (dont la pose d'accueil après reset) : attente fixe au lieu de
   la surveillance des articulations, jusqu'au mouvement suivant.
3. `POST /move/pose/manipulator` ne met pas la pointe au point demandé, refuse des points au-delà de ~0,3 m que
   `/move/joints` atteint, et la pose de `/state/robot` n'est pas dans le repère de `/kinematics/forward`.
4. `POST /sandbox/reset` répond `{"sucess": false}` (faute de frappe dans la spec) mais redémarre la simulation.
5. `POST /sandbox/scenario/{id}` n'efface pas toujours la scène précédente : objets accumulés ou manquants.
6. Pince serrée sur un cube : `gripper_executing` reste vrai plusieurs secondes ; l'arrêt est jugé sur la stabilité
   des articulations.
7. Mâchoire contre la table : MoveIt refuse ensuite tout mouvement (`START_STATE_IN_COLLISION`) jusqu'à une ouverture
   franche ; d'où une hauteur de saisie de 2 cm.
8. `POST /move/joints/manipulator` a répondu 500 sur une cible valide : l'agent attend que bras et pince soient
   libres puis renvoie le mouvement une fois.
9. Une même seed ne redonne pas toujours la même disposition.
10. `POST /move/joints/manipulator` répond parfois `execution_failed CONTROL_FAILED` alors que le bras est arrivé :
    le mouvement est accepté si la position finale est à moins de 2° de la cible.
