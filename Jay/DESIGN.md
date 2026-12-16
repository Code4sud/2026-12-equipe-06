# Le Système de ce projet (écrit par Jay, planche Système)

Stack : variables CSS, interface html.
Jetons déclarés dans : code/ui/static/style.css.

## Échelles
- Espacements : 2, 4, 6, 8, 10, 12, 14, 16, 20 px.
- Rayons : 8, 10, 20 px.

## Couleurs (jetons)
- `--border` → #2a313b
- `--muted` → #9aa4b2
- `--bad` → #e05252
- `--ok` → #37c871
- `--panel2` → #1d232b
- `--text` → #e8ecf1
- `--warn` → #f2a13a
- `--accent` → #4da3ff
- `--bg` → #101418
- `--panel` → #171c22

## Typographie
- `ts-12-400` : 12px, graisse 400 (3 usage(s))
- `ts-13-400` : 13px, graisse 400 (2 usage(s))
- `ts-11-400` : 11px, graisse 400 (1 usage(s))
- `ts-13-600` : 13px, graisse 600 (1 usage(s))
- `ts-13.5-400-1.45` : 13.5px, graisse 400 / 1.45 (1 usage(s))
- `ts-14-600` : 14px, graisse 600 (1 usage(s))

## Règles
- Jamais de couleur, d'espacement ni de rayon en dur : prendre le jeton ou le cran de l'échelle, par `var(--x)` en CSS.
- Réutiliser les composants listés plutôt qu'en réécrire un ; une variante nouvelle s'ajoute au composant existant.
- Pas de nouveau style de texte : fusionner dans un style existant (taille, graisse, interligne).
- Quand le résultat d'un outil dit « Système : … » ou « Depuis le verrou : … », répare avant de finir le tour.
## Règles maison
(à vous : ce que Jay doit suivre et que le code ne dit pas, gardé tel quel à chaque réécriture)
