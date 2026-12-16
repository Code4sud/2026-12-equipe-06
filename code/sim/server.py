"""Serveur du simulateur local : l'API REST de la sandbox, répliquée.

Lancement : python -m sim.server [--port 8000] [--scenario s1]
Endpoints (identiques à la sandbox iQANTO) :
  GET  /state/platform | /state/manipulator | /state/gripper
  POST /move/pose/manipulator {x,y,z,roll} | /move/joints/manipulator {joints}
  POST /move/gripper {width} | /move/stop
  GET  /image/top/rgb | /image/top/depth | /image/gripper/rgb
  POST /simulation/scenario/{id} | /simulation/reset
"""
from __future__ import annotations

import argparse

from fastapi import FastAPI, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from . import camera
from .physics import Simulation
from .scenes import SCENES

app = FastAPI(title="Simulateur local SO101F", docs_url="/docs")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

sim = Simulation()


class MovePose(BaseModel):
    x: float
    y: float
    z: float
    roll: float = 0.0


class MoveJoints(BaseModel):
    joints: list[float]


class MoveGripper(BaseModel):
    width: float


@app.get("/state/platform")
def state_platform():
    return sim.state_platform()


@app.get("/state/manipulator")
def state_manipulator():
    return sim.state_manipulator()


@app.get("/state/gripper")
def state_gripper():
    return sim.state_gripper()


@app.post("/move/pose/manipulator")
def move_pose(cmd: MovePose):
    return sim.arm.cmd_move_pose(cmd.x, cmd.y, cmd.z, cmd.roll)


@app.post("/move/joints/manipulator")
def move_joints(cmd: MoveJoints):
    return sim.arm.cmd_move_joints(cmd.joints)


@app.post("/move/gripper")
def move_gripper(cmd: MoveGripper):
    return sim.arm.cmd_move_gripper(cmd.width)


@app.post("/move/stop")
def move_stop():
    return sim.arm.cmd_stop()


@app.get("/image/top/rgb")
def image_top_rgb():
    return Response(content=camera.top_rgb(sim), media_type="image/jpeg")


@app.get("/image/top/depth")
def image_top_depth():
    return Response(content=camera.top_depth(sim), media_type="image/png")


@app.get("/image/gripper/rgb")
def image_gripper_rgb():
    return Response(content=camera.gripper_rgb(sim), media_type="image/jpeg")


@app.post("/simulation/scenario/{scenario_id}")
def load_scenario(scenario_id: str):
    scene = SCENES.get(scenario_id)
    if scene is None:
        return {"status": "error", "reason": f"scénario inconnu : {scenario_id}"}
    return {"status": "ok", **sim.load(scene)}


@app.post("/simulation/reset")
def reset():
    return {"status": "ok", **sim.reset()}


@app.get("/debug/state")
def debug_state():
    """État BRUT de la simulation (débogage du simulateur, pas pour l'agent)."""
    return {
        "cubes": [{"id": c.id, "color": c.color, "size": c.size,
                   "x": round(c.x, 3), "y": round(c.y, 3), "z": round(c.z, 3),
                   "side": round(c.side, 3), "held": c.held} for c in sim.cubes],
        "trays": [{"id": t.id, "color": t.color, "x": t.x, "y": t.y,
                   "contents": list(t.contents)} for t in sim.trays],
        "arm": sim.arm.pose(),
        "gripper": sim.arm.gripper_state(),
        "collisions": sim.arm.collisions,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Simulateur local du bras SO101F")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--scenario", type=str, default="s1")
    args = parser.parse_args()

    import uvicorn

    scene = SCENES.get(args.scenario, SCENES["s1"])
    sim.load(scene)
    print(f"Simulateur : scène {scene.id} chargée ({len(scene.cubes)} cubes, {len(scene.trays)} plateaux)")
    uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
