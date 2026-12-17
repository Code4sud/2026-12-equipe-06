"""Cinématique inverse numérique construite sur /kinematics/forward (seul modèle du bras fourni par l'API).

Pourquoi : /move/pose laisse l'orientation de la pince libre et ne met pas la pointe au point demandé.
On résout donc nous-mêmes les articulations pour : pointe au point voulu, pince la plus verticale possible,
mâchoires horizontales (elles s'ouvrent à plat, de part et d'autre du cube). Puis /move/joints.

Repère pointe (constaté) : rotation R = Rz(yaw)·Ry(pitch)·Rx(roll) ; axe z local = direction de la pince,
axe x local = sens d'ouverture (de la mâchoire mobile vers la fixe).
"""
from __future__ import annotations

import numpy as np

from .api import JOINTS, RobotAPI

# bornes des articulations de la spec (ManipulatorJointsRequest), 1° de marge
LIMITS = {"shoulder_pan": (-108.9, 108.9), "shoulder_lift": (-88.9, 73.9), "elbow_flex": (-90.5, 73.9),
          "wrist_flex": (-90.5, 63.9), "wrist_roll": (-73.9, 118.9)}


def rpy_matrix(roll: float, pitch: float, yaw: float) -> np.ndarray:
    r, p, y = np.radians([roll, pitch, yaw])
    rx = np.array([[1, 0, 0], [0, np.cos(r), -np.sin(r)], [0, np.sin(r), np.cos(r)]])
    ry = np.array([[np.cos(p), 0, np.sin(p)], [0, 1, 0], [-np.sin(p), 0, np.cos(p)]])
    rz = np.array([[np.cos(y), -np.sin(y), 0], [np.sin(y), np.cos(y), 0], [0, 0, 1]])
    return rz @ ry @ rx


class Kinematics:
    def __init__(self, api: RobotAPI):
        self.api = api
        self._cache: dict[tuple, tuple[np.ndarray, np.ndarray]] = {}

    def fk(self, q: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        # /kinematics/forward est déterministe : les mêmes articulations ne repassent pas par le réseau
        key = tuple(np.round(q, 3))
        if key not in self._cache:
            r = self.api.forward(**dict(zip(JOINTS, map(float, q))))
            self._cache[key] = np.array([r["x"], r["y"], r["z"]]), rpy_matrix(r["roll"], r["pitch"], r["yaw"])
        return self._cache[key]

    def _residual(self, q, target, w_down, yaw):
        p, R = self.fk(q)
        r = [(p - target) * 1000.0,                          # mm
             [w_down * (1.0 + R[2, 2]),                      # pince vers le bas (z local = -z)
              30.0 * R[2, 0]]]                               # mâchoires à plat (x local horizontal)
        if yaw is not None:  # mâchoires parallèles aux faces du cube (symétrie de 90°)
            r.append([20.0 * (1.0 - np.cos(4.0 * (np.arctan2(R[1, 0], R[0, 0]) - np.radians(yaw))))])
        return np.concatenate(r)

    def ik(self, target, q0: dict, yaw: float | None = None, w_down: float = 15.0, iters: int = 25) -> tuple[dict, float]:
        """Rend (articulations, erreur de position en m). Levenberg-Marquardt, jacobien par différences finies.

        yaw : orientation du cube dans le repère robot (degrés), pour aligner les mâchoires sur ses faces."""
        lo = np.array([LIMITS[j][0] for j in JOINTS])
        hi = np.array([LIMITS[j][1] for j in JOINTS])
        target = np.asarray(target, float)
        q = np.clip(np.array([q0[j] for j in JOINTS], float), lo, hi)
        r = self._residual(q, target, w_down, yaw)
        lam = 1.0
        for _ in range(iters):
            J = np.empty((len(r), len(q)))
            for k in range(len(q)):
                dq = np.zeros_like(q)
                dq[k] = 0.5 if q[k] + 0.5 <= hi[k] else -0.5
                J[:, k] = (self._residual(q + dq, target, w_down, yaw) - r) / dq[k]
            step = np.linalg.solve(J.T @ J + lam * np.eye(len(q)), -J.T @ r)
            q_new = np.clip(q + np.clip(step, -15, 15), lo, hi)
            r_new = self._residual(q_new, target, w_down, yaw)
            if r_new @ r_new < r @ r:
                q, r, lam = q_new, r_new, lam * 0.5
                if np.linalg.norm(r[:3]) < 0.7 and np.linalg.norm(step) < 0.2:
                    break
            else:
                lam *= 4
        return dict(zip(JOINTS, map(float, q))), float(np.linalg.norm(r[:3]) / 1000)

    def frame(self, q: dict) -> tuple[np.ndarray, np.ndarray]:
        return self.fk(np.array([q[j] for j in JOINTS]))


def seed_for(x: float, y: float) -> dict:
    """Point de départ de l'IK : bras tourné vers la cible (pan positif = vers les y négatifs, constaté)."""
    return {"shoulder_pan": float(np.clip(-np.degrees(np.arctan2(y, x)), -100, 100)), "shoulder_lift": 10.0,
            "elbow_flex": 30.0, "wrist_flex": 50.0, "wrist_roll": 0.0}


def solve(kin: Kinematics, target, seeds: list[dict], yaw: float | None = None, tol: float = 0.002) -> tuple[dict, float]:
    """IK depuis plusieurs points de départ : on garde le premier sous la tolérance, sinon le meilleur."""
    best = None
    for q0 in seeds:
        q, err = kin.ik(target, q0, yaw)
        if best is None or err < best[1]:
            best = (q, err)
        if err < tol:
            break
    return best
