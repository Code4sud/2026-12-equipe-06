# ClawBot — défis 1 « Manipulation », 2 « Compréhension » et 4 « Autonomie agentique »

Agent qui pilote le bras SO-101 de la sandbox IQ.Robotics par son API HTTP (uniquement les endpoints de la spec
OpenAPI) et résout les scénarios S1 et S2 (pick & place), S3 et S4 (tri multi-objets), S7 (règle et exception), S8 et
S9 (rangement autonome, règles annoncées, question avant d'agir) en suivant le plan du PDF : **comprendre → percevoir →
planifier → agir → vérifier**. Le défi 3 (relations spatiales entre cubes, S5 et S6) n'est pas traité.

## Installation

```powershell
cd code
pip install -r requirements.txt
cd ui; npm install; npm run build; cd ..   # interface ClawBot (branche feat/clawbot-ui-overhaul)
```

L'API n'est joignable que via Tailscale.

## Configuration

L'URL de l'API se règle par variable d'environnement (prioritaire) ou par fichier JSON :

```powershell
$env:IQ_API_URL = "http://paiper-sandox.tail21cccc.ts.net:3013"
```

ou `code/config.json` (chemin modifiable par `IQ_CONFIG`), avec n'importe quel champ de `clawbot/config.py` :

```json
{ "api_url": "http://paiper-sandox.tail21cccc.ts.net:3013", "oreus_api_key": "sk-..." }
```

`code/config.json` est ignoré par git : c'est là que va la clé de l'agent Oreus (ou dans `$env:IQ_OREUS_KEY`).
Sans clé, la compréhension des consignes se fait par règles (mots-clés).

## Lancement (depuis `code/`)

```powershell
python -m clawbot calibrate                 # une fois : calibration auto caméra -> robot (~5 min)
python -m clawbot run S1                    # un scénario (seed aléatoire)
python -m clawbot run S2 --seed 3           # seed fixée
python -m clawbot run S1 --consigne "Dépose le cube rouge sur le plateau bleu."
python -m clawbot run S3 --consigne "Trie les boîtes par couleur."
python -m clawbot run-all --seeds 1 2 3     # tous les scénarios (S1 à S4), bilan dans runs/bilan.md
python -m clawbot run-all --scenarios S3 S4 --seeds 1 2
python -m clawbot serve                     # interface ClawBot sur http://127.0.0.1:8100
python -m clawbot serve --dry-run           # interface en simulation : la sandbox n'est jamais appelée
python -m clawbot dry-run "Les grands cubes vont sur le plateau rouge." "Range la zone de travail et vérifie le résultat."
python -m clawbot dry-run --bench 30 --no-oreus   # justesse de l'agent sur des scènes tirées au hasard
python -m pytest tests/test_clawbot.py tests/test_transcription.py -q   # tests hors ligne
```

## Interface ClawBot

`python -m clawbot serve` sert l'interface construite dans `code/ui/dist` et la relie à l'agent :

- **« Paramètres de ClawBot »** (sliders button in the header, next to the documentation « ? » and the theme toggle):
  *Sandbox* (one field holding the current address; « Enregistrer » appears only once it changed, the address is
  validated then applied at once and remembered by the browser), *Disposition* (three presets with a miniature:
  chatbot only, the default; chatbot + cameras; chatbot + cameras + statistics; remembered by the browser under
  `clawbot:layout`; the card checked is always the one matching the screen, « Par défaut » marks the saved one,
  and a combination with no card, statistics without cameras, is shown as « Affichage personnalisé »), the sandbox
  link pill (« Connectée » / « Hors ligne » / « Vérification… », from the existing state polling), *Sélection des objets*
  (Manual Selection / Bypass All) and *Agent IA* (read-only: Oreus agent or keywords). The AI provider, the agent
  and every key are set only in `.env` (`IQ_OREUS_URL`, `IQ_OREUS_AGENT`, `IQ_OREUS_KEY`, …) and never reach the
  browser;
- tout passe par le chat. **« Charge le scénario S3 »** (ou « passe au scénario 2 », « recharge la scène ») recharge
  ce scénario, ce qui remet sa scène à l'état initial, puis décrit la scène vue ;
- une consigne est exécutée sur la scène présente (sans rechargement) ; les consignes officielles et ces commandes
  sont proposées en suggestions ;
- **affichage piloté par la conversation** : « Affiche les caméras », « Affiche les statistiques », « Affiche les
  caméras et les statistiques », « Masque les caméras », « Cache les statistiques », « Affiche uniquement le
  chatbot », « Cache tout sauf le chatbot », « Réaffiche tout », « Masque la caméra pince »… Ces commandes sont
  reconnues par mots-clés (`clawbot/commands.py`) avant toute mission et ne touchent pas au bras. **Un seul état
  d'affichage** (`ui/src/lib/layout.ts`, `displayReducer`) reçoit les cartes des paramètres, ClawBot et l'onglet des
  statistiques : la carte cochée suit toujours l'écran. Caméras et statistiques ont des états **indépendants** :
  demander les statistiques n'ouvre jamais les caméras (« Affiche uniquement les statistiques » depuis « Chatbot »
  donne Chatbot + statistiques), « uniquement » / « tout sauf » masque l'autre section. Une combinaison sans carte
  dédiée (Chatbot + statistiques) est un affichage personnalisé, nommé discrètement sous les cartes ; dès que
  l'écran correspond de nouveau à une carte, elle est cochée. Seule la disposition choisie dans les paramètres est gardée au rechargement ; une demande faite à ClawBot
  est temporaire. La confirmation de ClawBot est écrite d'après l'état réellement appliqué ; une commande invalide
  ne change rien et le dit. Un flux masqué n'est plus demandé au serveur ;
- **interface actions driven by ClawBot**: « Ouvre la documentation », « Passe en mode sombre », « Active / Désactive
  le Bypass All », « Quel est le statut de la sandbox ? », « Change l'adresse de la sandbox pour https://… » (explicit
  confirmation card), « Relance le tutoriel », « Relance la présentation de ClawBot ». A closed allow-list with strict
  argument schemas, validated by the server; the interface runs each action with its own existing control and
  reports the state really shown, and only then does ClawBot confirm it. Every sandbox address the server calls goes
  through one security policy (https:443 public, or hosts allowed in `.env`; never internal or metadata addresses, no
  redirects). Details, schemas and limits: [`INTERFACE_ACTIONS.md`](INTERFACE_ACTIONS.md);
- **l'agent explique son raisonnement au fur et à mesure** : chaque décision (ce qu'il voit, ce qu'il a compris,
  pourquoi ce cube et ce plateau, comment il saisit, ce que montre la caméra de pince, le contrôle final)
  s'affiche en phrases dès qu'elle est prise ; le journal technique (commandes, perceptions) reste dépliable ;
- si la consigne est ambiguë, l'agent pose sa question au lieu d'agir ; **le message suivant est lu comme la
  réponse** et complète la consigne en attente (« Laisse-le en place », « Mets-les sur le plateau jaune ») ;
- **cartes de sélection** : quand plusieurs objets de la scène correspondent (ou aucun), chaque objet perçu est une
  carte (nom, taille, position, plateau où il est déjà, identifiant réel `cube-vert-3`, coordonnées) avec un
  indicateur rond. Sélection **unique** (radio) par défaut ; **multiple** (cases) seulement si l'action peut viser
  plusieurs objets l'un après l'autre et que la consigne en désigne plusieurs (« Dépose deux cubes verts sur le
  plateau bleu » : jusqu'à 2). « Confirmer la sélection » envoie les identifiants (`selection` de `POST /run`) ;
  la consigne reprend sans être relue, l'objet est retrouvé à sa position perçue (`at`), plusieurs objets passent
  par le rangement objet par objet avec contrôle final (`tri.solve`). Un objet unique et sans ambiguïté ne
  déclenche aucune question ;
- **plan d'action animé** : chaque étape suit les événements `steps` du backend (`Context.step`) : en attente
  (cercle pointillé), en cours (ligne mise en évidence, anneau qui tourne, activité réelle de l'agent en dessous),
  terminée (coche avec une courte animation), échec (croix et cause), interrompue / annulée (tiret, jamais en vert),
  inutile (barrée). Les étapes terminées d'un long plan se replient ;
- **object selection mode** (settings window, kept for the whole conversation): *Sélection manuelle* (default)
  keeps the question above when several objects match; *Bypass All* lets the agent pick the object itself from the
  perceived scene: the user's description first, objects already in a tray excluded, the object designated earlier in
  the conversation, then the one closest to the gripper. With no eligible object or a tie (< 1 cm), it still asks.
  The mode is sent with every instruction (`selection_mode` of `POST /run`);
- **plusieurs ordres d'affilée** : on peut écrire pendant que l'agent travaille. Une mission du bras arrivée pendant
  une autre attend son tour dans une file (« Le bras est occupé : mission en file d'attente, 1 mission(s) avant
  celle-ci »), dans l'ordre d'envoi ; une commande qui ne touche pas au bras (caméras, règles, question) s'exécute
  tout de suite ;
- **arrêter une commande en cours** : pendant qu'une commande du bras est en file ou s'exécute, un bouton ■ apparaît à
  côté du bouton d'envoi (on peut toujours mettre un nouvel ordre en file). Il arrête toutes les commandes lancées
  depuis cette fenêtre, chacune par son identifiant, jamais celles d'un autre opérateur. L'arrêt est réel, côté
  serveur : plus aucune requête vers la sandbox ou Oreus ne part, une réponse arrivée après l'arrêt n'est pas
  exploitée, toute attente s'interrompt et aucune étape suivante ne démarre. Si un mouvement du bras a été commandé,
  l'ordre d'arrêt de la sandbox (`POST /move/stop`) est envoyé aussitôt, et rien d'autre (ni repli, ni ouverture de
  pince, ni retour en arrière) : la réponse dit si la sandbox l'a accepté, sans prétendre que le bras est immobile.
  L'interface montre « Annulation en cours… » puis « Arrêtée » une fois l'arrêt confirmé (jamais « réussi », et pas
  en rouge comme un échec) ; le plan d'action garde les étapes faites et marque l'étape interrompue et les étapes non
  exécutées. Une commande en file est retirée sans jamais démarrer ; une commande déjà finie n'est pas touchée ;
- **règles annoncées** : « Les grands cubes vont sur le plateau rouge », « Oublie les règles », « Quelles sont les
  règles ? » sont retenues ou rappelées tout de suite, sans bouger le bras ; « Range la zone de travail » les applique ;
- **dictation** (hidden from the interface for now, `DICTATION_UI_ENABLED` in `ui/src/lib/useDictation.ts`; the code and `POST /transcribe` are kept): the microphone button in the input field records the instruction spoken aloud; a second click
  stops recording (Escape cancels it) and the text recognized by Qwen3-ASR-1.7B is inserted in the field, to be
  reviewed and edited before sending (see "Dictation" below);
- caméras du dessus, de la pince et de profondeur en direct ; état du bras dans le panneau de statistiques.

Contrat (`clawbot/server.py`) : `POST /run` renvoie un flux NDJSON, une ligne
`{"type": "log", "entry": {ts, event, detail}}` par étape puis `{"type": "result", ...}` (avec `ui: {cameras?, stats?, feeds?: {names, show}}`
pour une commande d'affichage) ; `GET /robot-state`, `GET /camera/{top|gripper}` et `GET /depth-preview` relaient la
sandbox (pas d'en-têtes CORS). **Les relais sont partagés** : chaque ressource est lue au plus une fois par seconde
par le serveur et la même copie est servie à tous les clients connectés, quel que soit leur nombre. Les missions du
bras passent une par une par une file (ligne `{"event": "queue"}` dans le flux tant qu'elles attendent) ; `GET /health`
donne `busy` et `queue`. Chaque mission reçoit un identifiant unique : première ligne du flux
`{"type": "status", "run_id", "status": "pending"|"running"|"cancelling"}`, et la ligne `result` porte `run_id` et
`status` (`completed`, `failed` ou `cancelled`). `POST /runs/{run_id}/cancel` arrête cette exécution et elle seule
(idempotent ; rend `status`, `already` si elle était déjà finie, `arm` = arrêt du bras envoyé ou non). Le mécanisme
(`clawbot/cancel.py`) : un jeton vérifié avant et après chaque requête (`RobotAPI._call`), dans chaque attente et au
début de chaque étape (`Context.step`) ; `Cancelled` dérive de `BaseException` pour ne jamais être avalé par un
`except Exception` de l'agent. Tests hors ligne : `python -m pytest tests/test_cancellation.py -q` (simulation et HTTP
simulé, jamais le bras) et `node ui/qa/stop-qa.mjs` contre `serve --dry-run`. La mémoire de conversation (règles, question en attente) est commune à tous les clients : un
seul bras, une seule scène.
`serve --dry-run` joue les missions sur une scène simulée (vue de dessus dessinée, pas de caméra de pince ni de
profondeur) : pour essayer l'interface, la file et le dialogue sans occuper le bras.
Le raisonnement est aussi écrit dans `journal.jsonl` (catégorie `raisonnement`) et dans la console en ligne de commande.

En développement : `cd ui; npm run dev` (Vite relaie vers le serveur sur le port 8100).

### Dictation (Qwen3-ASR-1.7B)

The browser records the microphone (MediaRecorder), converts the recording to 16 kHz mono PCM WAV (the input rate of
Qwen3-ASR; Oreus does not accept the WebM that browsers record) and posts it to `POST /transcribe`. The server
(`clawbot/transcription.py`) validates the audio (empty, silent, too short, too long, wrong format), then calls the
Oreus Inference API (`/chat/completions`, OpenAI-compatible) with the Qwen3-ASR-1.7B model. The key never leaves the
server. The recognized text is inserted in the input field for review, never sent directly.

- **Key**: an Oreus *model* API key (Modèles > APIs > Créer une clé, tick Qwen3-ASR-1.7B), in `IQ_OREUS_ASR_KEY` or
  `oreus_asr_api_key` in `config.json`. The instruction-understanding agent key does not work here: an agent key
  gives no access to a model. Without a key, `/health` returns `transcription: false` and the microphone is hidden.
- **Model**: `IQ_OREUS_ASR_MODEL` (default `qwen3-asr`, the id Oreus returns for Qwen3-ASR-1.7B); check the exact id with `GET /models` and the key.
- **Audio attachment**: `IQ_OREUS_ASR_INPUT=audio_url` (default: the WAV as a base64 data URL in an `audio_url`
  part, the format vLLM documents for Qwen3-ASR; Oreus forwards model-key requests untouched to the provider) or
  `file` (`POST /files`, then a `file` part with its `file_id`, the flow of the Oreus "Files" guide).
- Limits: 0.3 s to 2 min of recording in the UI (automatic stop), 8 MB and 3 min on the server.
- Browsers only give microphone access to secure pages (`https://` or `localhost`): on plain `http://<VM>:8100` the
  microphone button stays hidden. Serve the UI over HTTPS (for example `tailscale serve`) to dictate from another machine.
- Offline tests: `python -m pytest tests/test_transcription.py -q` (Oreus mocked), `cd ui; npm test` (WAV encoding),
  `node qa/dictation-qa.mjs` against `vite preview` (real browser, fake microphone, mocked routes).

## Déploiement Docker (VM Linux)

L'image (`code/Dockerfile`) construit l'interface avec Node puis embarque l'agent Python ; `code/docker-compose.yml`
la lance. Prérequis sur la VM : Docker avec le plugin compose, et **Tailscale connecté** (la sandbox n'est
joignable que par le tailnet).

```bash
curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up   # une fois
git clone <dépôt> && cd <dépôt>/code
cp .env.example .env        # renseigner IQ_OREUS_KEY (clé de l'agent Oreus)
docker compose up -d --build
```

L'interface est alors sur `http://<VM>:8100`. Le conteneur partage le réseau de la VM (`network_mode: host`) :
il atteint le tailnet et résout les noms `*.ts.net` comme la VM. Pour ne l'exposer qu'au tailnet, mettre
`IQ_HOST` à l'IP Tailscale de la VM (`tailscale ip -4`) dans `.env` : l'interface pilote le bras et consomme
la clé Oreus, elle ne doit pas être ouverte à Internet.

Données (volume `clawbot-data`, monté sur `/data`) : `calibration.json` (copié depuis l'image au premier
démarrage) et `runs/` (journaux, images, rapports). Commandes utiles, depuis `code/` :

```bash
docker compose logs -f                                  # journal du serveur
docker compose run --rm clawbot run S1 --seed 3       # un scénario en ligne de commande
docker compose run --rm clawbot run-all --seeds 1 2 3
docker compose run --rm clawbot calibrate             # recalibration, gardée dans le volume
docker compose cp clawbot:/data/runs ./runs           # récupérer les rapports
git pull && docker compose up -d --build                # mise à jour
```

La file de missions est celle du serveur : ne pas lancer de `run` en ligne de commande pendant qu'une mission tourne
depuis l'interface (les deux piloteraient le même bras).

Chaque exécution écrit dans `runs/<date>-<scénario>-seed<n>/` :
- `api.jsonl` : chaque appel à l'API (requête, réponse, durée, tentative) ;
- `journal.jsonl` : ce que l'agent a vu, décidé, fait, vérifié ;
- `obsNN.png/json` : chaque perception, annotée ;
- `report.json` / `report.md` : réussi ou échoué, écart avec le point évalué, cause d'échec.

## Comment ça marche

| Étape | Module | Endpoints |
|---|---|---|
| Comprendre | agent Oreus + `challenges/__init__.py:from_llm` (validation), sinon `parse` (règles) | `app.oreus.ai/.../chat/completions` |
| Percevoir | `perception.py` + `calibration.py` | `/image/top/rgb`, `/image/top/depth` |
| Planifier | `challenges/manipulation.py:solve` (un cube), `challenges/tri.py:solve` (tri) | — |
| Agir | `robot.py`, `kinematics.py` | `/move/pose/manipulator`, `/move/joints/manipulator`, `/move/gripper`, `/kinematics/forward`, `/state/robot`, `/move/stop` |
| Vérifier | `challenges/*.py`, `run.py:evaluate`, `challenges/tri.py:evaluate` | `/image/gripper/rgb`, `/image/top/*` |
| Préparer | `run.py:Context.prepare` | `/sandbox/scenario/{id}` |

- **Détection** : cubes = couleur saturée, plateaux = même teinte pâle. Taille d'un cube = sa hauteur sur la carte de
  profondeur (25 mm petit, 35 mm grand). Gauche/droite = l'image de la caméra du dessus.
- **Calibration** : aucun paramètre caméra n'est documenté. Sur la scène présente, le bras va à une grille de
  positions (`/move/pose`, qui refuse tout au-delà de ~0,3 m) ; sa pointe réelle est donnée par `/kinematics/forward`,
  sa position image par la carte de profondeur. Modèle sténopé physique : centre optique au milieu de l'image, focale
  unique (trouvée : 914 px, soit 70° de champ) et pose de la caméra par Kabsch. Un ajustement libre à 12 coefficients
  collait aux points mesurés mais se trompait de 15 mm au bord de la table (cubes lointains manqués). Les points
  mesurés sont gardés dans `runs/<date>-calibration/points.json`.
- **Mouvement** : `/move/pose` ne place pas la pointe au point demandé (écart de plusieurs cm, orientation libre et
  imprévisible). `kinematics.py` résout donc une cinématique inverse numérique sur `/kinematics/forward` (pointe au
  point voulu, pince verticale, mâchoires à plat et alignées sur les faces du cube) puis commande `/move/joints`.
  La pointe de `/kinematics/forward` est le bout de la mâchoire fixe : la prise la décale d'un demi-côté de cube.
- **Compréhension** : la consigne est envoyée à l'agent Oreus « ClawBot - Compréhension des consignes »
  (Mistral-Small-4, instructions dans [oreus_agent.md](oreus_agent.md)), qui rend un objectif JSON
  (`{action: place|take, cube: {color, size, side}, tray: {...}}`, ou `{action: sort, rules: [...]}` pour un tri) ou
  une question si la consigne est ambiguë. Synonymes et tournures libres passent : plateforme, bac, plaque, support
  pour plateau ; boîte, bloc, brique, pièce pour cube ; azur, doré, émeraude… pour les couleurs ; gros, mini pour les
  tailles (« la grosse boîte dorée sur la plateforme de droite »). L'analyse par règles connaît les mêmes synonymes
  (`manipulation.py:SYNONYMS`). La réponse est validée : seules les
  valeurs que la perception sait reconnaître sont acceptées. L'agent ne choisit ni objet ni mouvement : la sélection
  reste déterministe (`select`). Oreus injoignable ou réponse invalide : analyse par règles, signalée dans le journal.
- **Préparation** : avant chaque scénario, on le recharge (`/sandbox/scenario/{id}`), ce qui remet sa scène à l'état
  initial ; `/sandbox/reset` n'est pas utilisé. On attend que la caméra réponde, puis que les objets aient fini de
  tomber (deux perceptions identiques).
- **Vérification** : après la saisie, la caméra de pince doit montrer la couleur du cube entre les mâchoires (le bras
  n'est pas replié cube en main) ; en cas d'échec, nouvelle perception et nouvel essai (3 au plus). Après le dépôt, le
  cube doit être dans le plateau. **Contrôles à la caméra de pince** : cube levé (il faut plus de 22 % de sa couleur
  entre les mâchoires et une pince qui ne s'est pas refermée à fond ; sur les vrais essais, 25 à 66 % et 17 à 26° cube
  tenu, 9 à 19 % et ~2° pince vide), puis de nouveau au-dessus du plateau, avant d'ouvrir : si le cube a glissé en
  route, la pince ne s'ouvre pas, l'agent le cherche sur la table (le cube de même sorte apparu là où il n'y avait
  rien) et le reprend une fois. **Contrôle final** sur l'image du dessus, bras replié : le cube dans le plateau, et
  les autres cubes restés à leur place (sinon il le signale).
  Le rapport compare la scène finale au « point évalué » du scénario (`scenarios.py`), indépendamment de l'agent.
- **Tri multi-objets** (`challenges/tri.py`) : l'objectif est une liste de règles `{cube: critères, tray: critères}` ;
  `tray: {color: "same"}` = plateau de la couleur du cube. Chaque cube suit la première règle qui le désigne (une
  exception se place avant la règle générale) ; un cube qu'aucune règle ne vise ne bouge pas, un cube sans plateau
  possible (pas de plateau vert) est laissé et signalé. Plan : le cube le plus proche du bras d'abord. Un plateau
  (11 cm) qui recevra plusieurs cubes est rempli par les coins, l'emplacement choisi étant le plus éloigné des cubes
  déjà posés. La pince ne s'ouvre au lâcher que de 15° au-delà de l'angle de prise, pour ne pas bousculer les
  voisins. Après chaque dépôt, nouvelle perception et nouveau calcul de ce qui reste à ranger : un cube bousculé est
  repris. Un cube impossible à saisir est mis de côté, les autres sont rangés quand même. « Le bleu le plus à droite »
  se lit une fois, sur la scène de départ, puis ce cube est suivi par sa position (sinon, une fois des cubes déplacés,
  « le plus à droite » désignerait un autre cube). **Plan annoncé** avant d'agir (liste ordonnée des déplacements),
  **contrôle final** règle par règle sur l'image du dessus, et **second passage** si ce contrôle échoue.
- **Autonomie** (`challenges/autonomie.py`, `session.py`) : « range la zone de travail » applique, dans l'ordre, les
  règles de la consigne, les règles annoncées dans la conversation (la plus récente d'abord), puis « chaque cube sur
  le plateau de sa couleur ». **Avant d'agir**, l'agent vérifie que c'est applicable à la scène vue : un cube sans
  plateau possible est une ambiguïté, il demande où le mettre (ou s'il faut le laisser) et attend la réponse. S8 et S9
  : notre lecture, faute de règles données par le PDF, est « par couleur » ; poser la question quand la scène est
  ambiguë compte comme une réussite (`question_ok`).
- **Simulation** (`dryrun.py`) : le vrai code de l'agent (compréhension, règles, questions, plan, exécution, contrôles)
  tourne sur une scène simulée ; seuls les gestes sont remplacés (saisie ratée 15 % du temps, dépôt à ~1 cm près, 10 %
  de chances de bousculer un voisin, 5 % de cubes qui glissent de la pince en route). Avec 25 % de glissades : toujours
  180/180, l'agent retrouve le cube tombé (même celui désigné par « le plus à droite ») et le reprend. Un arbitre indépendant de l'agent vérifie chaque cube par son identité. Bilan
  (`dry-run --bench 30 --no-oreus`, 6 cas : S3, rangement, règle annoncée + S8, exception S7, S9 avec « laisse-le »,
  cube sans plateau + destination) : **180/180** ; avec des aléas doublés 177/180 et triplés 158/180, **jamais de
  succès annoncé à tort** (chaque échec est reconnu, cause donnée : cube impossible à saisir 3 fois). Avec l'agent
  Oreus pour la compréhension : 48/48 (8 scènes par cas). Sur les 31 scènes enregistrées lors des vrais essais :
  31/31 rangées, question posée dans les 22 où un cube n'avait pas de plateau de sa couleur. Limite : la perception
  est parfaite en simulation (c'est le raisonnement qui est testé ici, pas la vision ni les gestes).
- **Ajouter un défi** : un module dans `challenges/` avec `parse`, `from_llm`, `describe_goal` et `solve`, enregistré
  dans `challenges/__init__.py` (`ACTIONS`), et ses scénarios dans `scenarios.py`.

## Anomalies de la sandbox (à remonter aux organisateurs)

1. `POST /move/gripper` répond toujours 500 alors que la pince bouge : l'agent ne réessaie pas et lit l'angle dans `/state/robot`.
2. `GET /state/robot` répond 500 pour certaines poses du bras (dont la pose d'accueil après reset) : mode dégradé
   (attente fixe au lieu de la surveillance des articulations) jusqu'au mouvement suivant.
3. `POST /move/pose/manipulator` ne met pas la pointe au point demandé (plusieurs cm d'écart, orientation imprévisible),
   refuse comme « hors de l'espace de travail » des points au-delà de ~0,3 m que `/move/joints` atteint, et la pose de
   `/state/robot` n'est pas dans le même repère que `/kinematics/forward`.
4. `POST /sandbox/reset` répond `{"sucess": false}` (faute de frappe `sucess` dans la spec) mais redémarre la simulation.
5. `POST /sandbox/scenario/{id}` n'efface pas toujours la scène précédente : objets accumulés, ou cubes manquants.
6. Quand la pince serre un cube, `gripper_executing` reste vrai plusieurs secondes : l'agent juge l'arrêt sur la
   stabilité des articulations.
7. Si une mâchoire touche la table, MoveIt refuse ensuite tout mouvement (`START_STATE_IN_COLLISION`), même pince
   ouverte de 18° : seule une ouverture franche libère le bras. D'où une hauteur de saisie de 2 cm.
8. `POST /move/joints/manipulator` a répondu 500 trois fois de suite sur une cible valide, acceptée plus tard : en cas
   de 500, l'agent attend que bras et pince soient libres puis renvoie le mouvement une fois.
9. Une même seed ne redonne pas toujours la même disposition (S1 seed 1 : deux dispositions différentes observées).
10. `POST /move/joints/manipulator` répond parfois `execution_failed CONTROL_FAILED` alors que le bras est arrivé
    (écart < 1°, vu sur la position repliée) : l'agent accepte le mouvement si la position finale est à moins de 2° de
    la cible.
