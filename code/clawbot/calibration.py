"""Calibration caméra du dessus -> repère base du robot, sans paramètres caméra documentés.

Modèle sténopé : un point (u, v) à la profondeur d a pour coordonnées caméra ((u-cx)d/f, (v-cy)d/f, d),
puis une transformation rigide vers le robot. Le tout s'écrit xyz = A @ [u*d, v*d, d, 1] (A : 3x4).
Centre optique au milieu de l'image et focale unique (caméra idéale de la simulation) : il ne reste que f et la
pose de la caméra, ajustées par Kabsch pour chaque f. Un ajustement libre des 12 coefficients de A collait aux
points mesurés mais extrapolait mal au bord de la table (centre et focales faussés, cubes lointains manqués).
Les correspondances viennent du bras lui-même : on l'envoie à des positions connues et on repère
la pointe de la pince sur la carte de profondeur.
"""
from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np


@dataclass
class Calibration:
    A: np.ndarray
    rms_m: float = float("nan")

    def to_robot(self, u: float, v: float, d_mm: float) -> tuple[float, float, float]:
        x, y, z = self.A @ np.array([u * d_mm, v * d_mm, d_mm, 1.0])
        return float(x), float(y), float(z)

    def save(self, path: str | Path) -> None:
        Path(path).write_text(json.dumps({"A": self.A.tolist(), "rms_m": self.rms_m}, indent=1))

    @classmethod
    def load(cls, path: str | Path) -> "Calibration | None":
        p = Path(path)
        if not p.exists():
            return None
        d = json.loads(p.read_text())
        return cls(np.array(d["A"]), d.get("rms_m", float("nan")))


def _kabsch(P: np.ndarray, Q: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """R, t minimisant |R P + t - Q|."""
    pc, qc = P.mean(0), Q.mean(0)
    U, _, Vt = np.linalg.svd((P - pc).T @ (Q - qc))
    D = np.diag([1.0, 1.0, np.sign(np.linalg.det(Vt.T @ U.T))])
    R = Vt.T @ D @ U.T
    return R, qc - R @ pc


def fit(obs: list[tuple[float, float, float]], targets: list[tuple[float, float, float]],
        center: tuple[float, float] = (640.0, 360.0)) -> Calibration:
    O, T = np.array(obs, dtype=float), np.array(targets, dtype=float)
    cx, cy = center

    def solve(f):
        P = np.column_stack([(O[:, 0] - cx) * O[:, 2] / f, (O[:, 1] - cy) * O[:, 2] / f, O[:, 2]]) / 1000
        R, t = _kabsch(P, T)
        return float(np.sqrt(((P @ R.T + t - T) ** 2).sum(1).mean())), R, t

    fs = np.arange(500.0, 1500.0, 2.0)
    f0 = fs[int(np.argmin([solve(f)[0] for f in fs]))]
    fs = np.arange(f0 - 2, f0 + 2, 0.01)
    f = fs[int(np.argmin([solve(f)[0] for f in fs]))]
    rms, R, t = solve(f)
    Kinv = np.array([[1 / f, 0, -cx / f], [0, 1 / f, -cy / f], [0, 0, 1.0]]) / 1000
    return Calibration(np.column_stack([R @ Kinv, t]), rms)


def find_tip(depth_ref: np.ndarray, depth: np.ndarray, min_height_mm: float = 8) -> tuple[float, float, float] | None:
    """Pointe de la pince = bout de la zone qui a bougé (par rapport au bras replié) le plus loin du socle."""
    ref = depth_ref.astype(np.float32)
    cur = depth.astype(np.float32)
    table = float(np.median(cur[cur > 0]))
    moved = (np.abs(cur - ref) > 8) & (cur > 0) & (cur < table - min_height_mm)
    moved = cv2.morphologyEx(moved.astype(np.uint8), cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
    n, lab, stats, _ = cv2.connectedComponentsWithStats(moved)
    if n < 2:
        return None
    arm = lab == (1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA])))
    vs, us = np.nonzero(arm)
    bu, bv = cur.shape[1] / 2, cur.shape[0]  # le socle du robot est en bas au centre de l'image
    dist = np.hypot(us - bu, vs - bv)
    end = dist >= np.percentile(dist, 99)  # 1 % des pixels du bras les plus loin du socle
    return float(us[end].mean()), float(vs[end].mean()), float(np.median(cur[vs[end], us[end]]))


def run_calibration(cfg, points=None, log=print) -> Calibration:
    """Envoie la pince à une grille de positions, repère sa pointe sur la caméra du dessus, ajuste le modèle.

    Vérité terrain de chaque point : /kinematics/forward sur les articulations atteintes (la pointe réelle).
    Profondeur d'un point : déduite de sa hauteur (la mesure brute sur la pointe est bruitée).
    """
    import time
    from .api import RobotAPI
    from .robot import Robot

    out = Path(cfg.runs_dir) / f"{time.strftime('%Y%m%d-%H%M%S')}-calibration"
    out.mkdir(parents=True, exist_ok=True)
    api = RobotAPI(cfg.api_url, log_path=out / "api.jsonl")
    rb = Robot(api, log=log)
    # scène présente, sans /sandbox/reset : la pointe est repérée par différence de profondeur avec la pose
    # repliée, donc les objets immobiles ne gênent pas (une table peu encombrée évite qu'un cube soit heurté)
    rb.ensure_ready()
    rb.gripper(cfg.gripper_closed)
    rb.joints(**cfg.park_joints)
    ref = cv2.imdecode(np.frombuffer(api.top_depth(), np.uint8), cv2.IMREAD_UNCHANGED)
    table_mm = float(np.median(ref[ref > 0]))
    # toute la zone de la table où les scénarios posent des objets (au-delà, le modèle extrapole mal)
    points = points or [(x, y, z) for z in (0.05, 0.12) for x in (0.12, 0.20, 0.28, 0.36, 0.42)
                        for y in (-0.25, -0.12, 0.0, 0.12, 0.25)]
    obs, tips = [], []
    for i, p in enumerate(points, 1):
        try:
            rb.move_to(*p)
            tip = rb.kin.frame(rb.joints_known)[0]  # vraie pointe atteinte (FK), pas la consigne
            depth = cv2.imdecode(np.frombuffer(api.top_depth(), np.uint8), cv2.IMREAD_UNCHANGED)
            found = find_tip(ref, depth)
            if found:
                d = table_mm - (tip[2] - cfg.z_table) * 1000
                obs.append((found[0], found[1], d))
                tips.append([float(v) for v in tip])
            log(f"CALIB {i}/{len(points)} pointe {tuple(round(t, 3) for t in tip)} pixel {found and tuple(round(f) for f in found[:2])}")
        except Exception as e:  # un point inaccessible ne bloque pas la calibration
            log(f"CALIB {i}/{len(points)} échec : {e}")
    rb.joints(**cfg.park_joints)
    (out / "points.json").write_text(json.dumps({"obs": obs, "tips": tips}))  # pour réajuster hors ligne
    center = (ref.shape[1] / 2, ref.shape[0] / 2)
    cal = fit(obs, tips, center)
    # un repérage de pointe raté (pointe cachée) se voit en résidu : on l'écarte et on réajuste
    res = [np.linalg.norm(np.array(cal.to_robot(*o)) - np.array(t)) for o, t in zip(obs, tips)]
    keep = [k for k, r in enumerate(res) if r < max(0.015, 2.5 * float(np.median(res)))]
    if len(keep) >= 6 and len(keep) < len(obs):
        cal = fit([obs[k] for k in keep], [tips[k] for k in keep], center)
    log(f"calibration : {len(keep)}/{len(obs)} points retenus, erreur RMS {cal.rms_m * 1000:.1f} mm")
    cal.save(cfg.calibration_file)
    return cal
