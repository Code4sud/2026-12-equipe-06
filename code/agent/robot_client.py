"""Client REST du simulateur : mêmes appels pour la sandbox iQANTO et le simulateur local.

L'agent ne sait pas s'il parle à Gazebo ou au simulateur local : le passage en
réel se limite à changer base_url dans la configuration.
"""
from __future__ import annotations

import time

import requests


class RobotAPIError(RuntimeError):
    pass


class RobotClient:
    def __init__(self, base_url: str = "http://127.0.0.1:8000", timeout: float = 2.0):
        self.base = base_url.rstrip("/")
        self.timeout = timeout
        self.session = requests.Session()

    # --- bas niveau
    def _get(self, path: str, timeout: float | None = None) -> requests.Response:
        r = self.session.get(self.base + path, timeout=timeout or self.timeout)
        if r.status_code >= 400:
            raise RobotAPIError(f"GET {path} -> {r.status_code}: {r.text[:200]}")
        return r

    def _post(self, path: str, payload: dict | None = None) -> requests.Response:
        r = self.session.post(self.base + path, json=payload or {}, timeout=self.timeout)
        if r.status_code >= 400:
            raise RobotAPIError(f"POST {path} -> {r.status_code}: {r.text[:200]}")
        return r

    # --- état
    def state_platform(self) -> dict:
        return self._get("/state/platform").json()

    def state_manipulator(self) -> dict:
        return self._get("/state/manipulator").json()

    def state_gripper(self) -> dict:
        return self._get("/state/gripper").json()

    def is_busy(self) -> bool:
        return bool(self.state_manipulator().get("busy", False))

    # --- mouvement
    def move_pose(self, x: float, y: float, z: float, roll: float = 0.0) -> dict:
        return self._post("/move/pose/manipulator", {"x": x, "y": y, "z": z, "roll": roll}).json()

    def move_joints(self, joints: list[float]) -> dict:
        return self._post("/move/joints/manipulator", {"joints": list(joints)}).json()

    def move_gripper(self, width: float) -> dict:
        return self._post("/move/gripper", {"width": width}).json()

    def stop(self) -> dict:
        return self._post("/move/stop", {}).json()

    # --- images
    def image_top_rgb(self) -> bytes:
        return self._get("/image/top/rgb", timeout=5.0).content

    def image_top_depth(self) -> bytes:
        return self._get("/image/top/depth", timeout=5.0).content

    def image_gripper_rgb(self) -> bytes:
        return self._get("/image/gripper/rgb", timeout=5.0).content

    # --- scénarios
    def load_scenario(self, scenario_id: str) -> dict:
        return self._post(f"/simulation/scenario/{scenario_id}", {}).json()

    def reset(self) -> dict:
        return self._post("/simulation/reset", {}).json()

    # --- attente fin de mouvement
    def wait_idle(self, poll: float = 0.15, timeout: float = 25.0) -> bool:
        """Bloque jusqu'à ce que le bras soit immobile (polling de state/manipulator)."""
        t0 = time.time()
        while time.time() - t0 < timeout:
            try:
                if not self.is_busy():
                    return True
            except RobotAPIError:
                pass  # une lecture d'état qui échoue n'arrête pas l'attente
            time.sleep(poll)
        raise RobotAPIError("timeout d'attente fin de mouvement")
