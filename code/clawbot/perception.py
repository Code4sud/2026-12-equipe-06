"""Détection sur la caméra du dessus : cubes et plateaux, en pixels + profondeur, puis en repère robot.

Couleurs franches pour les cubes (saturation forte), pâles pour les plateaux.
La taille d'un cube vient de sa hauteur mesurée sur la carte de profondeur (25 ou 35 mm).
"""
from __future__ import annotations

import cv2
import numpy as np

from .calibration import Calibration

# teintes OpenCV (0-179)
HUES = {"rouge": [(0, 10), (170, 180)], "jaune": [(20, 40)], "vert": [(45, 85)], "bleu": [(95, 135)]}
ROUND_MIN = 0.85  # part du cercle circonscrit remplie au-delà de laquelle l'objet est une boule


def decode(png: bytes, depth: bool = False) -> np.ndarray:
    img = cv2.imdecode(np.frombuffer(png, np.uint8), cv2.IMREAD_UNCHANGED if depth else cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("image illisible")
    return img


def _hue_mask(hsv: np.ndarray, color: str, s_lo: int, s_hi: int, v_lo: int) -> np.ndarray:
    m = np.zeros(hsv.shape[:2], np.uint8)
    for lo, hi in HUES[color]:
        m |= cv2.inRange(hsv, (lo, s_lo, v_lo), (hi - 1 if hi == 180 else hi, s_hi, 255))
    return m


def _surface_depth(depth: np.ndarray, mask: np.ndarray, ring: int = 6) -> float:
    """Profondeur de la surface autour d'un objet (table ou plateau)."""
    around = cv2.dilate(mask, np.ones((2 * ring + 1, 2 * ring + 1), np.uint8)) & ~cv2.dilate(mask, np.ones((5, 5), np.uint8))
    vals = depth[(around > 0) & (depth > 0)]
    return float(np.percentile(vals, 75)) if vals.size else float("nan")


def detect(rgb: np.ndarray, depth: np.ndarray, calib: Calibration | None, cube_small_mm: float = 25,
           cube_large_mm: float = 35) -> dict:
    hsv = cv2.cvtColor(rgb, cv2.COLOR_BGR2HSV)
    depth = depth.astype(np.float32)
    cubes, trays = [], []

    for color in HUES:
        # --- cubes : couleur saturée
        mask = _hue_mask(hsv, color, 150, 255, 60)
        n, lab, stats, _ = cv2.connectedComponentsWithStats(mask)
        for i in range(1, n):
            if stats[i, cv2.CC_STAT_AREA] < 60:
                continue
            obj = (lab == i).astype(np.uint8) * 255
            d = depth[(obj > 0) & (depth > 0)]
            if not d.size:
                continue
            top = (obj > 0) & (depth > 0) & (depth <= d.min() + 3)   # face du dessus
            vs, us = np.nonzero(top)
            u, v, dz = float(us.mean()), float(vs.mean()), float(np.median(depth[top]))
            height = _surface_depth(depth, obj) - dz
            # shortcut: deux cubes collés de même couleur forment une seule composante ; à séparer si un scénario le demande
            size = "grand" if height > (cube_small_mm + cube_large_mm) / 2 else "petit"
            (_, _), (w, h), ang = cv2.minAreaRect(np.column_stack([us, vs]).astype(np.float32))
            # forme : une boule remplit son cercle circonscrit (≈ 1,0 mesuré sur la sandbox), un cube vu de dessus ≈ 0,67
            _, r = cv2.minEnclosingCircle(cv2.findNonZero(obj))
            shape = "boule" if stats[i, cv2.CC_STAT_AREA] / (np.pi * r * r) > ROUND_MIN else "cube"
            cube = {"kind": "cube", "shape": shape, "color": color, "size": size, "height_mm": round(height, 1),
                    "px": [round(u, 1), round(v, 1)], "depth_mm": round(dz, 1),
                    "side_px": round((w + h) / 2, 1), "yaw_img_deg": round(ang % 90, 1)}
            if calib:
                cube["xyz"] = [round(c, 4) for c in calib.to_robot(u, v, dz)]
            cubes.append(cube)

        # --- plateaux : même teinte, pâle ; les cubes posés dessus sont rebouchés par fermeture
        mask = _hue_mask(hsv, color, 30, 149, 150)
        mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((25, 25), np.uint8))
        contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for cnt in contours:
            if cv2.contourArea(cnt) < 2000:
                continue
            (u, v), (w, h), ang = cv2.minAreaRect(cnt)
            obj = np.zeros(mask.shape, np.uint8)
            cv2.drawContours(obj, [cnt], -1, 255, -1)
            dz = float(np.percentile(depth[(obj > 0) & (depth > 0)], 90))  # surface du plateau, hors cubes posés
            tray = {"kind": "plateau", "color": color, "px": [round(u, 1), round(v, 1)], "depth_mm": round(dz, 1),
                    "size_px": [round(w, 1), round(h, 1)], "angle_deg": round(ang, 1),
                    "corners_px": cv2.boxPoints(((u, v), (w, h), ang)).round(1).tolist()}
            if calib:
                tray["xyz"] = [round(c, 4) for c in calib.to_robot(u, v, dz)]
                tray["corners_xy"] = [[round(c, 4) for c in calib.to_robot(cu, cv, dz)[:2]] for cu, cv in tray["corners_px"]]
            trays.append(tray)

    # repère « gauche/droite » = celui de l'image du dessus (consigne de l'organisation)
    for objs in (cubes, trays):
        objs.sort(key=lambda o: o["px"][0])
        for i, o in enumerate(objs):
            o["id"] = f"{o.get('shape', o['kind'])}-{o['color']}-{i}"
    return {"cubes": cubes, "trays": trays}


def point_in_tray(xy: list[float], tray: dict, margin: float = 0.0) -> bool:
    """Le point est-il dans le quadrilatère du plateau (en repère robot), avec une marge (m, négative = plus strict) ?"""
    poly = np.array(tray["corners_xy"], np.float32)
    return cv2.pointPolygonTest(poly, (float(xy[0]), float(xy[1])), True) >= -margin


def annotate(rgb: np.ndarray, scene: dict) -> np.ndarray:
    out = rgb.copy()
    for t in scene["trays"]:
        cv2.polylines(out, [np.array(t["corners_px"], np.int32)], True, (0, 140, 255), 2)
        cv2.putText(out, t["id"], (int(t["px"][0]) - 40, int(t["px"][1])), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (0, 0, 0), 1)
    for c in scene["cubes"]:
        u, v = map(int, c["px"])
        cv2.circle(out, (u, v), 4, (0, 255, 0), -1)
        cv2.putText(out, f"{c['shape']} {c['color']} {c['size']}", (u + 8, v - 8), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (0, 0, 0), 1)
    return out


def held_fraction(gripper_bgr: np.ndarray, color: str) -> float:
    """Part de la couleur du cube entre les mâchoires, sur la caméra de pince.

    Mesuré sur la sandbox : cube tenu > 0,30 ; même cube posé sur la table vu 5 cm au-dessus ≈ 0,12 ; vide = 0."""
    h, w = gripper_bgr.shape[:2]
    roi = cv2.cvtColor(gripper_bgr[int(h * .45):int(h * .95), int(w * .3):int(w * .7)], cv2.COLOR_BGR2HSV)
    return float((_hue_mask(roi, color, 150, 255, 60) > 0).mean())
