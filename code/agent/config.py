"""Configuration de l'agent : limites du bras, paramètres de prise, serveurs.

Tout est en mètres (API SO101F). Aucune position de cube ou de plateau ici :
ce sont les limites du MATERIEL, les objets viennent de la perception.
"""
from __future__ import annotations

import json
from dataclasses import dataclass, field, asdict


@dataclass(frozen=True)
class RobotLimits:
    """Volume de travail du bras SO101F à six axes (valeurs indicatives, à caler sur la sandbox)."""
    x_min: float = 0.08
    x_max: float = 0.42
    y_min: float = -0.17
    y_max: float = 0.17
    z_min: float = 0.02          # ne jamais descendre la pince sous le plan
    z_max: float = 0.40
    z_grasp: float = 0.022       # hauteur de saisie (au-dessus du plan)
    z_hover: float = 0.09        # approche au-dessus d'un objet
    z_transport: float = 0.12    # hauteur de transport avec un objet


@dataclass(frozen=True)
class GripParams:
    """Largeurs de pince selon la taille du cube (m)."""
    open: float = 0.075
    close_large: float = 0.044
    close_small: float = 0.032
    approach: float = 0.018      # ouverture de pré-prise, juste avant fermeture


@dataclass
class AgentConfig:
    base_url: str = "http://127.0.0.1:8000"
    poll_interval: float = 0.15
    move_timeout: float = 25.0
    limits: RobotLimits = field(default_factory=RobotLimits)
    grip: GripParams = field(default_factory=GripParams)
    max_replans: int = 2
    verify_margin_xy: float = 0.05      # tolérance pour « le cube est dans le plateau »
    llm_backend: str = "heuristic"      # "heuristic" | "oreus" (à brancher quand l'accès est donné)
    vlm_backend: str = "opencv"         # "opencv" | "oreus"
    verbose: bool = True

    def clamp_to_limits(self, x: float, y: float, z: float) -> tuple[float, float, float] | None:
        """Rend la pose bornée aux limites, ou None si elle est hors volume de travail."""
        if not (self.limits.x_min <= x <= self.limits.x_max):
            return None
        if not (self.limits.y_min <= y <= self.limits.y_max):
            return None
        z = min(max(z, self.limits.z_min), self.limits.z_max)
        return x, y, z

    def as_dict(self) -> dict:
        return asdict(self)


def load_config(path: str | None = None) -> AgentConfig:
    """Charge la config depuis un JSON (clé par clé, défauts sinon)."""
    if path is None:
        return AgentConfig()
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    cfg = AgentConfig()
    for key, value in data.items():
        if key == "limits":
            cfg.limits = RobotLimits(**value)
        elif key == "grip":
            cfg.grip = GripParams(**value)
        elif hasattr(cfg, key):
            setattr(cfg, key, value)
    return cfg
