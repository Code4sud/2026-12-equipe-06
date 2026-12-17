"""Primitives de mouvement au-dessus de l'API : attendre l'arrêt, gérer les réponses non fiables.

Deux défauts constatés de la sandbox sont absorbés ici :
- /move/gripper répond 500 alors que la pince bouge ;
- /state/robot peut rester en 500 (même après /sandbox/reset) alors que mouvements et images marchent.
  On passe alors en mode dégradé : attente fixe et dernières articulations connues (réponses de mouvement).
"""
from __future__ import annotations

import time

import numpy as np

from .api import APIError, JOINTS, RobotAPI
from .kinematics import Kinematics, seed_for, solve


class MotionError(RuntimeError):
    pass


class Robot:
    MOVE_PATIENCE = 60.0  # s : durée max des renvois d'un mouvement refusé par un 500 transitoire

    def __init__(self, api: RobotAPI, settle_timeout: float = 30.0, log=print):
        self.api = api
        self.settle_timeout = settle_timeout
        self.log = log
        self.joints_known: dict | None = None
        self._last_plan: dict | None = None
        self.state_ok = True
        self.kin = Kinematics(api)

    def _sleep(self, seconds: float) -> None:
        """Attente interrompue dès que l'opérateur arrête la mission (jeton d'annulation de l'API)."""
        pause = getattr(self.api, "sleep", None)
        (pause or time.sleep)(seconds)

    def state(self) -> dict | None:
        try:
            st = self.api.state()
        except APIError as e:
            if self.state_ok:
                self.log(f"état du robot indisponible ({e}) : mode dégradé")
            self.state_ok = False
            return None
        self.state_ok = True
        self.joints_known = {k: st["joints"]["data"][k] for k in JOINTS}
        return st

    def ensure_ready(self) -> None:
        st = self.state()
        if st is None:
            return
        if not st["status"]["connected"]:
            raise MotionError("robot non connecté")
        if st["move"]["data"]["executing"] or st["move"]["data"]["planning"]:
            self.log("robot occupé : arrêt du mouvement en cours")
            self.api.stop()
        self.wait_settled()

    def wait_settled(self, tol_deg: float = 0.3) -> dict | None:
        """Attend que plus rien ne bouge : la réponse HTTP d'un mouvement arrive avant l'arrêt complet."""
        t0, prev, stable = time.time(), None, 0
        while time.time() - t0 < self.settle_timeout:
            st = self.state()
            if st is None:
                self._sleep(2.0)  # shortcut: sans état, attente fixe ; à retirer quand /state/robot est fiable
                return None
            j = st["joints"]["data"]
            # on juge sur l'immobilité seule : une pince bloquée sur un cube garde executing=True indéfiniment
            if prev and not st["move"]["data"]["planning"]:
                delta = max(abs(j[k] - prev[k]) for k in (*JOINTS, "gripper"))
                stable = stable + 1 if delta < tol_deg else 0
                if stable >= 3:
                    return st
            prev = j
            self._sleep(0.3)
        self.log("timeout d'attente : arrêt du robot")
        self.api.stop()
        raise MotionError("le robot ne s'est pas stabilisé")

    def _check(self, r: dict, what: str, target: dict | None = None) -> None:
        final = r.get("final_joints_deg") or {}
        # constaté : CONTROL_FAILED alors que le bras est arrivé (écart < 1°) : on juge sur la position atteinte
        arrived = bool(target) and r.get("error") == "CONTROL_FAILED" and all(
            k in final and abs(final[k] - v) < 2.0 for k, v in target.items())
        if arrived:
            self.log(f"{what} : CONTROL_FAILED mais position atteinte à moins de 2°, on continue")
        if not r.get("success") and not arrived:
            raise MotionError(f"{what} refusé : {r.get('status')} {r.get('error')}")
        if r.get("final_joints_deg"):
            self.joints_known = {k: r["final_joints_deg"][k] for k in JOINTS}

    def move_to(self, x: float, y: float, z: float) -> dict | None:
        self._check(self.api.move_pose(round(x, 4), round(y, 4), round(z, 4)), f"pose ({x:.3f},{y:.3f},{z:.3f})")
        return self.wait_settled()

    def plan(self, x: float, y: float, z: float, yaw: float | None = None, tol: float = 0.004) -> tuple[dict, np.ndarray]:
        """Articulations qui mettent la pointe en (x, y, z), pince verticale si possible. Ne bouge pas.

        Rend aussi la matrice d'orientation de la pointe (axe x local = sens d'ouverture des mâchoires)."""
        # la dernière solution d'abord : les cibles successives (au-dessus, saisie, dépôt) sont proches
        seeds = [s for s in (self._last_plan, seed_for(x, y), self.joints_known,
                             {**seed_for(x, y), "shoulder_lift": -30.0, "elbow_flex": 60.0},
                             # bras replié : seul départ qui converge pour les points proches de la base
                             {**seed_for(x, y), "shoulder_lift": -60.0, "elbow_flex": 70.0, "wrist_flex": 60.0}) if s]
        q, err = solve(self.kin, (x, y, z), seeds, yaw)
        if err <= tol:
            self._last_plan = q
        if err > tol:
            raise MotionError(f"point ({x:.3f}, {y:.3f}, {z:.3f}) hors d'atteinte (écart {err * 1000:.0f} mm)")
        return q, self.kin.frame(q)[1]

    def go(self, q: dict, label: str = "") -> None:
        self.joints(**q)
        p, _ = self.kin.frame(self.joints_known)  # contrôle : où est vraiment la pointe ?
        self.log(f"{label} pointe en ({p[0]:.3f}, {p[1]:.3f}, {p[2]:.3f})")

    def joints(self, **target: float) -> dict | None:
        if set(JOINTS) - set(target) and self.joints_known is None:
            self.state()
            if self.joints_known is None:
                raise MotionError("articulations courantes inconnues : impossible d'envoyer un mouvement articulaire partiel sûr")
        # la spec remet à leur valeur par défaut les articulations omises : on envoie toujours les 5
        body = {**(self.joints_known or {}), **target}
        # constaté : 500 transitoire sur une cible valide, acceptée jusqu'à ~30 s plus tard (cible absolue : renvoi sans danger)
        deadline = time.time() + self.MOVE_PATIENCE
        while True:
            try:
                r = self.api.move_joints(**body)
                break
            except APIError as e:
                if "-> 500" not in str(e) or time.time() > deadline:
                    raise
                self.log(f"mouvement refusé ({e}) : attente que le robot soit libre, puis nouvel essai")
                self.wait_idle()
        self._check(r, f"articulations {target}", body)
        return self.wait_settled()

    def wait_idle(self, timeout: float = 30.0) -> None:
        """Attend que ni le bras ni la pince ne soient en cours d'exécution (sans état lisible : attente fixe)."""
        t0 = time.time()
        while time.time() - t0 < timeout:
            st = self.state()
            if st is None:
                self._sleep(10.0)
                return
            m = st["move"]["data"]
            if not (m["executing"] or m["planning"] or m.get("gripper_executing")):
                return
            self._sleep(0.5)

    def gripper(self, angle: float) -> float | None:
        """Rend l'angle réel atteint si l'état est lisible (une pince bloquée sur un cube s'arrête avant la cible)."""
        try:
            self.api.gripper(angle)
        except APIError as e:
            # bug constaté : /move/gripper répond 500 alors que la pince bouge ; on juge sur l'état réel
            if "-> 500" not in str(e):
                raise
        st = self.wait_settled()
        return st["joints"]["data"]["gripper"] if st else None
