**Projet & cadre**
- Projet actif : hackathon Agentic Robotics Challenge iQANTO, équipe 06 (`Code4Sud × Oreus`).
- Dépôt local : `C:\Users\Nicolas\Documents\2026-12-equipe-06`.
- Contrainte de dépôt : accès à la Sandbox API fourni seulement le mercredi ; développement initial basé sur un simulateur/mock local.
- Règles d'édition (JAY.md) : l'IA lit tout le dossier mais n'écrit nativement que dans `/Jay` (documents) ou via des scripts exécutés. Le code applicatif est prévu dans `/code` (édité en place à la racine).

**Stack & architecture validées**
- Backend et logique agent en **Python**.
- Frontend (si requis) en **TypeScript / React**.
- Cœur de l'agent : approche hybride (**Mix VLM + LLM**) combinant vision et raisonnement textuel.
- Composants architecturaux identifiés : Perception (VLM/OpenCV), Planning (LLM), Exécution, Vérification (logique déterministe/code), Explication (traces/logs).
- Interface de simulation locale prévue sous forme de serveur web léger (ex. FastAPI) servant des endpoints type `/state`, `/image`, `/move`.

**Travaux en cours (Backlog)**
- **Étape 9 (Frontend/UI)** : Implémenter une UI interactive. Choix stratégique : privilégier un bundle React pré-compilé (via `esbuild`) servi statiquement par le backend pour garantir l'autonomie hors-ligne lors de la démo, plutôt que dépendre d'un CDN. Besoin de tester le flux complet (Serveur Agent + Simulateur) et valider le rendu visuel.
- **Étape 10 (Documentation)** : Finaliser le `README.md` (installation, lancement, résumé architecture) et remplir le fichier `projet.json` (pitch, description, stack).
