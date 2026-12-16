"""Physique simplifiée du simulateur local : scène, bras, pince, collisions.

Repère monde (m) : +x = devant (loin de l'opérateur), +y = vers la droite,
+z = hauteur au-dessus de la table. Le bras base en (0, 0, 0) ; la zone de
travail est x [0.10, 0.42], y [-0.17, 0.17].

Le simulateur exécute les commandes en tâche de fond et met à jour "busy"
pour que l'agent attende la fin du mouvement, comme sur la sandbox.
"""
from __future__ import annotations

import threading
import time

from .scenes import LARGE_SIDE, SMALL_SIDE, Scene, SceneWall

TABLE_Z = 0.0
SPEED = 0.55          # m/s approximatif du TCP
GRIP_TIME = 0.35      # s pour un mouvement de pince
GRASP_RADIUS = 0.03   # distance TCP-cube pour une saisie


def _cube_side(size: str) -> float:
    return LARGE_SIDE if size == "grand" else SMALL_SIDE


class Cube:
    def __init__(self, cid: str, color: str, size: str, x: float, y: float):
        self.id = cid
        self.color = color
        self.size = size
        self.side = _cube_side(size)
        self.x = x
        self.y = y
        self.z = TABLE_Z
        self.held = False

    def top_z(self) -> float:
        return self.z + self.side

    def describe(self) -> dict:
        return {"id": self.id, "color": self.color, "size": self.size,
                "x": round(self.x, 4), "y": round(self.y, 4), "z": round(self.z, 4),
                "held": self.held}


class Tray:
    def __init__(self, tid: str, color: str, x: float, y: float):
        self.id = tid
        self.color = color
        self.x = x
        self.y = y
        self.inner = 0.045      # demi-largeur intérieure
        self.contents: list[str] = []

    def contains(self, x: float, y: float, margin: float = 0.0) -> bool:
        return abs(x - self.x) <= self.inner + margin and abs(y - self.y) <= self.inner + margin

    def describe(self) -> dict:
        return {"id": self.id, "color": self.color,
                "x": round(self.x, 4), "y": round(self.y, 4), "contents": list(self.contents)}


class Wall:
    def __init__(self, w: SceneWall, kind: str = "wall"):
        self.x0, self.y0, self.x1, self.y1, self.h = w.x0, w.y0, w.x1, w.y1, w.h
        self.kind = kind        # "wall" = paroi du bac, "rim" = rebord de plateau

    def hits(self, x: float, y: float, z: float, margin: float = 0.0) -> bool:
        """Le point (x, y, z) entre-t-il dans la paroi (marge = demi-pince) ?"""
        return (self.x0 - margin <= x <= self.x1 + margin
                and self.y0 - margin <= y <= self.y1 + margin
                and z <= self.h)

    def describe(self) -> dict:
        return {"x0": self.x0, "y0": self.y0, "x1": self.x1, "y1": self.y1,
                "h": self.h, "kind": self.kind}


class Manipulator:
    """Bras à six axes, simplifié en TCP (tool center point) + pince."""

    def __init__(self):
        self.x = 0.0
        self.y = 0.0
        self.z = 0.10
        self.roll = 0.0
        self.grip_width = 0.075
        self.grip_open = True
        self.holding: Cube | None = None
        self.busy = False
        self.collisions = 0
        self.on_release = None    # branché par la Simulation : dépose un cube relâché
        self._lock = threading.Lock()
        self._cubes: list[Cube] = []
        self._walls: list[Wall] = []

    def pose(self) -> dict:
        return {"x": round(self.x, 4), "y": round(self.y, 4), "z": round(self.z, 4),
                "roll": round(self.roll, 3), "busy": self.busy}

    def gripper_state(self) -> dict:
        return {"width": round(self.grip_width, 4), "open": self.grip_open,
                "holding": self.holding.id if self.holding else None}

    # --- commandes, exécutées en tâche de fond
    def cmd_move_pose(self, x: float, y: float, z: float, roll: float = 0.0) -> dict:
        with self._lock:
            if self.busy:
                return {"status": "refused", "reason": "manipulator busy"}
            self._start(lambda: self._move_to(x, y, z, roll))
        return {"status": "accepted"}

    def cmd_move_joints(self, joints: list[float]) -> dict:
        # pas de cinématique inverse dans le simulateur : commandes acceptées, sans effet TCP
        return {"status": "accepted", "note": "simulation : joints acceptés, TCP inchangé"}

    def cmd_move_gripper(self, width: float) -> dict:
        with self._lock:
            if self.busy:
                return {"status": "refused", "reason": "manipulator busy"}
            self._start(self._grip_move, width)
        return {"status": "accepted"}

    def cmd_stop(self) -> dict:
        self.busy = False   # le mouvement en cours s'arrête au prochain pas
        return {"status": "stopped"}

    def _start(self, fn, *args) -> None:
        self.busy = True
        threading.Thread(target=self._run, args=(fn, *args), daemon=True).start()

    def _run(self, fn, *args) -> None:
        try:
            fn(*args)
        finally:
            self.busy = False

    def _move_to(self, x: float, y: float, z: float, roll: float) -> None:
        dist = ((x - self.x) ** 2 + (y - self.y) ** 2 + (z - self.z) ** 2) ** 0.5
        steps = max(1, int(dist / SPEED / 0.02))
        sx = (x - self.x) / steps
        sy = (y - self.y) / steps
        sz = (z - self.z) / steps
        sroll = (roll - self.roll) / steps
        for _ in range(steps):
            if not self.busy:
                return
            self.x += sx
            self.y += sy
            self.z += sz
            self.roll += sroll
            if self.holding is not None:
                # le cube tenu suit la pince, sa face haute au niveau du TCP
                self.holding.x = self.x
                self.holding.y = self.y
                self.holding.z = self.z - self.holding.side
            time.sleep(0.02)
        self.x, self.y, self.z = x, y, z
        self.roll = roll
        if self.holding is not None:
            self.holding.x = self.x
            self.holding.y = self.y
            self.holding.z = self.z - self.holding.side
        self._check_collisions()

    def _grip_move(self, width: float) -> None:
        time.sleep(GRIP_TIME)
        self.grip_width = min(max(width, 0.0), 0.08)
        self.grip_open = self.grip_width > 0.05
        self._update_grip()

    def _update_grip(self) -> None:
        """Fermer la pince saisit un cube sous la pince ; ouvrir le relâche."""
        if self.holding is None and not self.grip_open:
            for c in self._cubes:
                if c.held:
                    continue
                d = ((c.x - self.x) ** 2 + (c.y - self.y) ** 2) ** 0.5
                if d < GRASP_RADIUS and abs(c.z - TABLE_Z) < 0.005:
                    self.holding = c
                    c.held = True
                    break
        elif self.holding is not None and self.grip_open:
            c = self.holding
            c.held = False
            self.holding = None
            if self.on_release is not None:
                self.on_release(c)

    def _check_collisions(self) -> None:
        """TCP sous le plan ou dans une paroi/rebord = collision comptée."""
        for w in self._walls:
            if w.hits(self.x, self.y, self.z, margin=0.03):
                self.collisions += 1
                return
        if self.z < TABLE_Z + 0.005:
            self.collisions += 1

    def bind(self, cubes: list[Cube], walls: list[Wall]) -> None:
        self._cubes = cubes
        self._walls = walls


def _tray_rim_walls(cx: float, cy: float) -> list[Wall]:
    """Le rebord d'un plateau = quatre bandes fines de 0.012 m de haut.

    Intérieur : demi-largeur 0.045. Extérieur : 0.055. L'agent doit déposer
    en visant le centre du plateau, en descendant depuis au-dessus.
    """
    i, o = 0.045, 0.055
    raw = [
        SceneWall(cx - o, cy + i, cx + o, cy + o, 0.012),   # nord
        SceneWall(cx - o, cy - o, cx + o, cy - i, 0.012),   # sud
        SceneWall(cx - o, cy - o, cx - i, cy + o, 0.012),   # ouest
        SceneWall(cx + i, cy - o, cx + o, cy + o, 0.012),   # est
    ]
    return [Wall(w, kind="rim") for w in raw]


class Simulation:
    """Une scène chargée, son bras, ses objets."""

    def __init__(self):
        self.scene: Scene | None = None
        self.cubes: list[Cube] = []
        self.trays: list[Tray] = []
        self.walls: list[Wall] = []
        self.arm = Manipulator()

    # --- chargement
    def load(self, scene: Scene) -> dict:
        self.scene = scene
        self.cubes = [Cube(f"{c.color}-{i}", c.color, c.size, c.x, c.y)
                      for i, c in enumerate(scene.cubes)]
        self.trays = [Tray(t.color, t.color, t.x, t.y) for t in scene.trays]
        self.walls = [Wall(w, kind="wall") for w in scene.walls]
        for t in self.trays:
            self.walls.extend(_tray_rim_walls(t.x, t.y))
        self.arm.bind(self.cubes, self.walls)
        self.arm.on_release = self._on_release
        self.arm.x, self.arm.y, self.arm.z = 0.0, 0.0, 0.10
        self.arm.holding = None
        self.arm.grip_width = 0.075
        self.arm.grip_open = True
        self.arm.collisions = 0
        return self.summary()

    def reset(self) -> dict:
        if self.scene is not None:
            return self.load(self.scene)
        return self.summary()

    # --- évolution du monde (quand la pince relâche un cube)
    def _on_release(self, c: Cube) -> None:
        """Le cube tombe sur le plan, sur un autre cube, ou dans un plateau si le TCP y est."""
        c.x, c.y = self.arm.x, self.arm.y
        tray = next((t for t in self.trays if t.contains(c.x, c.y)), None)
        if tray is not None:
            # ne pas poser sur un cube déjà là : décaler du côté libre du plateau
            others = [self.cubes_by_id(cid) for cid in tray.contents if cid != c.id]
            others = [o for o in others if o is not None]
            for o in others:
                need = (o.side + c.side) / 2 + 0.004
                if abs(c.x - o.x) < need and abs(c.y - o.y) < need:
                    for nx in (o.x - need, o.x + need):
                        if tray.contains(nx, c.y):
                            c.x = nx
                            break
        # hauteur : sur le plan, ou empilé si chevauchement résiduel
        z = TABLE_Z
        for other in self.cubes:
            if other is c or other.held:
                continue
            if (abs(other.x - c.x) < other.side / 2 + c.side / 2
                    and abs(other.y - c.y) < other.side / 2 + c.side / 2):
                z = max(z, other.z + other.side)
        c.z = z
        # contenu du plateau, d'après la position FINALE
        for t in self.trays:
            if t.contains(c.x, c.y):
                if c.id not in t.contents:
                    t.contents.append(c.id)
                break
        else:
            for t in self.trays:
                if c.id in t.contents:
                    t.contents.remove(c.id)

    def cubes_by_id(self, cid: str) -> Cube | None:
        for c in self.cubes:
            if c.id == cid:
                return c
        return None

    # --- états exposés par l'API
    def state_platform(self) -> dict:
        return {
            "scene": self.scene.id if self.scene else None,
            "instruction": self.scene.instruction if self.scene else None,
            "rules": self.scene.rules if self.scene else None,
            "cubes": [c.describe() for c in self.cubes],
            "trays": [t.describe() for t in self.trays],
            "walls": [w.describe() for w in self.walls],
        }

    def state_manipulator(self) -> dict:
        return self.arm.pose()

    def state_gripper(self) -> dict:
        return self.arm.gripper_state()

    def summary(self) -> dict:
        return {"scene": self.scene.id if self.scene else None,
                "cubes": len(self.cubes), "trays": len(self.trays),
                "walls": len(self.walls)}
