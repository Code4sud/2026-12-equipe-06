"""Interface VLM : un modèle vision-langage décrit la scène en structuré.

Deux backends interchangeables :
- "opencv" (défaut) : vision classique locale, déjà opérationnelle.
- "oreus" : à brancher dès l'accès à la plateforme (SDK Oreus, mercredi).
  Le prompt demande un JSON ; la réponse est fusionnée avec la vision OpenCV.

La fusion : le VLM est fiable pour les couleurs et les relations, OpenCV pour
les positions exactes. Le monde final prend les objets d'OpenCV et corrige
couleur/taille/relations par le VLM ; en cas de désaccord, l'objet est dupliqué
avec un tag de confiance.
"""
from __future__ import annotations

import json

from agent.world import Color, Cube, Size, Tray, Vector3, WorldState

PROMPT_SCENE = """Tu observes une scène robotique vue de dessus (caméra au plafond).
Liste TOUTES les pièces visibles en JSON strict :
{"cubes":[{"couleur":"bleu|rouge|vert|jaune","taille":"grand|petit",
           "x":<m>, "y":<m>, "desc":"..."}],
 "plateaux":[{"couleur":"bleu|rouge|vert|jaune","x":<m>, "y":<m>}],
 "parois":[{"x0":<m>,"y0":<m>,"x1":<m>,"y1":<m>,"h":<m>}]}
Repère : +x = devant (loin), +y = droite. Table 0.60 m. Pas de commentaire."""


def parse_vlm_json(raw: str) -> dict:
    """Extrait le JSON d'une réponse VLM (tolérant aux fences markdown)."""
    text = raw.strip()
    if text.startswith("```"):
        text = text.strip("```").lstrip("json").strip()
    start, end = text.find("{"), text.rfind("}")
    if start == -1 or end == -1:
        return {}
    try:
        return json.loads(text[start:end + 1])
    except json.JSONDecodeError:
        return {}


def merge(vision: WorldState, vlm: dict) -> WorldState:
    """Fusionne le monde OpenCV avec la description du VLM.

    Règle simple et sûre : les POSITIONS viennent d'OpenCV (mesurées),
    les attributs du VLM corrigent couleur/taille quand ils sont cohérents,
    sinon l'objet VLM est ajouté avec un suffixe de confiance faible.
    """
    merged = WorldState()
    merged.trays = dict(vision.trays)
    merged.cubes = dict(vision.cubes)
    vlm_cubes = vlm.get("cubes", [])
    for c in vlm_cubes:
        try:
            pos = Vector3(float(c["x"]), float(c["y"]), 0.0)
        except (KeyError, TypeError, ValueError):
            continue
        best, best_d = None, 0.06
        for oc in merged.cubes.values():
            d = oc.pose.distance_to(pos)
            if d < best_d:
                best, best_d = oc, d
        if best is not None:
            if c.get("couleur") in Color.__members__.values() or c.get("couleur") in [m.value for m in Color]:
                try:
                    best.color = Color(c["couleur"])
                except ValueError:
                    pass
            if c.get("taille") in [s.value for s in Size]:
                best.size = Size(c["taille"])
        else:
            cid = f"vlm-{c.get('couleur', '?')}-{pos.x:.2f}-{pos.y:.2f}"
            color = Color(c["couleur"]) if c.get("couleur") in [m.value for m in Color] else Color.BLUE
            size = Size(c["taille"]) if c.get("taille") in [s.value for s in Size] else Size.SMALL
            merged.cubes[cid] = Cube(id=cid, color=color, size=size, pose=pos)
    return merged


class VLMBackend:
    """Interface commune : perceive(img_bgr, depth, raw_vlm) -> monde."""

    def __init__(self, backend: str = "opencv"):
        self.backend = backend
        self._client = None   # SDK Oreus, branché mercredi

    def call(self, image_bytes: bytes) -> dict:
        """Appelle le VLM sur une image et rend un JSON structuré."""
        if self.backend == "oreus" and self._client is not None:
            raw = self._client.vision(prompt=PROMPT_SCENE, image=image_bytes)
            return parse_vlm_json(raw)
        return {}   # pas de VLM : fusion sans effet
