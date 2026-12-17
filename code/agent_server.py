"""UI server: serves the React page and runs the agent missions.

  POST /run  {"instruction": "...", "scenario": "s1", "robot_url": "http://..."}
  GET  /health
  GET  /                -> the page (ui/dist/index.html)
  GET  /assets/...      -> the bundle built by Vite (ui/dist/assets/)
  GET  /robot-state     -> proxy of the robot state (the sandbox has no CORS)
  GET  /depth-preview   -> depth map made readable (8-bit RGBA PNG)

Run: python -m agent_server [--port 8100] [--robot http://127.0.0.1:8000]
The simulator (or the sandbox through Tailscale) runs at robot_url, separately.
These two proxies are also served by Vite (code/ui/vite.config.ts) in
development and preview mode.
"""
from __future__ import annotations

import argparse
import io
import json
from pathlib import Path

import urllib.request

import cv2
import numpy as np
from fastapi import FastAPI, Response
from fastapi.middleware.cors import CORSMiddleware
from PIL import Image
from pydantic import BaseModel

from agent.agent import Agent
from agent.config import AgentConfig

app = FastAPI(title="Team 06 agent UI")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])

DEFAULT_ROBOT = "http://127.0.0.1:8000"


class RunRequest(BaseModel):
    instruction: str
    scenario: str | None = None
    robot_url: str = DEFAULT_ROBOT


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/robot-state")
def robot_state(robot_url: str):
    """Arm state, in the shape expected by the UI.

    The sandbox exposes GET /state/robot ({so101f: {...}}) without CORS
    headers: this relay is therefore required. The local simulator has no such
    endpoint and exposes /state/manipulator + /state/gripper: we compose the
    same shape instead of returning an error that would switch the UI off.

    The sandbox sometimes answers in several seconds: a short timeout turned
    a mere slowness into a 502.
    """
    base = robot_url.rstrip("/")
    try:
        with urllib.request.urlopen(f"{base}/state/robot", timeout=20) as r:
            return json.loads(r.read())
    except Exception as e:
        last_error = e

    # Local simulator fallback: rebuild the {so101f: {pose, joints, status, move}} shape
    try:
        arm = json.loads(urllib.request.urlopen(f"{base}/state/manipulator", timeout=20).read())
        grip = json.loads(urllib.request.urlopen(f"{base}/state/gripper", timeout=20).read())
        busy = bool(arm.get("busy"))
        return {
            "so101f": {
                "status": {"data": {"connected": True, "mode": "sim-local"}},
                "pose": {
                    "data": {
                        "x": arm.get("x", 0.0),
                        "y": arm.get("y", 0.0),
                        "z": arm.get("z", 0.0),
                        "roll": arm.get("roll"),
                        "pitch": arm.get("pitch"),
                        "yaw": arm.get("yaw"),
                    }
                },
                # the simulator reports a width in metres, not an angle:
                # no degrees are invented, the UI will show a dash
                "joints": {"data": {"gripper": None, "width": grip.get("width")}},
                "move": {"data": {"moving": busy, "executing": busy, "state": "busy" if busy else "idle"}},
            }
        }
    except Exception as e:
        last_error = e

    return Response(
        content=json.dumps({"error": str(last_error)}),
        status_code=502,
        media_type="application/json",
    )


# Depth map rendering. A colour scale rather than greys: a greyscale ramp
# cannot stand out on both the light and the dark page background. Viridis
# keeps its order in greyscale and stays readable for colour-blind users;
# pixels without a measurement stay transparent, so they take the colour of
# the card background.
DEPTH_COLORMAP = cv2.COLORMAP_VIRIDIS


def render_depth_png(raw: bytes) -> bytes:
    """Renders a depth PNG (16-bit in mm, or 8-bit) readable by a browser.

    Three pitfalls handled here:
      1. a 16-bit PNG shows black, because the browser only reads the high byte;
      2. the useful range is narrow (a few values carry the whole scene) and the
         percentiles must be computed on measured pixels only;
      3. a large part of the image is 0 (no measurement): counting it as a
         distance flattened the whole dynamic range.
    """
    with Image.open(io.BytesIO(raw)) as im:
        arr = np.asarray(im)
    if arr.ndim == 3:
        arr = arr[..., 0]
    depth = arr.astype(np.float32)
    valid = depth > 0
    if not valid.any():
        raise ValueError("no measured depth pixel")
    measured = depth[valid]
    lo, hi = (float(x) for x in np.percentile(measured, [2, 98]))
    span = hi - lo
    if span < 1.0:  # flat scene or a single distance: nothing to stretch
        near = np.zeros_like(depth)
    else:
        near = np.clip((hi - depth) / span, 0.0, 1.0)  # 1 = closest
    color = cv2.applyColorMap((near * 255.0).astype(np.uint8), DEPTH_COLORMAP)[:, :, ::-1]
    rgba = np.dstack([color, np.where(valid, 255, 0).astype(np.uint8)])
    buf = io.BytesIO()
    Image.fromarray(rgba, mode="RGBA").save(buf, format="PNG", optimize=True)
    return buf.getvalue()


@app.get("/depth-preview")
def depth_preview(robot_url: str):
    """Depth map rendered readable by the browser.

    The sandbox returns a 16-bit PNG (mm): the browser only paints the high
    byte, hence a black screen. The measured range is stretched here.
    """
    if not robot_url:
        return Response(
            content=json.dumps({"error": "missing robot_url"}),
            status_code=400,
            media_type="application/json",
        )
    try:
        with urllib.request.urlopen(f"{robot_url.rstrip('/')}/image/top/depth", timeout=20) as r:
            raw = r.read()
        png = render_depth_png(raw)
    except Exception as e:
        return Response(
            content=json.dumps({"error": str(e)}),
            status_code=502,
            media_type="application/json",
        )
    return Response(content=png, media_type="image/png", headers={"Cache-Control": "no-store"})


@app.post("/run")
def run(req: RunRequest):
    if req.scenario:
        try:
            r = urllib.request.Request(f"{req.robot_url}/simulation/scenario/{req.scenario}",
                                       data=b"{}", method="POST",
                                       headers={"Content-Type": "application/json"})
            urllib.request.urlopen(r, timeout=10)
        except Exception as e:
            return {"ok": False, "error": f"scenario unreachable ({e})", "steps": [],
                    "verification": None, "question": None, "log": []}
    rules = None
    try:
        st = json.loads(urllib.request.urlopen(f"{req.robot_url}/state/platform", timeout=20).read())
        rules = st.get("rules") or None
    except Exception:
        pass
    agent = Agent(AgentConfig(base_url=req.robot_url))
    return agent.run(req.instruction, rules=rules)


UI_DIST = Path(__file__).resolve().parent / "ui" / "dist"

_MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".ico": "image/x-icon",
    ".json": "application/json",
    ".woff2": "font/woff2",
}


@app.get("/")
def index():
    """The ClawBot page (Vite bundle built into ui/dist)."""
    page = UI_DIST / "index.html"
    if not page.exists():
        return Response(
            content="Bundle missing: run `cd ui && npm install && npm run build`.",
            status_code=503,
            media_type="text/plain; charset=utf-8",
        )
    return Response(content=page.read_bytes(), media_type=_MIME[".html"])


@app.get("/assets/{path:path}")
def asset(path: str):
    """Static files produced by Vite (JS, CSS, images)."""
    target = (UI_DIST / "assets" / path).resolve()
    if not target.is_file() or UI_DIST not in target.parents:
        return Response(status_code=404)
    mime = _MIME.get(target.suffix.lower(), "application/octet-stream")
    return Response(content=target.read_bytes(), media_type=mime)


@app.get("/{path:path}")
def spa_fallback(path: str):
    """Serves public/ files, then falls back to the single page."""
    if path:
        target = (UI_DIST / path).resolve()
        if target.is_file() and UI_DIST in target.parents:
            mime = _MIME.get(target.suffix.lower(), "application/octet-stream")
            return Response(content=target.read_bytes(), media_type=mime)
    return index()


def main() -> None:
    parser = argparse.ArgumentParser(description="Team 06 agent UI")
    parser.add_argument("--port", type=int, default=8100)
    parser.add_argument("--robot", default=DEFAULT_ROBOT)
    args = parser.parse_args()
    import uvicorn
    print(f"UI de l'agent sur http://127.0.0.1:{args.port} (robot : {args.robot})")
    uvicorn.run(app, host="127.0.0.1", port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
