"""Rendu des trois vues caméra du simulateur local.

Repère image (vue de dessus) : 640 x 640 px, table de 0.6 m x 0.6 m,
origine en bas au centre. +x image = +x monde (vers le haut de l'image),
+y image = +y monde (vers la droite de l'image). La carte de profondeur
porte la hauteur (z) en mm, comme un capteur de profondeur vu du dessus.
"""
from __future__ import annotations

import io

import cv2
import numpy as np
from PIL import Image

SIZE = 640          # px
TABLE = 0.60        # m couverts par la vue de dessus

# couleurs (RGB) : saturées, distinctes pour la vision HSV
COLORS = {
    "bleu": (30, 70, 220),
    "rouge": (200, 35, 35),
    "vert": (35, 170, 70),
    "jaune": (240, 200, 30),
}
GREY = (70, 70, 70)
RIM = (120, 120, 120)
WALL = (150, 150, 155)


def world_to_px(x: float, y: float) -> tuple[int, int]:
    """Monde (m) -> pixels de la vue de dessus, origine en bas au centre."""
    px = int(SIZE / 2 + (y / TABLE) * SIZE)
    py = int(SIZE - (x / TABLE) * SIZE)
    return px, py


def _draw_rect(img: np.ndarray, x0: float, y0: float, x1: float, y1: float, z: float, color: tuple) -> None:
    px0, py0 = world_to_px(x0, y1)   # coin haut-gauche de l'image
    px1, py1 = world_to_px(x1, y0)
    px0, px1 = max(0, min(px0, px1)), min(SIZE - 1, max(px0, px1))
    py0, py1 = max(0, min(py0, py1)), min(SIZE - 1, max(py0, py1))
    depth = int(np.clip(z / 0.1, 0, 1) * 40)
    img[py0:py1 + 1, px0:px1 + 1] = np.clip(np.array(color) + depth, 0, 255)


def top_rgb(sim) -> bytes:
    """Vue de dessus couleur, comme une caméra au plafond."""
    img = np.full((SIZE, SIZE, 3), 235, dtype=np.uint8)
    # les parois et les rebords (à plat, avant les objets)
    for w in sim.walls:
        _draw_rect(img, w.x0, w.y0, w.x1, w.y1, w.h, WALL if w.kind == "wall" else RIM)
    # les plateaux : rebord gris (neutre pour la vision), intérieur pâle coloré
    for t in sim.trays:
        base = COLORS.get(t.color, GREY)
        for w in sim.walls:
            if w.kind == "rim" and w.x0 >= t.x - 0.06 and w.x1 <= t.x + 0.06 \
                    and w.y0 >= t.y - 0.06 and w.y1 <= t.y + 0.06:
                _draw_rect(img, w.x0, w.y0, w.x1, w.y1, w.h, RIM)
        _draw_rect(img, t.x - t.inner, t.y - t.inner, t.x + t.inner, t.y + t.inner, 0.002,
                   tuple(int(v * 0.35 + 255 * 0.65) for v in base))
    # les cubes, par hauteur croissante : un cube empilé peint par-dessus
    for c in sorted(sim.cubes, key=lambda c: c.z):
        _draw_rect(img, c.x - c.side / 2, c.y - c.side / 2, c.x + c.side / 2, c.y + c.side / 2,
                   c.z + c.side, COLORS.get(c.color, GREY))
    return _jpeg(img)


def top_depth(sim) -> bytes:
    """Carte de profondeur vue de dessus : hauteur (z) en mm, uint16.

    Table = 0 mm. Le fond de plateau = 2 mm. Rebords et parois = leur hauteur.
    Cubes = leur hauteur (28 ou 40 mm).
    """
    depth = np.zeros((SIZE, SIZE), dtype=np.uint16)
    for w in sim.walls:
        _fill_depth(depth, w.x0, w.y0, w.x1, w.y1, w.h)
    for t in sim.trays:
        _fill_depth(depth, t.x - t.inner, t.y - t.inner, t.x + t.inner, t.y + t.inner, 0.002)
    for c in sorted(sim.cubes, key=lambda c: c.z):
        _fill_depth(depth, c.x - c.side / 2, c.y - c.side / 2, c.x + c.side / 2, c.y + c.side / 2,
                    c.z + c.side)
    return _png16(depth)


def _fill_depth(depth: np.ndarray, x0: float, y0: float, x1: float, y1: float, z: float) -> None:
    px0, py0 = world_to_px(x0, y1)
    px1, py1 = world_to_px(x1, y0)
    px0, px1 = max(0, min(px0, px1)), min(SIZE - 1, max(px0, px1))
    py0, py1 = max(0, min(py0, py1)), min(SIZE - 1, max(py0, py1))
    depth[py0:py1 + 1, px0:px1 + 1] = int(z * 1000)   # m -> mm


def gripper_rgb(sim) -> bytes:
    """Vue depuis la pince : le cube tenu, ou ce qui est sous le TCP."""
    img = np.full((160, 160, 3), 30, dtype=np.uint8)
    arm = sim.arm
    if arm.holding is not None:
        c = arm.holding
        color = COLORS.get(c.color, GREY)
        img[40:120, 40:120] = color
    elif arm.busy:
        # ce qui se trouve sous le TCP pendant le mouvement : teinte du cube le plus proche
        near, d = None, 10.0
        for c in sim.cubes:
            dd = ((c.x - arm.x) ** 2 + (c.y - arm.y) ** 2) ** 0.5
            if dd < d:
                near, d = c, dd
        if near is not None and d < 0.08:
            img[70:90, 70:90] = COLORS.get(near.color, GREY)
    return _jpeg(img)


def _jpeg(img: np.ndarray) -> bytes:
    buf = io.BytesIO()
    Image.fromarray(img).save(buf, format="JPEG", quality=90)
    return buf.getvalue()


def _png16(depth: np.ndarray) -> bytes:
    ok, buf = cv2.imencode(".png", depth.astype(np.uint16))
    return buf.tobytes() if ok else b""
