"""Monde symbolique : cubes, plateaux, pince, bus de données de l'agent.

Le monde est reconstruit après CHAQUE perception ; les relations spatiales
("à gauche de", "le plus près de", "le troisième") sont des fonctions pures
sur ce monde, testables sans robot ni API.
"""
from __future__ import annotations

import time
from dataclasses import dataclass, field
from enum import Enum


class Color(str, Enum):
    BLUE = "bleu"
    RED = "rouge"
    GREEN = "vert"
    YELLOW = "jaune"


class Size(str, Enum):
    LARGE = "grand"
    SMALL = "petit"


@dataclass
class Vector3:
    x: float
    y: float
    z: float

    def distance_to(self, other: "Vector3") -> float:
        return ((self.x - other.x) ** 2 + (self.y - other.y) ** 2 + (self.z - other.z) ** 2) ** 0.5


@dataclass
class Cube:
    id: str
    color: Color
    size: Size
    pose: Vector3
    held: bool = False

    def describe(self) -> str:
        return f"cube {self.color.value} {self.size.value} ({self.id}) à ({self.pose.x:.3f}, {self.pose.y:.3f})"


@dataclass
class Tray:
    id: str
    color: Color
    pose: Vector3           # centre du plateau
    width: float = 0.09     # demi-largeur utile à la perception
    height: float = 0.09
    contents: list[str] = field(default_factory=list)   # ids de cubes déposés

    def contains(self, p: Vector3, margin: float = 0.0) -> bool:
        return (
            abs(p.x - self.pose.x) <= self.width / 2 + margin
            and abs(p.y - self.pose.y) <= self.height / 2 + margin
        )

    def describe(self) -> str:
        where = "gauche" if self.pose.y < -0.05 else ("droite" if self.pose.y > 0.05 else "centre")
        inside = f", contient {len(self.contents)} cube(s)" if self.contents else ""
        return f"plateau {self.color.value} ({where}){inside}"


@dataclass
class GripperState:
    is_open: bool = True
    holding: str | None = None       # id du cube tenu
    width: float = 0.075
    pose: Vector3 = field(default_factory=lambda: Vector3(0.0, 0.0, 0.0))


@dataclass
class WorldState:
    cubes: dict[str, Cube] = field(default_factory=dict)
    trays: dict[str, Tray] = field(default_factory=dict)
    gripper: GripperState = field(default_factory=GripperState)

    # --- helpers de requête sur le monde
    def free_cubes(self) -> list[Cube]:
        return [c for c in self.cubes.values() if not c.held]

    def cubes_on_table(self) -> list[Cube]:
        return self.free_cubes()

    def tray_of_color(self, color: Color) -> Tray | None:
        for t in self.trays.values():
            if t.color == color:
                return t
        return None

    def find_tray_for(self, cube: Cube) -> Tray | None:
        """Plateau de même couleur (S1, S3)."""
        return self.tray_of_color(cube.color)

    def cubes_matching(self, color: Color | None = None, size: Size | None = None) -> list[Cube]:
        out = []
        for c in self.free_cubes():
            if color is not None and c.color != color:
                continue
            if size is not None and c.size != size:
                continue
            out.append(c)
        return out

    # --- relations spatiales (fonctions pures, testées dans tests/test_world.py)
    @staticmethod
    def left_of(a: Cube, b: Cube) -> bool:
        """Sur la vue de dessus, +x = devant, +y = vers la droite de l'opérateur.

        "à gauche de" = y plus petit (selon la convention vue caméra du dessus,
        à confirmer avec les images réelles dès mercredi ; le test fixe la convention).
        """
        return a.pose.y < b.pose.y

    @staticmethod
    def nearest_to(cube: Cube, others: list[Cube]) -> Cube | None:
        if not others:
            return None
        return min(others, key=lambda c: cube.pose.distance_to(c.pose))

    @staticmethod
    def rightmost(cubes: list[Cube]) -> Cube | None:
        if not cubes:
            return None
        return max(cubes, key=lambda c: c.pose.y)

    @staticmethod
    def nth_from_left(cubes: list[Cube], n: int) -> Cube | None:
        """n=1 : le plus à gauche. Tri par y croissant."""
        if not cubes or n < 1 or n > len(cubes):
            return None
        return sorted(cubes, key=lambda c: c.pose.y)[n - 1]

    def summary(self) -> str:
        lines = ["Scène observée :"]
        for c in self.cubes.values():
            lines.append(f"  - {c.describe()}")
        for t in self.trays.values():
            lines.append(f"  - {t.describe()}")
        g = self.gripper
        held = f", tient {g.holding}" if g.holding else ""
        lines.append(f"  - pince {'ouverte' if g.is_open else 'fermée'}{held}")
        return "\n".join(lines)


class BusKey(str, Enum):
    PERCEPTION = "perception"
    INTENT = "intent"
    PLAN = "plan"
    COMMAND = "command"
    OBSERVATION = "observation"
    VERIFICATION = "verification"
    STATUS = "status"
    FAILURE = "failure"
    QUESTION = "question"


def _brief(value) -> str:
    if isinstance(value, str):
        return value[:160]
    try:
        return str(value)[:160]
    except Exception:
        return "<indisponible>"


@dataclass
class DataBus:
    """Journal explicatif : chaque étape de la boucle y pose son verdict.

    C'est la matière de l'écran de démo : pour chaque action, la décision,
    la commande envoyée, l'observation après coup et la vérification.
    """
    entries: dict = field(default_factory=dict)
    log: list[dict] = field(default_factory=list)

    def put(self, key: BusKey, value) -> None:
        self.entries[key] = value
        self.log.append({
            "ts": round(time.time(), 3),
            "event": key.value,
            "detail": _brief(value),
        })

    def get(self, key: BusKey):
        return self.entries.get(key)

    def transcript(self) -> list[dict]:
        return list(self.log)

    def clear(self) -> None:
        self.entries.clear()
        self.log.clear()
