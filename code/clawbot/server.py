"""Serveur de l'interface ClawBot (code/ui) : missions de l'agent ClawBot, relais vers la sandbox.

  GET  /health          -> {"status", "robot_url" par défaut, "scenarios"}
  POST /run             {"instruction", "robot_url"?, "scenario"?, "seed"?}  -> flux NDJSON
                        l'instruction peut être une commande (commands.py) : « Charge le scénario S3 » charge la scène,
                        « Masque la caméra pince » rend {"ui": {"cameras", "show"}} sans toucher au bras
  GET  /robot-state     -> relais de GET /state/robot (la sandbox n'envoie pas d'en-têtes CORS)
  GET  /depth-preview   -> carte de profondeur rendue lisible (PNG 8 bits)
  GET  /camera/{top|gripper} -> relais des caméras : le navigateur n'a pas à voir la sandbox (tailnet privé)
  POST /transcribe      audio/wav body (PCM) -> {"text"}: chat dictation with Qwen3-ASR-1.7B on Oreus
                        (clawbot/transcription.py); the Oreus key never leaves the server
Les relais lisent chaque ressource au plus une fois par seconde, quel que soit le nombre de clients (Relay).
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
import time
from pathlib import Path
from urllib.parse import urlparse

import cv2
import numpy as np
import requests
import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, Response, StreamingResponse
from PIL import Image
from pydantic import BaseModel

from . import commands, transcription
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
    moved = (report.get("agent") or {}).get("moved")
    if moved is not None:
        return f"Mission réussie : {moved} cube(s) rangé(s)."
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


class Relay:
    """Images et état de la sandbox, lus une fois par le serveur et servis à tous les clients connectés.

    Une ressource n'est redemandée à la sandbox que si sa dernière copie a plus de max_age secondes ; les clients qui
    arrivent pendant une lecture attendent celle-ci au lieu d'en lancer une autre."""

    def __init__(self, max_age: float = 1.0):
        self.max_age = max_age
        self._guard = threading.Lock()
        self._locks: dict[str, threading.Lock] = {}
        self._cache: dict[str, tuple[float, int, bytes, str]] = {}

    def get(self, url: str, render=None) -> Response:
        with self._guard:
            lock = self._locks.setdefault(url, threading.Lock())
        with lock:
            hit = self._cache.get(url)
            if hit is None or time.time() - hit[0] > self.max_age:
                try:
                    r = requests.get(url, timeout=20)
                    r.raise_for_status()
                    body, ctype = (render(r.content), "image/png") if render else \
                        (r.content, r.headers.get("content-type", "application/octet-stream"))
                    hit = (time.time(), 200, body, ctype)
                except Exception as e:  # l'erreur est mise en cache aussi : une sandbox en panne n'est pas martelée
                    hit = (time.time(), 502, json.dumps({"error": str(e)}).encode(), "application/json")
                self._cache[url] = hit
        _, status, body, ctype = hit
        return Response(body, status_code=status, media_type=ctype, headers={"Cache-Control": "no-store"})


def create_app(cfg: Config) -> FastAPI:
    app = FastAPI(title="ClawBot")
    lock = threading.Lock()  # un seul bras : une mission à la fois
    relay = Relay()
    current = {"sid": None}  # dernier scénario chargé, pour « recharge le scénario »

    def reply(text: str, ok: bool = True, question: str | None = None, ui: dict | None = None,
              detail: str | None = None) -> StreamingResponse:
        """Réponse immédiate, sans mission (commande de l'interface ou question) : même flux NDJSON qu'une mission."""
        lines = [{"type": "log", "entry": {"ts": round(time.time(), 2), "event": "intent", "detail": detail or text}},
                 {"type": "result", "ok": ok, "question": question, "verification": text, "steps": [], "log": [],
                  **({"ui": ui} if ui else {})}]
        return StreamingResponse((json.dumps(x, ensure_ascii=False) + "\n" for x in lines),
                                 media_type="application/x-ndjson")

    def stream(robot_url: str | None, **mission) -> StreamingResponse:
        if not lock.acquire(blocking=False):
            raise HTTPException(409, "une mission est déjà en cours")
        run_cfg = dataclasses.replace(cfg, api_url=(robot_url or cfg.api_url).rstrip("/"))
        q: queue.Queue = queue.Queue()

        def job():
            from .run import run_mission
            if mission.get("sid"):
                current["sid"] = mission["sid"]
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
                "transcription": bool(cfg.oreus_asr_api_key),
                "scenarios": [{"id": k, "consigne": v["consigne"]} for k, v in sorted(SCENARIOS.items())]}

    @app.post("/run")
    def run(req: RunRequest):
        if req.scenario and req.scenario not in SCENARIOS:
            raise HTTPException(404, "scénario inconnu")
        cmd = None if req.scenario else commands.parse(req.instruction, sorted(SCENARIOS), current["sid"])
        if cmd is None:
            return stream(req.robot_url, consigne=req.instruction, sid=req.scenario, seed=req.seed)
        if cmd["cmd"] == "question":
            return reply(cmd["text"], ok=False, question=cmd["text"])
        if cmd["cmd"] == "camera":
            names = {"top": "du dessus", "gripper": "de la pince", "depth": "de profondeur"}
            which = "toutes les caméras" if cmd["cameras"] == ["all"] else \
                " et ".join(f"la caméra {names[c]}" for c in cmd["cameras"])
            text = f"{'J’affiche' if cmd['show'] else 'Je masque'} {which}."
            return reply(text, ui={"cameras": cmd["cameras"], "show": cmd["show"]},
                         detail=f"commande d'affichage : {cmd['cameras']} -> {'visible' if cmd['show'] else 'masquée'}")
        return stream(req.robot_url, consigne=None, sid=cmd["id"], seed=req.seed)  # charger un scénario

    @app.post("/transcribe")
    async def transcribe(request: Request):
        """Dictation: WAV recorded by the browser -> text, inserted in the composer for review before sending.
        Independent from the mission lock: transcribing never touches the arm."""
        ctype = request.headers.get("content-type", "").split(";")[0].strip().lower()
        if ctype not in transcription.WAV_TYPES:
            raise HTTPException(415, "Format audio non pris en charge (WAV attendu).")
        declared = request.headers.get("content-length")
        if declared and declared.isdigit() and int(declared) > transcription.MAX_AUDIO_BYTES:
            raise HTTPException(413, "Enregistrement trop volumineux.")
        audio = bytearray()
        async for chunk in request.stream():  # bounded read: a missing or false Content-Length cannot exhaust memory
            audio += chunk
            if len(audio) > transcription.MAX_AUDIO_BYTES:
                raise HTTPException(413, "Enregistrement trop volumineux.")
        try:
            text = await run_in_threadpool(transcription.transcribe, cfg, bytes(audio))
        except transcription.TranscriptionError as e:
            raise HTTPException(e.status, e.message) from None
        return {"text": text}

    @app.get("/robot-state")
    def robot_state(robot_url: str):  # la sandbox répond parfois en plusieurs secondes : relais partagé
        return relay.get(f"{sandbox(robot_url)}/state/robot")

    @app.get("/camera/{name}")
    def camera(name: str, robot_url: str):
        if name not in ("top", "gripper"):
            raise HTTPException(404, "caméra inconnue")
        return relay.get(f"{sandbox(robot_url)}/image/{name}/rgb")

    @app.get("/depth-preview")
    def depth_preview(robot_url: str):
        return relay.get(f"{sandbox(robot_url)}/image/top/depth", render=render_depth_png)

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
