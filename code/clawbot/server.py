"""Serveur de l'interface ClawBot (code/ui) : missions de l'agent ClawBot, relais vers la sandbox.

  GET  /health          -> {"status", "robot_url" par défaut, "scenarios"}
  POST /run             {"instruction", "robot_url"?, "scenario"?, "seed"?}  -> flux NDJSON
  POST /scenario        {"scenario", "seed"?, "robot_url"?}                    -> flux NDJSON (charge la scène)
  GET  /robot-state     -> relais de GET /state/robot (la sandbox n'envoie pas d'en-têtes CORS)
  GET  /depth-preview   -> carte de profondeur rendue lisible (PNG 8 bits)
  GET  /camera/{top|gripper} -> relais des caméras : le navigateur n'a pas à voir la sandbox (tailnet privé)
  GET  /                -> l'interface construite par Vite (code/ui/dist)

Flux NDJSON : une ligne {"type": "log", "entry": {ts, event, detail}} par étape du journal, dès qu'elle a lieu
(dont le raisonnement de l'agent), puis une ligne {"type": "result", ...} au format RunResult de l'interface.
"""
from __future__ import annotations

import dataclasses
import io
import json
import queue
import threading
from pathlib import Path
from urllib.parse import urlparse

import cv2
import numpy as np
import requests
import uvicorn
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, Response, StreamingResponse
from PIL import Image
from pydantic import BaseModel

from .config import Config
from .scenarios import SCENARIOS

UI_DIST = Path(__file__).resolve().parent.parent / "ui" / "dist"

# catégories du journal de l'agent -> étiquettes de l'interface (code/ui/src/lib/types.ts, EVENTS)
EVENT_OF = {"raisonnement": "reasoning", "perception": "perception", "compréhension": "intent",
            "décision": "plan", "plan": "plan", "robot": "command", "saisie": "observation",
            "vérification": "verification", "scénario": "status", "bilan": "status",
            "question": "question", "erreur": "failure"}


class RunRequest(BaseModel):
    instruction: str
    robot_url: str | None = None
    scenario: str | None = None
    seed: int | None = None


class ScenarioRequest(BaseModel):
    scenario: str
    seed: int | None = None
    robot_url: str | None = None


def to_entry(e: dict) -> dict:
    detail = e["msg"]
    if e["kind"] == "erreur":  # trace Python : seule la dernière ligne parle à l'opérateur
        detail = detail.strip().splitlines()[-1]
    return {"ts": e["t"], "event": EVENT_OF.get(e["kind"], e["kind"]), "detail": detail}


def verdict(report: dict) -> str:
    if report.get("question"):
        return report["question"]
    if report.get("consigne") is None:
        return f"Scénario {report['scenario']} chargé : {report.get('scene', 'scène observée')}."
    if not report["ok"]:
        return f"Mission échouée : {report.get('cause')}."
    v = report.get("verification") or {}
    gap = v.get("ecart_centre_plateau_m")
    return "Mission réussie." + (f" Écart au centre du plateau : {gap * 100:.1f} cm." if gap is not None else "")


def render_depth_png(raw: bytes) -> bytes:
    """PNG de profondeur 16 bits (mm) -> PNG 8 bits lisible : le navigateur n'en peindrait que l'octet de poids fort.
    Palette viridis étirée sur les pixels mesurés ; les pixels sans mesure restent transparents."""
    with Image.open(io.BytesIO(raw)) as im:
        arr = np.asarray(im)
    depth = (arr[..., 0] if arr.ndim == 3 else arr).astype(np.float32)
    valid = depth > 0
    if not valid.any():
        raise ValueError("aucun pixel de profondeur mesuré")
    lo, hi = (float(x) for x in np.percentile(depth[valid], [2, 98]))
    near = np.clip((hi - depth) / (hi - lo), 0.0, 1.0) if hi - lo >= 1.0 else np.zeros_like(depth)
    color = cv2.applyColorMap((near * 255).astype(np.uint8), cv2.COLORMAP_VIRIDIS)[:, :, ::-1]
    buf = io.BytesIO()
    Image.fromarray(np.dstack([color, np.where(valid, 255, 0).astype(np.uint8)]), mode="RGBA").save(buf, format="PNG")
    return buf.getvalue()


def sandbox(robot_url: str) -> str:
    """Adresse de sandbox fournie par le navigateur : http(s) uniquement, les relais n'appellent que des chemins fixes.
    shortcut: toute machine joignable depuis le serveur est acceptée ; restreindre à une liste si l'interface est publique."""
    if urlparse(robot_url).scheme not in ("http", "https"):
        raise HTTPException(400, "adresse de sandbox invalide")
    return robot_url.rstrip("/")


def create_app(cfg: Config) -> FastAPI:
    app = FastAPI(title="ClawBot")
    lock = threading.Lock()  # un seul bras : une mission à la fois

    def stream(robot_url: str | None, **mission) -> StreamingResponse:
        if not lock.acquire(blocking=False):
            raise HTTPException(409, "une mission est déjà en cours")
        run_cfg = dataclasses.replace(cfg, api_url=(robot_url or cfg.api_url).rstrip("/"))
        q: queue.Queue = queue.Queue()

        def job():
            from .run import run_mission
            try:
                report = run_mission(run_cfg, on_event=lambda e: q.put({"type": "log", "entry": to_entry(e)}),
                                     **mission)
                q.put({"type": "result", "ok": report["ok"], "question": report.get("question"),
                       "verification": verdict(report), "steps": [], "log": [], "report": report})
            except Exception as e:  # run_mission rattrape déjà les erreurs de mission : ceci est un bug
                q.put({"type": "result", "ok": False, "question": None, "verification": None, "steps": [],
                       "log": [], "error": f"{type(e).__name__}: {e}"})
            finally:
                lock.release()
                q.put(None)

        threading.Thread(target=job, daemon=True).start()

        def lines():
            while (item := q.get()) is not None:
                yield json.dumps(item, ensure_ascii=False) + "\n"

        return StreamingResponse(lines(), media_type="application/x-ndjson")

    @app.get("/health")
    def health():
        return {"status": "ok", "robot_url": cfg.api_url, "busy": lock.locked(),
                "scenarios": [{"id": k, "consigne": v["consigne"]} for k, v in sorted(SCENARIOS.items())]}

    @app.post("/run")
    def run(req: RunRequest):
        if req.scenario and req.scenario not in SCENARIOS:
            raise HTTPException(404, "scénario inconnu")
        return stream(req.robot_url, consigne=req.instruction, sid=req.scenario, seed=req.seed)

    @app.post("/scenario")
    def load(req: ScenarioRequest):
        if req.scenario not in SCENARIOS:
            raise HTTPException(404, "scénario inconnu")
        return stream(req.robot_url, consigne=None, sid=req.scenario, seed=req.seed)

    @app.get("/robot-state")
    def robot_state(robot_url: str):
        try:  # la sandbox répond parfois en plusieurs secondes
            r = requests.get(f"{sandbox(robot_url)}/state/robot", timeout=20)
            r.raise_for_status()
            return r.json()
        except HTTPException:
            raise
        except Exception as e:
            return Response(json.dumps({"error": str(e)}), status_code=502, media_type="application/json")

    @app.get("/camera/{name}")
    def camera(name: str, robot_url: str):
        if name not in ("top", "gripper"):
            raise HTTPException(404, "caméra inconnue")
        try:
            r = requests.get(f"{sandbox(robot_url)}/image/{name}/rgb", timeout=20)
            r.raise_for_status()
        except HTTPException:
            raise
        except Exception as e:
            return Response(json.dumps({"error": str(e)}), status_code=502, media_type="application/json")
        return Response(r.content, media_type=r.headers.get("content-type", "image/png"),
                        headers={"Cache-Control": "no-store"})

    @app.get("/depth-preview")
    def depth_preview(robot_url: str):
        try:
            r = requests.get(f"{sandbox(robot_url)}/image/top/depth", timeout=20)
            r.raise_for_status()
            png = render_depth_png(r.content)
        except HTTPException:
            raise
        except Exception as e:
            return Response(json.dumps({"error": str(e)}), status_code=502, media_type="application/json")
        return Response(png, media_type="image/png", headers={"Cache-Control": "no-store"})

    @app.get("/{path:path}")
    def ui(path: str):
        target = (UI_DIST / path).resolve()
        if path and target.is_file() and UI_DIST in target.parents:
            return FileResponse(target)
        index = UI_DIST / "index.html"
        if not index.exists():
            return Response("Interface non construite : `cd code/ui && npm install && npm run build`.",
                            status_code=503, media_type="text/plain; charset=utf-8")
        return FileResponse(index)

    return app


def serve(cfg: Config, port: int, host: str = "127.0.0.1") -> None:
    Path(cfg.runs_dir).mkdir(parents=True, exist_ok=True)
    print(f"Interface ClawBot sur http://{host}:{port} (sandbox : {cfg.api_url})", flush=True)
    uvicorn.run(create_app(cfg), host=host, port=port, log_level="warning")
