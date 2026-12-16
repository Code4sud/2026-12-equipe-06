"""Perception par vision classique (OpenCV) : la vue de dessus devient un monde.

Déterministe et local : repérage des cubes par couleur HSV (taille par aire),
des plateaux par couleur (intérieurs pâles), hauteur par carte de profondeur.
Sert de secours quand le VLM n'est pas branché, et de crible pour valider
ce qu'un VLM décrirait.
"""
from __future__ import annotations

import cv2
import numpy as np

from agent.world import Color, Cube, Size, Tray, Vector3, WorldState, GripperState

# seuils HSV : h [0,179], s/v [0,255], sur la vue de dessus saturée.
# Cubes : SATURATION PLEINE (s >= 150). Les intérieurs de plateau sont pâles
# (s ~ 50-140), les rebords et parois sont gris (s ~ 0) : aucune confusion.
HSV_RANGES = {
    Color.BLUE: ([95, 150, 90], [135, 255, 255]),
    Color.RED: ([0, 150, 90], [12, 255, 255]),
    Color.GREEN: ([45, 150, 90], [80, 255, 255]),
    Color.YELLOW: ([22, 150, 90], [40, 255, 255]),
}
# les intérieurs de plateau sont pâles (s plus bas, v plus haut)
TRAY_HSV = {
    Color.BLUE: ([95, 40, 150], [135, 150, 255]),
    Color.RED: ([0, 40, 150], [12, 150, 255]),
    Color.GREEN: ([45, 40, 150], [80, 150, 255]),
    Color.YELLOW: ([22, 40, 150], [40, 150, 255]),
}

DEPTH_WARM = 2.0        # mm -> m pour la carte de profondeur (valeurs en mm)
AREA_LARGE = 1700       # px^2 à 640 px pour un cube grand (0.040 m)
AREA_SMALL = 850        # px^2 pour un cube petit (0.028 m)
TRAY_AREA_MIN = 6000    # px^2 pour l'intérieur d'un plateau (96 x 96 px ~ 9200)
TABLE = 0.60
SIZE = 640


def px_to_world(px: float, py: float) -> tuple[float, float]:
    """Pixels image -> monde (m), origine en bas au centre."""
    y = (px - SIZE / 2) / SIZE * TABLE
    x = (SIZE - py) / SIZE * TABLE
    return x, y


def _mask(img_bgr: np.ndarray, lo: list, hi: list) -> np.ndarray:
    hsv = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2HSV)
    return cv2.inRange(hsv, np.array(lo, np.uint8), np.array(hi, np.uint8))


def _depth_at(depth_m: np.ndarray | None, px: int, py: int) -> float:
    if depth_m is None:
        return 0.0
    v = depth_m[max(0, py - 3):py + 4, max(0, px - 3):px + 4]
    v = v[v > 0]
    return float(np.median(v)) if v.size else 0.0


def decode_depth(raw: bytes) -> np.ndarray:
    """PNG 16 bits (z en mm) -> carte en m."""
    arr = np.frombuffer(raw, np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_UNCHANGED)
    if img is None:
        return np.zeros((SIZE, SIZE), np.float32)
    return img.astype(np.float32) / 1000.0


def detect(img_bgr: np.ndarray, depth_m: np.ndarray | None = None) -> WorldState:
    world = WorldState()

    # --- cubes : masque par couleur, contours pleins (zone dense)
    for color, (lo, hi) in HSV_RANGES.items():
        mask = _mask(img_bgr, lo, hi)
        # kernel 5x5 : deux cubes voisins à ~4 px restent séparés
        mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
        contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for cnt in contours:
            area = cv2.contourArea(cnt)
            if area < AREA_SMALL * 0.5:
                continue
            x, y, w, h = cv2.boundingRect(cnt)
            cx, cy = x + w / 2, y + h / 2
            wx, wy = px_to_world(cx, cy)
            size = Size.LARGE if area >= AREA_LARGE * 0.7 else Size.SMALL
            z = _depth_at(depth_m, int(cx), int(cy))
            # un cube tenu est porté au-dessus du plan : sa face haute est au TCP
            held = z > 0.05
            world.cubes[f"{color.value}-{wx:.2f}-{wy:.2f}"] = Cube(
                id=f"{color.value}-{wx:.2f}-{wy:.2f}",
                color=color, size=size,
                pose=Vector3(round(wx, 3), round(wy, 3), round(max(z - (0.04 if held else 0.0), 0.0), 3)),
                held=held)

    # --- plateaux : intérieurs pâles par couleur
    for color, (lo, hi) in TRAY_HSV.items():
        mask = _mask(img_bgr, lo, hi)
        mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((9, 9), np.uint8))
        contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        for cnt in contours:
            area = cv2.contourArea(cnt)
            if area < TRAY_AREA_MIN * 0.5:
                continue
            x, y, w, h = cv2.boundingRect(cnt)
            cx, cy = x + w / 2, y + h / 2
            wx, wy = px_to_world(cx, cy)
            tid = f"plateau-{color.value}-{wx:.2f}-{wy:.2f}"
            if tid not in world.trays:
                world.trays[tid] = Tray(id=tid, color=color,
                                        pose=Vector3(round(wx, 3), round(wy, 3), 0.0),
                                        width=0.09, height=0.09)

    # --- plateaux à contenu : les cubes dont le centre est dans un plateau comptent dedans
    for cube in world.cubes.values():
        if cube.held:
            continue
        for tray in world.trays.values():
            if tray.contains(cube.pose):
                tray.contents.append(cube.id)
                break

    return world


def gripper_holding(img_gripper_bgr: np.ndarray) -> str | None:
    """Vue pince : couleur dominante au centre = cube tenu."""
    h, w = img_gripper_bgr.shape[:2]
    roi = img_gripper_bgr[h // 3:h * 2 // 3, w // 3:w * 2 // 3]
    hsv = cv2.cvtColor(roi, cv2.COLOR_BGR2HSV)
    for color, (lo, hi) in HSV_RANGES.items():
        mask = cv2.inRange(hsv, np.array(lo, np.uint8), np.array(hi, np.uint8))
        if mask.mean() > 40:
            return color.value
    return None


def walls_from_depth(depth_m: np.ndarray, threshold: float = 0.02) -> list[tuple[float, float, float, float, float]]:
    """Repère les parois hautes sur la carte de profondeur (boîtes droites).

    Rend des (x0, y0, x1, y1, h) en m ; sert à l'agent pour éviter les obstacles.
    """
    zones = depth_m > threshold
    zones = cv2.morphologyEx(zones.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8))
    contours, _ = cv2.findContours(zones, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    out = []
    for cnt in contours:
        area = cv2.contourArea(cnt)
        if area < 4000:
            continue
        x, y, w, h = cv2.boundingRect(cnt)
        x0, y0 = px_to_world(x, y + h)
        x1, y1 = px_to_world(x + w, y)
        vals = depth_m[y:y + h, x:x + w]
        out.append((round(x0, 3), round(y0, 3), round(x1, 3), round(y1, 3), round(float(vals.max()), 3)))
    return out
