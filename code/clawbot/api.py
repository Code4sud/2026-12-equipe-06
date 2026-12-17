"""Client de l'API IQ.Robotics.Sandbox : uniquement les endpoints et champs de la spec OpenAPI.

Chaque appel est journalisé (requête, réponse, durée) dans un fichier JSONL.
"""
from __future__ import annotations

import json
import time
from pathlib import Path

import requests

JOINTS = ("shoulder_pan", "shoulder_lift", "elbow_flex", "wrist_flex", "wrist_roll")


class APIError(RuntimeError):
    pass


class RobotAPI:
    def __init__(self, base_url: str, log_path: Path | None = None, timeout: float = 30.0, retries: int = 2,
                 net_patience: float = 180.0):
        self.base = base_url.rstrip("/")
        self.net_patience = net_patience  # coupures réseau de la sandbox : jusqu'à ~100 s observées
        self.timeout = timeout
        self.retries = retries
        self.log_path = log_path
        self.http = requests.Session()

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
            t0 = time.perf_counter()
            entry = {"t": time.time(), "method": method, "path": path, "body": body, "attempt": attempt}
            try:
                r = self.http.request(method, self.base + path, json=body, timeout=timeout or self.timeout)
                entry.update(status=r.status_code, ms=round((time.perf_counter() - t0) * 1000))
                if binary and r.ok:
                    entry["response"] = f"<{r.headers.get('content-type')} {len(r.content)} octets>"
                else:
                    entry["response"] = r.text[:2000]
                self._log(entry)
                if r.status_code >= 500:
                    last = APIError(f"{method} {path} -> {r.status_code}: {r.text[:200]}")
                    time.sleep(1 + attempt)
                    continue
                if not r.ok:  # 4xx (dont 422 validation) : pas de retry, c'est notre requête qui est fausse
                    raise APIError(f"{method} {path} -> {r.status_code}: {r.text[:300]}")
                return r.content if binary else r.json()
            except requests.RequestException as e:
                entry.update(error=repr(e), ms=round((time.perf_counter() - t0) * 1000))
                self._log(entry)
                last = APIError(f"{method} {path} : {e!r}")
                # commandes absolues (articulations, angle de pince) : les renvoyer est sans danger
                net_since = net_since or time.monotonic()
                if time.monotonic() - net_since < patience:
                    attempt -= 1  # une coupure réseau ne consomme pas d'essai tant qu'on reste dans la patience
                    time.sleep(10)
                    continue
                time.sleep(1 + attempt)
        raise last

    # --- endpoints de la spec
    def state(self) -> dict:
        return self._call("GET", "/state/robot", timeout=10, retries=0, patience=0)["so101f"]

    def move_pose(self, x: float, y: float, z: float) -> dict:
        return self._call("POST", "/move/pose/manipulator", {"x": x, "y": y, "z": z})

    def move_joints(self, **joints: float) -> dict:
        # la spec met des valeurs par défaut aux articulations omises : on exige les 5
        return self._call("POST", "/move/joints/manipulator", {j: float(joints[j]) for j in JOINTS})

    def gripper(self, angle_deg: float) -> dict:
        # pas de retry : la sandbox répond 500 même quand la commande est exécutée (voir Robot.gripper)
        return self._call("POST", "/move/gripper", {"gripper": angle_deg}, retries=0)

    def forward(self, **joints: float) -> dict:
        body = {j: float(joints[j]) for j in JOINTS}
        body["gripper"] = min(max(float(joints.get("gripper", 0.0)), 0.0), 94.9)  # l'état sort parfois un peu des bornes
        return self._call("POST", "/kinematics/forward", body, timeout=10)

    def stop(self) -> dict:
        return self._call("POST", "/move/stop", timeout=10)

    def top_rgb(self) -> bytes:
        return self._call("GET", "/image/top/rgb", binary=True)

    def top_depth(self) -> bytes:
        return self._call("GET", "/image/top/depth", binary=True)

    def gripper_rgb(self) -> bytes:
        return self._call("GET", "/image/gripper/rgb", binary=True)

    def load_scenario(self, scenario_id: str, seed: int | None = None) -> dict:
        return self._call("POST", f"/sandbox/scenario/{scenario_id}", {"seed": seed}, timeout=120)

    def reset(self) -> dict:
        return self._call("POST", "/sandbox/reset", timeout=300)

    def reset_and_wait(self, wait_s: float = 420) -> tuple[dict | None, float]:
        """Vide la scène et attend le redémarrage de la simulation. Rend (réponse du reset, secondes d'attente).

        Constaté : /sandbox/reset répond {"sucess": false} tout de suite mais redémarre bien la simulation, et
        /state/robot reste en 500 tant que le bras est dans sa pose d'accueil : on attend donc la caméra."""
        t0 = time.time()
        try:
            r = self.reset()
        except APIError as e:
            r = {"erreur": str(e)}
        time.sleep(5)
        while time.time() - t0 < wait_s:
            try:
                self.top_rgb()
                return r, time.time() - t0
            except APIError:
                time.sleep(5)
        raise APIError(f"la sandbox ne répond plus {wait_s:.0f} s après /sandbox/reset")
