**Projet & cadre**
- Projet actif : hackathon Agentic Robotics Challenge iQANTO, équipe 06 (`Code4Sud × Oreus`).
- Dépôt local : `C:\Users\Nicolas\Documents\2026-12-equipe-06`.
- Règles d'édition (JAY.md) : L'IA lit tout le dossier mais n'écrit nativement que dans `/Jay` (docs) ou via scripts. Code applicatif dans `/code`.
- Méthodologie : Validation du plan/ambiguïtés requise avant implémentation. Git obligatoire avec branche dédiée `v1` et commits incrémentaux.

**Périmètre & Définition du produit (V1)**
- Défi cible : Manipulation uniquement (scénarios S1 et S2, niveau 1).
- Flux standard : Compréhension → Perception → Planification (poses) → Pick & Place → Vérification par re-perception.
- Contrainte clé : Aucune séquence figée (interdiction de hardcoder les trajectoires).
- Extensibilité : Organisation du code prévue pour l'ajout ultérieur des défis 2 à 4.

**Stack & Architecture**
- Backend/Agent : Python. Frontend (si requis) : TypeScript/React.
- Cœur agent : Approche hybride Mix VLM (vision) + LLM (raisonnement).
- Composants : Perception (VLM/OpenCV), Planning (LLM), Exécution, Vérification (déterministe), Explication (logs/traces).
- Simulation locale : Serveur web léger (FastAPI) servant les endpoints `/state`, `/image`, `/move`.
- Structure code (`./code/`) : Dossiers `agent/`, `sim/`, `tests/`, `ui/`. Scripts racine : `agent_server.py`, `capture.py`. Gestion deps : `requirements.txt`.

**API & Spécifications Techniques (Faits Verrouillés)**
- Référence unique : `openapi.json` local (OpenAPI 3.1.0, 12 chemins valides). La sandbox distante est actuellement inaccessible (Tailscale/DNS KO), la spec locale fait foi.
- Correction nécessaire : Le code existant utilise des endpoints erronés (`/state/manipulator`, etc.) et doit migrer vers les chemins valides ci-dessous.
- **Endpoints Validés** :
  - *Perception* : `GET /image/top/rgb`, `GET /image/top/depth`, `GET /image/gripper/rgb`, `GET /state/robot`.
  - *Contrôle* : `POST /move/pose/manipulator`, `POST /move/gripper`, `POST /move/joints/manipulator` (repli), `POST /move/stop`.
  - *Planification* : `POST /kinematics/forward` (cinématique directe).
  - *Scénario* : `POST /sandbox/scenario/{id}`, `POST /sandbox/reset`.

**Calibration & Contraintes Physiques**
- Objets (pixel -> monde) : Petit cube = 25 mm (0.025 m), Grand cube = 35 mm (0.035 m).
- Orientation : Repère "gauche/droite" relatif à la caméra Top (fixe).
- Caméras : Résolutions estimées (Top ~640x80, Gripper ~320x80). Calibration pixel/mètre à établir via dimensions cubes.
- Latence : Mouvements non instantanés. Nécessite logique de polling/vérification post-action.

**Environnement Technique & Blocages**
- **Python** : Absent du PATH/non installé. Installation/configuration PATH prioritaire pour débloquer l'exécution.
- **Réseau** : Accès bloqué vers la sandbox (`paiper-sandox...` injoignable). Développement initial sur simulateur/mock local basé sur la spec OpenAPI.
- **Tests** : Priorité aux tests API visuels (observation caméras) plutôt qu'unitaires purs, dès que l'accès réseau sera rétabli.

**Travaux en cours (Backlog)**
- **Prérequis immédiats** : Installer/configurer Python. Corriger les endpoints dans le code existant pour alignement strict avec `openapi.json`.
- **UI/Frontend (Étape 9)** : Implémenter interface interactive. Stratégie : Bundle React pré-compilé (via `esbuild`) servi statiquement par le backend pour autonomie hors-ligne. Valider le flux complet (Agent + Sim) et le rendu visuel.
- **Doc (Étape 10)** : Finaliser `README.md` (config env Python, lancement, archi) et remplir `projet.json` (pitch, desc, stack).
