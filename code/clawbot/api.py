"""Client de l'API IQ.Robotics.Sandbox : uniquement les endpoints et champs de la spec OpenAPI.

Chaque appel est journalisé (requête, réponse, durée) dans un fichier JSONL.
"""
from __future__ import annotations

import json
import time
from pathlib import Path

import requests

from .cancel import CancelToken

JOINTS = ("shoulder_pan", "shoulder_lift", "elbow_flex", "wrist_flex", "wrist_roll")


class APIError(RuntimeError):
    pass


class RobotAPI:
    def __init__(self, base_url: str, log_path: Path | None = None, timeout: float = 30.0, retries: int = 2,
                 net_patience: float = 180.0, cancel: CancelToken | None = None):
        self.base = base_url.rstrip("/")
        # arrêt demandé par l'opérateur : vérifié avant et après chaque requête et pendant chaque attente
        self.cancel = cancel or CancelToken()
        self.motion_sent = False  # un mouvement du bras ou de la pince a été commandé : l'arrêt doit envoyer /move/stop
        self.net_patience = net_patience  # coupures réseau de la sandbox : jusqu'à ~100 s observées
        self.timeout = timeout
        self.retries = retries
        self.log_path = log_path
        self.http = requests.Session()

    def sleep(self, seconds: float) -> None:
        """Attente interrompue (Cancelled) dès que l'opérateur demande l'arrêt."""
        self.cancel.sleep(seconds)

    # --- bas niveau : journal + retries sur erreurs réseau et 5xx
    def _log(self, entry: dict) -> None:
        if self.log_path:
            with open(self.log_path, "a", encoding="utf-8") as f:
                f.write(json.dumps(entry, ensure_ascii=False) + "\n")

    def _call(self, method: str, path: str, body=None, timeout: float | None = None, binary: bool = False,
              retries: int | None = None, patience: float | None = None):
        last = None
        patience = self.net_patience if patience is None else patience
        n_tries = (self.retries if retries is None else retries) + 1
        net_since = None  # début de la coupure réseau en cours
        attempt = -1
        while attempt + 1 < n_tries:
            attempt += 1
            self.cancel.check()  # aucune requête ne part après l'arrêt
            t0 = time.perf_counter()
            entry = {"t": time.time(), "method": method, "path": path, "body": body, "attempt": attempt}
            try:
                # a redirect is never followed: it could lead the server to an internal address (sandbox_policy.py)
                r = self.http.request(method, self.base + path, json=body, timeout=timeout or self.timeout,
                                      allow_redirects=False)
                entry.update(status=r.status_code, ms=round((time.perf_counter() - t0) * 1000))
                if binary and r.ok:
                    entry["response"] = f"<{r.headers.get('content-type')} {len(r.content)} octets>"
                else:
                    entry["response"] = r.text[:2000]
                self._log(entry)
                self.cancel.check()  # réponse arrivée après l'arrêt : jamais exploitée
                if r.status_code >= 500:
                    last = APIError(f"{method} {path} -> {r.status_code}: {r.text[:200]}")
                    self.sleep(1 + attempt)
                    continue
                if 300 <= r.status_code < 400:
                    raise APIError(f"{method} {path} -> {r.status_code}: redirection refusée")
                if not r.ok:  # 4xx (dont 422 validation) : pas de retry, c'est notre requête qui est fausse
                    raise APIError(f"{method} {path} -> {r.status_code}: {r.text[:300]}")
                return r.content if binary else r.json()
            except requests.RequestException as e:
                entry.update(error=repr(e), ms=round((time.perf_counter() - t0) * 1000))
                self._log(entry)
                self.cancel.check()
                last = APIError(f"{method} {path} : {e!r}")
                # commandes absolues (articulations, angle de pince) : les renvoyer est sans danger
                net_since = net_since or time.monotonic()
                if time.monotonic() - net_since < patience:
                    attempt -= 1  # une coupure réseau ne consomme pas d'essai tant qu'on reste dans la patience
                    self.sleep(10)
                    continue
                self.sleep(1 + attempt)
        raise last

    # --- endpoints de la spec
    def state(self) -> dict:
        return self._call("GET", "/state/robot", timeout=10, retries=0, patience=0)["so101f"]

    def move_pose(self, x: float, y: float, z: float) -> dict:
        self.motion_sent = True
        return self._call("POST", "/move/pose/manipulator", {"x": x, "y": y, "z": z})

    def move_joints(self, **joints: float) -> dict:
        # la spec met des valeurs par défaut aux articulations omises : on exige les 5
        self.motion_sent = True
        return self._call("POST", "/move/joints/manipulator", {j: float(joints[j]) for j in JOINTS})

    def gripper(self, angle_deg: float) -> dict:
        # pas de retry : la sandbox répond 500 même quand la commande est exécutée (voir Robot.gripper)
        self.motion_sent = True
        return self._call("POST", "/move/gripper", {"gripper": angle_deg}, retries=0)

    def forward(self, **joints: float) -> dict:
        body = {j: float(joints[j]) for j in JOINTS}
        body["gripper"] = min(max(float(joints.get("gripper", 0.0)), 0.0), 94.9)  # l'état sort parfois un peu des bornes
        return self._call("POST", "/kinematics/forward", body, timeout=10)

    def stop(self) -> dict:
        return self._call("POST", "/move/stop", timeout=10)

    def emergency_stop(self, timeout: float = 5.0) -> dict:
        """Arrêt du bras demandé par l'opérateur : POST /move/stop, le mécanisme d'arrêt de la sandbox, envoyé depuis le
        fil qui annule (le fil de la mission est peut-être bloqué dans sa requête de mouvement). Connexion à part, sans
        retry ni jeton d'annulation. Aucun autre geste : ni retour en arrière, ni ouverture de pince, ni repli.

        Une réponse 2xx dit seulement que la sandbox a reçu l'ordre d'arrêt, pas que le bras est immobile."""
        t0 = time.perf_counter()
        entry = {"t": time.time(), "method": "POST", "path": "/move/stop", "body": None, "reason": "annulation"}
        try:
            r = requests.post(self.base + "/move/stop", timeout=timeout)
            entry.update(status=r.status_code, ms=round((time.perf_counter() - t0) * 1000), response=r.text[:2000])
            self._log(entry)
            return {"stop_sent": True, "stop_ok": r.ok, "status": r.status_code}
        except requests.RequestException as e:
            entry.update(error=repr(e), ms=round((time.perf_counter() - t0) * 1000))
            self._log(entry)
            return {"stop_sent": True, "stop_ok": False, "error": repr(e)[:200]}

    def top_rgb(self) -> bytes:
        return self._call("GET", "/image/top/rgb", binary=True)

    def top_depth(self) -> bytes:
        return self._call("GET", "/image/top/depth", binary=True)

    def gripper_rgb(self) -> bytes:
        return self._call("GET", "/image/gripper/rgb", binary=True)

    def load_scenario(self, scenario_id: str, seed: int | None = None) -> dict:
        return self._call("POST", f"/sandbox/scenario/{scenario_id}", {"seed": seed}, timeout=120)

    def load_and_wait(self, scenario_id: str, seed: int | None, wait_s: float = 420) -> tuple[dict | None, float]:
        """(Re)charge un scénario puis attend que la simulation réponde. Rend (réponse, secondes d'attente).

        Recharger un scénario remet sa scène à l'état initial : c'est le seul « reset » utilisé (pas de /sandbox/reset).
        /state/robot reste en 500 tant que le bras est dans sa pose d'accueil : on attend donc la caméra."""
        t0 = time.time()
        r = self.load_scenario(scenario_id, seed)
        self.sleep(5)
        while time.time() - t0 < wait_s:
            try:
                self.top_rgb()
                return r, time.time() - t0
            except APIError:
                self.sleep(5)
        raise APIError(f"la sandbox ne répond plus {wait_s:.0f} s après le chargement de {scenario_id}")
