"""La boucle de l'agent : observer, planifier, agir, vérifier, expliquer.

Chaque tour de boucle écrit dans le DataBus : ce que l'agent a vu (perception),
ce qu'il a décidé (plan), la commande envoyée (command), ce qu'il a observé
après (observation) et le verdict (verification). C'est la matière de l'écran
de démo du vendredi.

La vérification porte sur les ATTRIBUTS (couleur, taille) des cubes, jamais
sur l'id dérivé de la position : le monde est re-perçu après chaque geste.
"""
from __future__ import annotations

import numpy as np
import cv2

from agent.config import AgentConfig
from agent.robot_client import RobotClient
from agent.world import BusKey, DataBus, WorldState
from agent.perception.vision import detect, decode_depth
from agent.perception.vlm import VLMBackend, merge
from agent.planning.llm import LLMBackend
from agent.planning.planner import plan, PlanError, Step
from agent.planning.intent import Goal, parse
from agent.exec.executor import Executor, ExecutionError, cube_side
from agent.exec.verify import cube_in_tray, verify_scene, holding_matches


class Agent:
    def __init__(self, cfg: AgentConfig | None = None):
        self.cfg = cfg or AgentConfig()
        self.client = RobotClient(self.cfg.base_url)
        self.bus = DataBus()
        self.vlm = VLMBackend(self.cfg.vlm_backend)
        self.llm = LLMBackend(self.cfg.llm_backend)
        self.executor = Executor(self.client, self.cfg)

    # --- perception
    def perceive(self) -> WorldState:
        img_raw = self.client.image_top_rgb()
        depth_raw = self.client.image_top_depth()
        img = cv2.imdecode(np.frombuffer(img_raw, np.uint8), cv2.IMREAD_COLOR)
        depth = decode_depth(depth_raw)
        vision = detect(img, depth)
        vlm = self.vlm.call(img_raw)
        world = merge(vision, vlm) if vlm else vision

        # état de la pince : lecture API + reconnaissance sur la vue gripper
        grip = self.client.state_gripper()
        world.gripper.is_open = bool(grip.get("open", True))
        world.gripper.width = float(grip.get("width", 0.075))
        holding = grip.get("holding")
        if holding:
            world.gripper.holding = holding

        # correction de la prise : un cube est "held" seulement s'il est SOUS la
        # pince (une pile de cubes dans un plateau est haute mais pas tenue)
        try:
            arm = self.client.state_manipulator()
            ax, ay = float(arm.get("x", 0.0)), float(arm.get("y", 0.0))
            for c in world.cubes.values():
                near = abs(c.pose.x - ax) < 0.03 and abs(c.pose.y - ay) < 0.03
                c.held = near and c.pose.z > 0.05
        except Exception:
            pass

        self.bus.put(BusKey.PERCEPTION, world.summary())
        return world

    # --- plan
    def make_plan(self, instruction: str, world: WorldState) -> tuple[Goal, list[Step]]:
        goal = self.llm.interpret(instruction, world)
        self.bus.put(BusKey.INTENT, goal.describe())
        try:
            steps = plan(goal, world)
        except PlanError as e:
            self.bus.put(BusKey.FAILURE, f"plan impossible : {e}")
            return goal, []
        self.bus.put(BusKey.PLAN, [s.describe() for s in steps])
        return goal, steps

    # --- cube tenu : résolu par attributs (l'id perçu change quand le cube bouge)
    def _held_cube(self, world: WorldState):
        """Le cube que la pince tient, selon la scène perçue."""
        holding = world.gripper.holding
        if holding and holding in world.cubes:
            return world.cubes[holding]
        for c in world.cubes.values():
            if c.held:
                return c
        return None

    # --- exécution d'une primitive
    def _run_step(self, step: Step, world: WorldState) -> tuple[bool, str]:
        """Exécute une primitive. Rend (succès, message)."""
        if step.kind == "GRASP":
            cube = world.cubes.get(step.cube_id)
            if cube is None:
                return False, f"cube {step.cube_id} introuvable"
            self.executor.grasp(cube)
            world2 = self.perceive()
            v = holding_matches(world2, cube)
            self.bus.put(BusKey.VERIFICATION, f"saisie : {v.detail}")
            if not v.ok:
                self.executor.stop()
                return False, f"saisie échouée : {v.detail}"
            return True, f"saisie OK : {cube.id} ({cube.color.value}/{cube.size.value})"

        if step.kind == "PLACE":
            tray = world.trays.get(step.tray_id)
            if tray is None:
                return False, f"plateau {step.tray_id} introuvable"
            held_cube = self._held_cube(world)
            if held_cube is None:
                return False, "rien en main pour déposer"
            size = held_cube.size.value
            color = held_cube.color.value
            self.executor.transport(tray.pose.x, tray.pose.y)
            self.executor.place(tray, size)
            world2 = self.perceive()
            v = cube_in_tray(world2, color, size, step.tray_id, margin=self.cfg.verify_margin_xy)
            self.bus.put(BusKey.VERIFICATION, f"dépôt : {v.detail}")
            if not v.ok:
                return False, f"dépôt échoué : {v.detail}"
            return True, f"dépôt OK : cube {color}/{size} -> {step.tray_id}"

        if step.kind == "VERIFY":
            return True, "vérification finale ci-dessous"

        return False, f"primitive inconnue : {step.kind}"

    # --- la boucle complète
    def run(self, instruction: str, rules: str | None = None) -> dict:
        """Consigne -> mission exécutée. Rend le résumé explicatif."""
        self.bus.clear()
        result = {"ok": False, "question": None, "steps": [], "verification": None, "log": []}

        world = self.perceive()

        # la consigne porte les flags du texte (vérifier, demander une précision)
        goal = parse(instruction)
        if rules:
            goal.rules = rules
            rules_goal = parse(rules)
            if goal.action == "sort" and rules_goal.action == "deposit" \
                    and rules_goal.destination.kind == "color":
                # S9 : les règles sont la consigne elle-même (« Dépose le cube bleu... »).
                # L'exécution du rangement = exécuter cette règle ; si elle est
                # ambiguë, la disambiguation déclenchera la demande de précision.
                goal = rules_goal
                goal.rules = rules
            elif goal.destination.kind == "same-color" and rules_goal.destination.kind != "same-color":
                # S8 : les règles portent la destination (par taille)
                goal.destination = rules_goal.destination

        self.bus.put(BusKey.INTENT, goal.describe())
        try:
            steps = plan(goal, world)
        except PlanError as e:
            self.bus.put(BusKey.FAILURE, f"plan impossible : {e}")
            result["log"] = self.bus.transcript()
            result["verification"] = f"plan impossible : {e}"
            return result
        self.bus.put(BusKey.PLAN, [s.describe() for s in steps])

        if goal.ambiguity is not None:
            q = ("Je vois plusieurs cubes qui correspondent à la consigne : "
                 f"{goal.ambiguity.reason}. "
                 f"Candidats : {', '.join(goal.ambiguity.candidates)}. "
                 "Lequel dois-je déplacer ?")
            self.bus.put(BusKey.QUESTION, q)
            result["question"] = q
            result["log"] = self.bus.transcript()
            return result

        if not steps:
            result["log"] = self.bus.transcript()
            result["verification"] = "aucun plan exécutable (consigne impossible ou incomprise)"
            return result

        expected: list[tuple[str, str, str]] = []   # (couleur, taille, plateau)
        ok_all = True
        messages = []
        for step in steps:
            self.bus.put(BusKey.COMMAND, step.describe())
            try:
                ok, msg = self._run_step(step, world)
            except ExecutionError as e:
                ok, msg = False, f"garde-fou : {e}"
            except Exception as e:
                ok, msg = False, f"erreur d'exécution : {e}"
            messages.append(msg)
            self.bus.put(BusKey.STATUS, msg)
            if not ok:
                ok_all = False
                result["verification"] = f"mission interrompue : {msg}"
                break
            # mémoriser l'attendu pour la vérification finale (par attributs)
            if step.kind == "PLACE":
                held = self._held_cube(world)
                if held is not None:
                    expected.append((held.color.value, held.size.value, step.tray_id))
            # re-percevoir pour le pas suivant
            world = self.perceive()

        if ok_all:
            final = self.perceive()
            v = verify_scene(final, expected, margin=self.cfg.verify_margin_xy)
            self.bus.put(BusKey.VERIFICATION, v.detail)
            result["ok"] = v.ok
            result["verification"] = v.detail

        result["steps"] = messages
        result["log"] = self.bus.transcript()
        return result
