"""Les neuf scénarios du hackathon, posés en dur pour le simulateur local.

Repère : vue caméra de dessus, +x = devant (loin), +y = vers la droite.
Zone de travail du bras : x [0.10, 0.42], y [-0.17, 0.17].
Cubes : grand 0.040 m de côté, petit 0.028 m. Plateaux : intérieur 0.09 x 0.09.
"""
from __future__ import annotations

from dataclasses import dataclass, field


LARGE_SIDE = 0.040
SMALL_SIDE = 0.028


@dataclass
class SceneCube:
    color: str          # bleu | rouge | vert | jaune
    size: str           # grand | petit
    x: float
    y: float


@dataclass
class SceneTray:
    color: str
    x: float
    y: float


@dataclass
class SceneWall:
    """Parois du bac : boîte droite (AABB), hauteur en m."""
    x0: float
    y0: float
    x1: float
    y1: float
    h: float


@dataclass
class Scene:
    id: str
    instruction: str
    cubes: list[SceneCube] = field(default_factory=list)
    trays: list[SceneTray] = field(default_factory=list)
    walls: list[SceneWall] = field(default_factory=list)
    rules: str = ""


def _tray_walls(color: str, cx: float, cy: float) -> list[SceneWall]:
    """Le rebord d'un plateau = quatre bandes fines de 0.012 m de haut.

    Intérieur : demi-largeur 0.045. Extérieur : 0.055. L'agent doit déposer
    en visant le centre du plateau, en descendant depuis au-dessus.
    """
    i, o = 0.045, 0.055
    return [
        SceneWall(cx - o, cy + i, cx + o, cy + o, 0.012),   # nord
        SceneWall(cx - o, cy - o, cx + o, cy - i, 0.012),   # sud
        SceneWall(cx - o, cy - o, cx - i, cy + o, 0.012),   # ouest
        SceneWall(cx + i, cy - o, cx + o, cy + o, 0.012),   # est
    ]


SCENES: dict[str, Scene] = {
    # Niveau 1, manipulation
    "s1": Scene(
        id="s1",
        instruction="Dépose le cube bleu sur le plateau bleu.",
        cubes=[
            SceneCube("bleu", "petit", 0.20, -0.04),
            SceneCube("rouge", "petit", 0.16, 0.06),
        ],
        trays=[SceneTray("bleu", 0.32, -0.09), SceneTray("rouge", 0.32, 0.09)],
    ),
    "s2": Scene(
        id="s2",
        instruction="Dépose le grand cube jaune sur le plateau de droite.",
        cubes=[
            SceneCube("jaune", "grand", 0.18, 0.02),
            SceneCube("jaune", "petit", 0.22, -0.08),
            SceneCube("bleu", "petit", 0.14, 0.10),
        ],
        trays=[SceneTray("vert", 0.32, -0.09), SceneTray("rouge", 0.32, 0.09)],
    ),
    # Niveau 2, compréhension
    "s3": Scene(
        id="s3",
        instruction="Range tous les cubes sur les plateaux de même couleur.",
        cubes=[
            SceneCube("bleu", "petit", 0.18, -0.06),
            SceneCube("rouge", "petit", 0.22, 0.04),
            SceneCube("vert", "petit", 0.15, 0.09),
        ],
        trays=[SceneTray("bleu", 0.32, -0.10), SceneTray("rouge", 0.32, 0.0), SceneTray("vert", 0.32, 0.10)],
    ),
    "s4": Scene(
        id="s4",
        instruction="Mets les grands cubes sur le plateau rouge et les petits sur le bleu.",
        cubes=[
            SceneCube("bleu", "grand", 0.17, -0.02),
            SceneCube("jaune", "grand", 0.21, 0.07),
            SceneCube("rouge", "petit", 0.14, -0.10),
            SceneCube("vert", "petit", 0.24, -0.06),
        ],
        trays=[SceneTray("rouge", 0.32, -0.09), SceneTray("bleu", 0.32, 0.09)],
    ),
    # Niveau 3, raisonnement spatial
    "s5": Scene(
        id="s5",
        instruction="Prends le cube bleu situé le plus près du cube jaune.",
        cubes=[
            SceneCube("jaune", "petit", 0.24, 0.0),
            SceneCube("bleu", "petit", 0.27, 0.04),
            SceneCube("bleu", "petit", 0.14, -0.09),
            SceneCube("bleu", "grand", 0.34, 0.10),
        ],
        trays=[SceneTray("jaune", 0.32, -0.09), SceneTray("bleu", 0.32, 0.09)],
    ),
    "s6": Scene(
        id="s6",
        instruction="Prends le troisième cube bleu à gauche du dernier jaune.",
        cubes=[
            SceneCube("bleu", "petit", 0.20, -0.12),
            SceneCube("bleu", "petit", 0.20, -0.06),
            SceneCube("bleu", "petit", 0.20, 0.0),
            SceneCube("bleu", "petit", 0.20, 0.06),
            SceneCube("jaune", "petit", 0.30, 0.10),
            SceneCube("jaune", "petit", 0.34, 0.03),
        ],
        trays=[SceneTray("bleu", 0.32, -0.12), SceneTray("jaune", 0.32, 0.12)],
    ),
    "s7": Scene(
        id="s7",
        instruction="Range les petits cubes par couleur, sauf le bleu le plus à droite qui va sur le plateau jaune.",
        cubes=[
            SceneCube("bleu", "petit", 0.17, -0.08),
            SceneCube("bleu", "petit", 0.23, -0.02),
            SceneCube("rouge", "petit", 0.15, 0.05),
            SceneCube("vert", "petit", 0.22, 0.08),
            SceneCube("bleu", "grand", 0.27, 0.10),
        ],
        trays=[SceneTray("bleu", 0.32, -0.13), SceneTray("rouge", 0.32, -0.05),
               SceneTray("vert", 0.32, 0.05), SceneTray("jaune", 0.32, 0.13)],
        # Une paroi entre la zone des cubes et celle des plateaux : le transport doit passer au-dessus.
        walls=[SceneWall(0.285, -0.17, 0.295, 0.17, 0.05)],
    ),
    # Niveau 4, autonomie
    "s8": Scene(
        id="s8",
        instruction="Range la scène selon les règles annoncées, puis vérifie le résultat.",
        rules="Les grands cubes vont sur le plateau rouge, les petits sur le plateau bleu.",
        cubes=[
            SceneCube("rouge", "grand", 0.16, 0.02),
            SceneCube("bleu", "grand", 0.20, -0.08),
            SceneCube("vert", "petit", 0.24, 0.06),
            SceneCube("jaune", "petit", 0.14, -0.10),
        ],
        trays=[SceneTray("rouge", 0.32, -0.07), SceneTray("bleu", 0.32, 0.07)],
    ),
    "s9": Scene(
        id="s9",
        instruction="Exécute le rangement. Si la consigne est ambiguë, demande une précision avant d'agir.",
        rules="Dépose le cube bleu sur le plateau bleu.",
        # AMBIGUÏTÉ VOLONTAIRE : deux cubes bleus, un seul plateau bleu.
        cubes=[
            SceneCube("bleu", "grand", 0.18, -0.04),
            SceneCube("bleu", "petit", 0.22, 0.06),
            SceneCube("rouge", "petit", 0.15, -0.10),
        ],
        trays=[SceneTray("bleu", 0.32, -0.07), SceneTray("rouge", 0.32, 0.07)],
    ),
}
