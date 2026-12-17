"""Serveur de l'interface ClawBot (code/ui) : missions de l'agent ClawBot, relais vers la sandbox.

  GET  /health          -> {"status", "robot_url" par défaut, "scenarios"}
  GET  /settings        -> réglages de l'agent IA modifiables depuis l'interface (fenêtre Paramètres) :
                        {"oreus_url", "oreus_agent", "robot_url", "oreus_key", "transcription", "dry_run"}
  PUT  /settings        {"oreus_url"?, "oreus_agent"?} -> mêmes champs + "persisted" ; validés, appliqués aux
                        missions suivantes et écrits dans le fichier de configuration (IQ_CONFIG / config.json).
                        La clé API n'est jamais renvoyée ni modifiable ici : seulement « configurée ou non ».
  POST /run             {"instruction", "robot_url"?, "scenario"?, "seed"?, "selection_mode"?, "display"?}  -> NDJSON
                        display : {"cameras": bool, "stats": bool}, ce que montre le tableau de bord à l'envoi
                        selection_mode : "manual" (défaut, l'agent demande lequel) ou "bypass" (il choisit seul)
                        l'instruction peut être une commande (commands.py) : « Charge le scénario S3 » charge la scène,
                        « Masque la caméra pince » rend {"ui": {"cameras", "show"}} sans toucher au bras,
                        « Masque les statistiques » rend {"ui": {"stats": false}}
  GET  /robot-state     -> relais de GET /state/robot (la sandbox n'envoie pas d'en-têtes CORS)
  GET  /depth-preview   -> carte de profondeur rendue lisible (PNG 8 bits)
  GET  /camera/{top|gripper} -> relais des caméras : le navigateur n'a pas à voir la sandbox (tailnet privé)
  POST /transcribe      audio/wav body (PCM) -> {"text"}: chat dictation with Qwen3-ASR-1.7B on Oreus
                        (clawbot/transcription.py); the Oreus key never leaves the server
Les relais lisent chaque ressource au plus une fois par seconde, quel que soit le nombre de clients (Relay).
  GET  /                -> l'interface construite par Vite (code/ui/dist)

Flux NDJSON : une ligne {"type": "log", "entry": {ts, event, detail}} par étape du journal, dès qu'elle a lieu
(dont le raisonnement de l'agent et, event "steps", le plan d'action coché : entry.steps = [{label, state}]), puis une ligne {"type": "result", ...} au format RunResult de l'interface.
"""
from __future__ import annotations

import dataclasses
import io
import json
import queue
import re
import threading
import time
from pathlib import Path
from typing import Literal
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
from .challenges import autonomie
from .challenges.manipulation import Ambiguity
from .config import Config, config_path, save_config
from .scenarios import LOADABLE, SCENARIOS
from .session import Session

UI_DIST = Path(__file__).resolve().parent.parent / "ui" / "dist"

# catégories du journal de l'agent -> étiquettes de l'interface (code/ui/src/lib/types.ts, EVENTS)
EVENT_OF = {"raisonnement": "reasoning", "perception": "perception", "compréhension": "intent",
            "décision": "plan", "plan": "plan", "robot": "command", "saisie": "observation",
            "vérification": "verification", "scénario": "status", "bilan": "status",
            "question": "question", "erreur": "failure", "étapes": "steps"}


class Display(BaseModel):
    """Dashboard state sent by the UI: is at least one camera on screen, are there statistics to show."""
    cameras: bool
    stats: bool


def stats_reply(show: bool, display: Display | None) -> str:
    """Answer to « Affiche / Masque les statistiques » for the dashboard as it is (the UI applies {"stats": show})."""
    if display is None:  # older client: no layout known
        return "J’affiche les statistiques." if show else "Je masque les statistiques."
    if not display.stats:
        return ("Il n’y a pour l’instant aucune statistique à afficher." if show
                else "Aucune statistique n’est affichée pour le moment.")
    if display.cameras:
        return "J’ouvre le panneau des statistiques." if show else "Je ferme le panneau des statistiques."
    if show:
        return "Les statistiques sont déjà affichées : aucune caméra n’est disponible, elles occupent sa place."
    return ("Je laisse les statistiques affichées : aucune caméra n’est disponible, elles occupent directement la place "
            "des caméras. Le panneau sera fermé quand une caméra reviendra.")


class RunRequest(BaseModel):
    instruction: str
    robot_url: str | None = None
    scenario: str | None = None
    seed: int | None = None
    # object selection mode chosen under the chat input; sent with every instruction so the UI stays the reference
    selection_mode: Literal["manual", "bypass"] = "manual"
    # what the dashboard shows when the instruction is sent, so a display command answers for the real layout
    display: Display | None = None


class SettingsUpdate(BaseModel):
    """Réglages de l'agent IA envoyés par la fenêtre Paramètres ; un champ absent reste inchangé."""
    oreus_url: str | None = None
    oreus_agent: str | None = None


AGENT_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/-]*")


def check_settings(req: SettingsUpdate) -> dict:
    """Valide et normalise les réglages reçus ; ValueError avec un message lisible par l'opérateur sinon."""
    out = {}
    if req.oreus_url is not None:
        url = req.oreus_url.strip().rstrip("/")
        parts = urlparse(url)
        if not url:
            raise ValueError("L'endpoint de l'agent est obligatoire.")
        if parts.scheme not in ("http", "https") or not parts.hostname:
            raise ValueError("L'endpoint doit être une adresse http:// ou https:// complète, "
                             "par exemple https://app.oreus.ai/api/v1/external/inference.")
        if any(c.isspace() for c in url) or parts.query or parts.fragment:
            raise ValueError("L'endpoint ne doit contenir ni espace, ni paramètre (?…), ni ancre (#…).")
        out["oreus_url"] = url
    if req.oreus_agent is not None:
        agent = req.oreus_agent.strip()
        if not agent:
            raise ValueError("L'identifiant de l'agent est obligatoire.")
        if len(agent) > 200 or not AGENT_ID.fullmatch(agent):
            raise ValueError("Identifiant d'agent invalide : lettres, chiffres et . _ - : / uniquement, sans espace.")
        out["oreus_agent"] = agent
    return out


def to_entry(e: dict) -> dict:
    detail = e["msg"]
    if e["kind"] == "erreur":  # trace Python : seule la dernière ligne parle à l'opérateur
        detail = detail.strip().splitlines()[-1]
    entry = {"ts": e["t"], "event": EVENT_OF.get(e["kind"], e["kind"]), "detail": detail}
    if e.get("tokens"):  # tokens Oreus réellement consommés par cette étape (total, entrée, sortie)
        entry.update({k: e.get(k, 0) for k in ("tokens", "tokens_in", "tokens_out")})
    if "steps" in e:  # plan d'action complet, coché au fil de la mission (Context.step)
        entry["steps"] = e["steps"]
    return entry


def verdict(report: dict) -> str:
    if report.get("question"):
        return report["question"]
    if report.get("reponse"):
        return report["reponse"]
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


def create_app(cfg: Config, dry_run: bool = False, config_file: Path | None = None) -> FastAPI:
    """dry_run : missions jouées sur une scène simulée (dryrun.py), sans jamais appeler la sandbox.

    config_file : où la fenêtre Paramètres enregistre ses réglages (défaut : IQ_CONFIG ou code/config.json).
    """
    app = FastAPI(title="ClawBot")
    settings_file = Path(config_file or config_path())
    settings_lock = threading.Lock()
    sim = {}
    if dry_run:
        import random
        from . import dryrun
        sim = {"scene": dryrun.random_scene(random.Random(0), orphan=True), "rng": random.Random(0)}
    relay = Relay()
    session = Session()  # règles annoncées et question en attente, communes à tous les clients (un seul bras)
    current = {"sid": None}  # dernier scénario chargé, pour « recharge le scénario »
    # un seul bras : les missions passent une par une, dans l'ordre d'arrivée, par un fil d'exécution unique
    missions: queue.Queue = queue.Queue()
    running = {"n": 0}

    def worker():
        while True:
            job = missions.get()
            running["n"] = 1
            try:
                job()
            finally:
                running["n"] = 0
                missions.task_done()

    threading.Thread(target=worker, daemon=True, name="clawbot-missions").start()

    def reply(text: str, ok: bool = True, question: str | None = None, ui: dict | None = None,
              detail: str | None = None) -> StreamingResponse:
        """Réponse immédiate, sans mission (commande de l'interface ou question) : même flux NDJSON qu'une mission."""
        lines = [{"type": "log", "entry": {"ts": round(time.time(), 2), "event": "intent", "detail": detail or text}},
                 {"type": "result", "ok": ok, "question": question, "verification": text, "steps": [], "log": [],
                  **({"ui": ui} if ui else {})}]
        return StreamingResponse((json.dumps(x, ensure_ascii=False) + "\n" for x in lines),
                                 media_type="application/x-ndjson")

    def stream(robot_url: str | None, **mission) -> StreamingResponse:
        """Met la mission dans la file du bras et suit son déroulement ; si le bras travaille, elle attend son tour."""
        run_cfg = dataclasses.replace(cfg, api_url=(robot_url or cfg.api_url).rstrip("/"))
        q: queue.Queue = queue.Queue()
        ahead = missions.qsize() + running["n"]
        if ahead:
            q.put({"type": "log", "entry": {"ts": round(time.time(), 2), "event": "queue",
                                            "detail": f"Le bras est occupé : mission en file d'attente, "
                                                      f"{ahead} mission(s) avant celle-ci."}})

        def job():
            from .run import run_mission
            if mission.get("sid"):
                current["sid"] = mission["sid"]
            if ahead:
                q.put({"type": "log", "entry": {"ts": round(time.time(), 2), "event": "queue",
                                                "detail": "C'est mon tour : je commence."}})
            try:
                on_event = lambda e: q.put({"type": "log", "entry": to_entry(e)})  # noqa: E731
                if dry_run:
                    report = simulate(run_cfg, on_event, **mission)
                else:
                    report = run_mission(run_cfg, on_event=on_event, session=session, **mission)
                q.put({"type": "result", "ok": report["ok"], "question": report.get("question"),
                       "choices": report.get("choices") or [], "verification": verdict(report), "steps": [], "log": [], "report": report})
            except Exception as e:  # run_mission rattrape déjà les erreurs de mission : ceci est un bug
                q.put({"type": "result", "ok": False, "question": None, "verification": None, "steps": [],
                       "log": [], "error": f"{type(e).__name__}: {e}"})
            finally:
                q.put(None)

        missions.put(job)

        def lines():
            while (item := q.get()) is not None:
                yield json.dumps(item, ensure_ascii=False) + "\n"

        return StreamingResponse(lines(), media_type="application/x-ndjson")

    @app.get("/health")
    def health():
        return {"status": "ok", "robot_url": cfg.api_url, "busy": bool(running["n"]), "queue": missions.qsize(),
                "transcription": bool(cfg.oreus_asr_api_key),
                "scenarios": [{"id": k, "consigne": v["consigne"]} for k, v in sorted(SCENARIOS.items())]}

    def settings_view() -> dict:
        return {"oreus_url": cfg.oreus_url, "oreus_agent": cfg.oreus_agent, "robot_url": cfg.api_url,
                "oreus_key": bool(cfg.oreus_api_key), "transcription": bool(cfg.oreus_asr_api_key),
                "dry_run": dry_run}

    @app.get("/settings")
    def get_settings():
        return settings_view()

    @app.put("/settings")
    def put_settings(req: SettingsUpdate):
        """Un seul jeu de réglages, celui du serveur : chaque mission en prend une copie au départ (stream), une
        mission en cours garde donc les siens ; la suivante et la dictée utilisent les nouveaux."""
        try:
            updates = check_settings(req)
        except ValueError as e:
            raise HTTPException(422, str(e)) from None
        with settings_lock:
            for k, v in updates.items():
                setattr(cfg, k, v)
            persisted, warning = True, None
            if updates:
                try:
                    save_config(updates, settings_file)
                except OSError as e:
                    persisted = False
                    warning = (f"Réglages appliqués, mais impossibles à écrire dans {settings_file.name} "
                               f"({e.strerror or e}) : ils seront perdus au redémarrage du serveur.")
        return {**settings_view(), "persisted": persisted, "warning": warning}

    @app.post("/run")
    def run(req: RunRequest):
        """Commande immédiate (caméras, règles, question) ou mission du bras (mise en file si le bras travaille)."""
        if req.scenario and req.scenario not in LOADABLE:
            raise HTTPException(404, "scénario inconnu")
        cmd = None if req.scenario else commands.parse(req.instruction, LOADABLE, current["sid"])
        if cmd is None and not req.scenario:
            try:  # retenir, oublier, rappeler des règles : tout de suite, sans attendre le bras
                memo = autonomie.parse(req.instruction)
            except Ambiguity as e:
                return reply(str(e), ok=False, question=str(e))
            if memo and memo["action"] in autonomie.MEMORY:
                text = autonomie.remember(memo, session)
                return reply(text, detail=f"mémoire des règles : {autonomie.describe_goal(memo)}")
        if cmd is None:
            return stream(req.robot_url, consigne=req.instruction, sid=req.scenario, seed=req.seed,
                          selection_mode=req.selection_mode)
        if cmd["cmd"] == "question":
            return reply(cmd["text"], ok=False, question=cmd["text"])
        if cmd["cmd"] == "camera":
            names = {"top": "du dessus", "gripper": "de la pince", "depth": "de profondeur"}
            which = "toutes les caméras" if cmd["cameras"] == ["all"] else \
                " et ".join(f"la caméra {names[c]}" for c in cmd["cameras"])
            text = f"{'J’affiche' if cmd['show'] else 'Je masque'} {which}."
            return reply(text, ui={"cameras": cmd["cameras"], "show": cmd["show"]},
                         detail=f"commande d'affichage : {cmd['cameras']} -> {'visible' if cmd['show'] else 'masquée'}")
        if cmd["cmd"] == "stats":
            return reply(stats_reply(cmd["show"], req.display), ui={"stats": cmd["show"]},
                         detail=f"commande d'affichage : statistiques -> {'visibles' if cmd['show'] else 'masquées'}")
        return stream(req.robot_url, consigne=None, sid=cmd["id"], seed=req.seed)  # charger un scénario

    def simulate(run_cfg: Config, on_event, consigne=None, sid=None, seed=None, selection_mode="manual") -> dict:
        import random
        from . import dryrun
        from .run import run_mission
        if sid:  # « charger un scénario » en simulation : une nouvelle scène tirée au hasard
            sim["scene"] = dryrun.random_scene(random.Random(seed), orphan=sim["rng"].random() < 0.5)
        run_dir = Path(run_cfg.runs_dir) / f"{time.strftime('%Y%m%d-%H%M%S')}-simulation"
        ctx = dryrun.SimContext(run_cfg, run_dir, sim["scene"], sim["rng"], on_event=on_event, session=session,
                                pace=1.5)
        sim["ctx"] = ctx
        try:
            return run_mission(run_cfg, consigne, ctx=ctx, selection_mode=selection_mode)
        finally:
            sim["scene"] = ctx.sim

    @app.post("/transcribe")
    async def transcribe(request: Request):
        """Dictation: WAV recorded by the browser -> text, inserted in the composer for review before sending.
        Independent from the mission queue: transcribing never touches the arm."""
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
        if dry_run:
            return {"so101f": {"status": {"connected": True, "mode": "simulation"}, "move": {"data": {"moving": False}}}}
        return relay.get(f"{sandbox(robot_url)}/state/robot")

    @app.get("/camera/{name}")
    def camera(name: str, robot_url: str):
        if name not in ("top", "gripper"):
            raise HTTPException(404, "caméra inconnue")
        if dry_run:
            if name == "gripper":
                raise HTTPException(404, "pas de caméra de pince en simulation")
            from . import dryrun
            live = sim.get("ctx")
            return Response(dryrun.render(live.sim if live else sim["scene"]), media_type="image/png",
                            headers={"Cache-Control": "no-store"})
        return relay.get(f"{sandbox(robot_url)}/image/{name}/rgb")

    @app.get("/depth-preview")
    def depth_preview(robot_url: str):
        if dry_run:
            raise HTTPException(404, "pas de profondeur en simulation")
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


def serve(cfg: Config, port: int, host: str = "127.0.0.1", dry_run: bool = False) -> None:
    Path(cfg.runs_dir).mkdir(parents=True, exist_ok=True)
    where = "SIMULATION, la sandbox n'est pas appelée" if dry_run else f"sandbox : {cfg.api_url}"
    print(f"Interface ClawBot sur http://{host}:{port} ({where})", flush=True)
    uvicorn.run(create_app(cfg, dry_run), host=host, port=port, log_level="warning")
