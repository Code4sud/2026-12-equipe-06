"""Exécution : primitives physiques (approche, saisie, transport, dépôt).

Chaque geste = une séquence de commandes API avec garde-fous :
- pose bornée aux limites du bras AVANT envoi ;
- hauteur de transport constante, descente contrôlée ;
- stop si la vérification intermédiaire échoue.
"""
from __future__ import annotations

from agent.config import AgentConfig
from agent.robot_client import RobotClient
from agent.world import Cube, Tray


class ExecutionError(RuntimeError):
    pass


def cube_side(size: str) -> float:
    return 0.040 if size == "grand" else 0.028


class Executor:
    def __init__(self, client: RobotClient, cfg: AgentConfig):
        self.client = client
        self.cfg = cfg

    # --- gestes élémentaires
    def _go(self, x: float, y: float, z: float, what: str) -> None:
        pose = self.cfg.clamp_to_limits(x, y, z)
        if pose is None:
            raise ExecutionError(f"pose hors limites du bras ({x:.3f}, {y:.3f}, {z:.3f}) pour {what}")
        self.client.move_pose(pose[0], pose[1], pose[2])
        self.client.wait_idle(poll=self.cfg.poll_interval, timeout=self.cfg.move_timeout)

    def _grip(self, width: float, what: str) -> None:
        self.client.move_gripper(width)
        self.client.wait_idle(poll=0.1, timeout=10.0)

    # --- primitives composées
    def grasp(self, cube: Cube) -> None:
        """Prendre un cube : ouvrir, descendre au-dessus, fermer, relever."""
        side = cube_side(cube.size.value)
        z_top = cube.pose.z + side            # face haute du cube
        self._grip(self.cfg.grip.open, f"ouverture de pré-prise {cube.id}")
        self._go(cube.pose.x, cube.pose.y, z_top + 0.012, f"approche {cube.id}")
        self._go(cube.pose.x, cube.pose.y, z_top + 0.002, f"descente sur {cube.id}")
        close = self.cfg.grip.close_large if cube.size.value == "grand" else self.cfg.grip.close_small
        self._grip(close, f"fermeture sur {cube.id}")
        self._go(cube.pose.x, cube.pose.y, self.cfg.limits.z_transport, f"relevage de {cube.id}")

    def transport(self, x: float, y: float) -> None:
        """Transporter à hauteur constante (au-dessus des parois)."""
        self._go(x, y, self.cfg.limits.z_transport, "transport")

    def place(self, tray: Tray, cube_size: str) -> None:
        """Déposer au centre du plateau : descendre au-dessus du fond, ouvrir, remonter."""
        side = cube_side(cube_size)
        z_deposit = side + 0.008
        self._go(tray.pose.x, tray.pose.y, self.cfg.limits.z_transport, f"au-dessus du {tray.id}")
        self._go(tray.pose.x, tray.pose.y, z_deposit, f"descente dans {tray.id}")
        self._grip(self.cfg.grip.open, f"ouverture de dépôt dans {tray.id}")
        self._go(tray.pose.x, tray.pose.y, self.cfg.limits.z_transport, "relevage")

    def home(self) -> None:
        """Revenir en position de repos (hors de la zone de travail)."""
        self._go(0.0, 0.0, self.cfg.limits.z_transport, "retour à la position de repos")

    def stop(self) -> None:
        self.client.stop()
