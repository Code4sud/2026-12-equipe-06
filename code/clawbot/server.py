"""Serveur de l'interface ClawBot (code/ui) : missions de l'agent ClawBot, relais vers la sandbox.

  GET  /health          -> {"status", "robot_url" par défaut, "scenarios"}
                        + "understanding" : "oreus" (agent Oreus configuré) ou "rules" (mots-clés). Aucune clé,
                        aucun endpoint ni identifiant d'agent n'est envoyé au navigateur : ils se règlent dans .env.
  POST /run             {"instruction", "robot_url"?, "scenario"?, "seed"?, "selection_mode"?, "selection"?}  -> NDJSON
                        selection_mode : "manual" (défaut, l'agent demande lequel) ou "bypass" (il choisit seul)
                        selection : identifiants réels des objets choisis sur les cartes d'une question de l'agent ;
                        le résultat d'une question porte ces cartes ("options") et le type de choix ("selection" :
                        {"mode": "single" | "multiple", "min", "max", "required"})
                        l'instruction peut être une commande (commands.py) : « Charge le scénario S3 » charge la scène,
                        « Masque les caméras et les statistiques » rend {"ui": {"cameras": false, "stats": false}},
                        « Masque la caméra pince » {"ui": {"feeds": {"names": ["gripper"], "show": false}}}, sans
                        toucher au bras ; l'interface applique la demande et confirme elle-même ce qui a changé
  GET  /robot-state     -> relais de GET /state/robot (la sandbox n'envoie pas d'en-têtes CORS)
  GET  /depth-preview   -> carte de profondeur rendue lisible (PNG 8 bits)
  GET  /camera/{top|gripper} -> relais des caméras : le navigateur n'a pas à voir la sandbox (tailnet privé)
  POST /runs/{run_id}/cancel -> {"run_id", "status", "arm"?}: arrête l'exécution run_id (et elle seule). Idempotent ;
                        une exécution déjà terminée n'est pas touchée et le dit (status "completed" ou "failed")
  POST /transcribe      audio/wav body (PCM) -> {"text"}: chat dictation with Qwen3-ASR-1.7B on Oreus
                        (clawbot/transcription.py); the Oreus key never leaves the server
  POST /sandbox/check   {"url"} -> {"ok", "url"?, "error"?}: the sandbox security policy (sandbox_policy.py) applied to
                        an address typed in the settings window, before the interface uses it
  POST /interface-actions/{id}/confirm {"decision": "confirm" | "cancel"} -> operator's answer to a sensitive
                        interface action (sandbox address): {"status", "action"?, "args"?, "text"?}
  POST /interface-actions/{id}/ack {"ok", "state"?, "error"?} -> the interface reports what it really did for an
                        interface action; the server answers the confirmation text {"ok", "text"}
                        (clawbot/interface_actions.py, docs in clawbot/INTERFACE_ACTIONS.md)
Les relais lisent chaque ressource au plus une fois par seconde, quel que soit le nombre de clients (Relay).
  GET  /                -> l'interface construite par Vite (code/ui/dist)

Flux NDJSON : d'abord {"type": "status", "run_id", "status": "pending"|"running"} (puis "cancelling" quand l'arrêt est
demandé), une ligne {"type": "log", "entry": {ts, event, detail}} par étape du journal, dès qu'elle a lieu
(dont le raisonnement de l'agent et, event "steps", le plan d'action coché : entry.steps = [{label, state}]), puis une ligne {"type": "result", "run_id", "status": "completed"|"failed"|"cancelled", ...} au format RunResult de
l'interface. Rien n'est plus écrit dans le flux d'une exécution après sa ligne result.
"""
from __future__ import annotations

import dataclasses
import io
import json
import queue
import threading
import time
import uuid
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

from . import commands, interface_actions, transcription
from .cancel import CancelToken
from .challenges import autonomie
from .challenges.manipulation import Ambiguity
from .config import Config
from .interface_actions import ActionBroker, ActionRefused, AckRequest, Call, Clarify, ConfirmRequest, Refusal
from .sandbox_policy import SandboxPolicy, SandboxURLError, guarded_session
from .scenarios import LOADABLE, SCENARIOS
from .session import Session

UI_DIST = Path(__file__).resolve().parent.parent / "ui" / "dist"

# catégories du journal de l'agent -> étiquettes de l'interface (code/ui/src/lib/types.ts, EVENTS)
EVENT_OF = {"raisonnement": "reasoning", "perception": "perception", "compréhension": "intent",
            "décision": "plan", "plan": "plan", "robot": "command", "saisie": "observation",
            "vérification": "verification", "scénario": "status", "bilan": "status",
            "question": "question", "erreur": "failure", "étapes": "steps",
            "annulation": "cancel"}


FEED_NAMES = {"top": "du dessus", "gripper": "de la pince", "depth": "de profondeur"}


def describe_display(cmd: dict) -> str:
    """Ce que demande une commande d'affichage. L'interface l'applique à son état et confirme elle-même ce qui a
    réellement changé : le serveur n'annonce jamais un affichage qu'il ne voit pas."""
    parts = []
    for key, label in (("cameras", "caméras"), ("stats", "statistiques")):
        if cmd.get(key) is not None:
            parts.append(f"{label} {'visibles' if cmd[key] else 'masquées'}")
    feeds = cmd.get("feeds")
    if feeds:
        which = "toutes les caméras" if feeds["names"] == ["all"] else \
            " et ".join(f"caméra {FEED_NAMES[c]}" for c in feeds["names"])
        parts.append(f"{which} {'visible(s)' if feeds['show'] else 'masquée(s)'}")
    return "Demande d'affichage : " + ", ".join(parts) + "."


TERMINAL = ("completed", "failed", "cancelled")


class Execution:
    """Une commande envoyée au bras, identifiée par run_id : son état, son jeton d'arrêt et son flux NDJSON.

    États : pending (en file) -> running -> completed | failed, ou -> cancelling -> cancelled. Les transitions se font
    sous verrou ; une fois l'état final atteint, plus rien n'est écrit dans le flux (une réponse tardive de l'agent ou
    de la sandbox est ignorée), et l'exécution ne peut ni reprendre ni toucher une autre exécution."""

    def __init__(self) -> None:
        self.id = uuid.uuid4().hex
        self.state = "pending"
        self.token = CancelToken()
        self.q: queue.Queue = queue.Queue()
        self.done = threading.Event()
        self.lock = threading.Lock()
        self.created = time.time()

    def emit(self, item: dict) -> bool:
        with self.lock:
            if self.state in TERMINAL:
                return False
            self.q.put(item)
            return True

    def status_line(self) -> dict:
        return {"type": "status", "run_id": self.id, "status": self.state}

    def finish(self, state: str, result: dict) -> bool:
        """Écrit la ligne result et ferme le flux. Rend False si l'exécution était déjà finie (rien n'est écrit)."""
        with self.lock:
            if self.state in TERMINAL:
                return False
            self.state = state
            self.q.put({"type": "result", "run_id": self.id, "status": state, **result})
            self.q.put(None)
        self.done.set()
        return True


class SandboxCheck(BaseModel):
    url: str


class RunRequest(BaseModel):
    instruction: str
    robot_url: str | None = None
    scenario: str | None = None
    seed: int | None = None
    # object selection mode chosen in the settings window; sent with every instruction so the UI stays the reference
    selection_mode: Literal["manual", "bypass"] = "manual"
    # answer to a clarification: real identifiers of the objects chosen on the selection cards (instruction = labels)
    selection: list[str] | None = None
    # the interface sees the sandbox offline: interface requests, display commands and rules only, never a mission
    interface_only: bool = False


def to_entry(e: dict) -> dict:
    detail = e["msg"]
    if e["kind"] == "erreur":  # trace Python : seule la dernière ligne parle à l'opérateur
        detail = detail.strip().splitlines()[-1]
    entry = {"ts": e["t"], "event": EVENT_OF.get(e["kind"], e["kind"]), "detail": detail}
    if e.get("tokens"):  # tokens Oreus réellement consommés par cette étape (total, entrée, sortie)
        entry.update({k: e.get(k, 0) for k in ("tokens", "tokens_in", "tokens_out")})
    if "steps" in e:  # plan d'action complet, coché au fil de la mission (Context.step)
        entry["steps"] = e["steps"]
    if "scene" in e:  # perception: objects, trays and sorting status for the statistics panel (sorting.py)
        entry["scene"] = e["scene"]
    return entry


def stopped_summary(report: dict) -> str:
    """Message de fin d'une commande arrêtée : ce qui a été fait, ce qui ne l'a pas été, et l'état du bras."""
    steps = report.get("steps") or []
    done = sum(s["state"] == "done" for s in steps)
    cut = sum(s["state"] == "interrupted" for s in steps)
    not_run = sum(s["state"] == "cancelled" for s in steps)
    text = "Commande arrêtée à votre demande"
    if steps:
        text += f" : {done} étape(s) réalisée(s) sur {len(steps)}, {cut} interrompue(s), {not_run} non exécutée(s)"
    text += "."
    arm = [h for h in report.get("arret_bras") or [] if h.get("stop_sent")]
    if arm:
        if all(h.get("stop_ok") for h in arm):
            text += (" Ordre d'arrêt envoyé au bras et accepté par la sandbox ; aucun autre mouvement n'a été commandé "
                     "(ni repli ni ouverture de pince) : vérifiez la scène avant de relancer.")
        else:
            text += (" L'ordre d'arrêt du bras n'a pas été confirmé par la sandbox : un mouvement déjà lancé a pu se "
                     "terminer. Aucune autre action n'est envoyée ; vérifiez l'état du bras.")
    return text


def verdict(report: dict) -> str:
    if report.get("cancelled"):
        return stopped_summary(report)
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


def sandbox(robot_url: str, policy: SandboxPolicy | None = None) -> str:
    """Adresse de sandbox fournie par le navigateur, validée par la politique de sécurité (sandbox_policy.py) : https
    public sur 443, ou machine autorisée par la configuration du serveur ; jamais une adresse interne ou de métadonnées.
    Les relais n'appellent que des chemins fixes."""
    if policy is None:
        if urlparse(robot_url).scheme not in ("http", "https"):
            raise HTTPException(400, "adresse de sandbox invalide")
        return robot_url.rstrip("/")
    try:
        return policy.check(robot_url).url
    except SandboxURLError as e:
        raise HTTPException(400, f"adresse de sandbox refusée : {e}") from None


class Relay:
    """Images et état de la sandbox, lus une fois par le serveur et servis à tous les clients connectés.

    Une ressource n'est redemandée à la sandbox que si sa dernière copie a plus de max_age secondes ; les clients qui
    arrivent pendant une lecture attendent celle-ci au lieu d'en lancer une autre."""

    def __init__(self, max_age: float = 1.0, http=None):
        self.max_age = max_age
        # guarded_session() in the server: no redirect, peer address checked at connection time
        self.http = http or requests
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
                    r = self.http.get(url, timeout=20, allow_redirects=False)
                    if 300 <= r.status_code < 400:
                        raise RuntimeError("redirection refusée")
                    r.raise_for_status()
                    body, ctype = (render(r.content), "image/png") if render else \
                        (r.content, r.headers.get("content-type", "application/octet-stream"))
                    hit = (time.time(), 200, body, ctype)
                except Exception as e:  # l'erreur est mise en cache aussi : une sandbox en panne n'est pas martelée
                    hit = (time.time(), 502, json.dumps({"error": str(e)}).encode(), "application/json")
                self._cache[url] = hit
        _, status, body, ctype = hit
        return Response(body, status_code=status, media_type=ctype, headers={"Cache-Control": "no-store"})


def create_app(cfg: Config, dry_run: bool = False, cancel_wait: float = 3.0, resolver=None,
               llm_post=None, sandbox_http=None) -> FastAPI:
    """dry_run : missions jouées sur une scène simulée (dryrun.py), sans jamais appeler la sandbox.
    cancel_wait : secondes pendant lesquelles POST /runs/{id}/cancel attend que la mission ait réellement cessé.
    resolver, llm_post, sandbox_http : résolution DNS, appel Oreus et client HTTP de la sandbox (tests hors ligne)."""
    app = FastAPI(title="ClawBot")
    policy = SandboxPolicy.from_config(cfg, resolver=resolver)
    # relays and status check: no redirect, and the address really reached is checked again (DNS rebinding)
    sandbox_http = sandbox_http or guarded_session(policy.ip_allowed)
    broker = ActionBroker()  # interface actions waiting for the operator's confirmation or the interface's report
    sim = {}
    if dry_run:
        import random
        from . import dryrun
        sim = {"scene": dryrun.random_scene(random.Random(0), orphan=True), "rng": random.Random(0)}
    relay = Relay(http=sandbox_http)
    session = Session()  # règles annoncées et question en attente, communes à tous les clients (un seul bras)
    current = {"sid": None}  # dernier scénario chargé, pour « recharge le scénario »
    # un seul bras : les missions passent une par une, dans l'ordre d'arrivée, par un fil d'exécution unique
    missions: queue.Queue = queue.Queue()
    running = {"n": 0}
    executions: dict[str, Execution] = {}  # run_id -> exécution, pour l'arrêt ; les plus anciennes finies sont oubliées
    registry = threading.Lock()

    def register(exe: Execution) -> None:
        with registry:
            executions[exe.id] = exe
            old = sorted((e for e in executions.values() if e.state in TERMINAL), key=lambda e: e.created)
            for e in old[:max(0, len(executions) - 200)]:
                del executions[e.id]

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
              detail: str | None = None, choices: list[str] | None = None, interface: dict | None = None,
              usage: dict | None = None) -> StreamingResponse:
        """Réponse immédiate, sans mission (commande de l'interface ou question) : même flux NDJSON qu'une mission."""
        lines = [{"type": "log", "entry": {"ts": round(time.time(), 2), "event": "intent", "detail": detail or text,
                                           **(usage or {})}},
                 {"type": "result", "ok": ok, "question": question, "verification": text, "steps": [], "log": [],
                  **({"choices": choices} if choices else {}), **({"ui": ui} if ui else {}),
                  **({"interface": interface} if interface else {})}]
        return StreamingResponse((json.dumps(x, ensure_ascii=False) + "\n" for x in lines),
                                 media_type="application/x-ndjson")

    def stream(robot_url: str | None, **mission) -> StreamingResponse:
        """Met la mission dans la file du bras et suit son déroulement ; si le bras travaille, elle attend son tour."""
        run_cfg = dataclasses.replace(cfg, api_url=sandbox(robot_url or cfg.api_url, policy))
        exe = Execution()
        register(exe)
        exe.emit(exe.status_line())
        ahead = missions.qsize() + running["n"]
        if ahead:
            exe.emit({"type": "log", "entry": {"ts": round(time.time(), 2), "event": "queue",
                                               "detail": f"Le bras est occupé : mission en file d'attente, "
                                                         f"{ahead} mission(s) avant celle-ci."}})

        def job():
            from .run import run_mission
            with exe.lock:  # arrêtée pendant qu'elle attendait son tour : elle ne démarre jamais
                if exe.state != "pending":
                    return
                exe.state = "running"
            exe.emit(exe.status_line())
            if mission.get("sid"):
                current["sid"] = mission["sid"]
            if ahead:
                exe.emit({"type": "log", "entry": {"ts": round(time.time(), 2), "event": "queue",
                                                   "detail": "C'est mon tour : je commence."}})
            try:
                on_event = lambda e: exe.emit({"type": "log", "entry": to_entry(e)})  # noqa: E731
                if dry_run:
                    report = simulate(run_cfg, on_event, cancel=exe.token, **mission)
                else:
                    report = run_mission(run_cfg, on_event=on_event, session=session, cancel=exe.token, **mission)
                state = "cancelled" if report.get("cancelled") else \
                    "completed" if report["ok"] or report.get("question") else "failed"
                exe.finish(state, {"ok": report["ok"], "question": report.get("question"),
                                   "choices": report.get("choices") or [], "verification": verdict(report),
                                   "steps": [], "log": [], "report": report,
                                   # arrêt demandé alors que la mission venait de finir : elle est bien finie
                                   **({"cancel_too_late": True} if exe.token.cancelled and state != "cancelled" else {}),
                                   # cartes de sélection : identifiants réels, description, choix simple ou multiple
                                   **({"options": report["options"], "selection": report["selection"]}
                                      if report.get("options") else {})})
            except Exception as e:  # run_mission rattrape déjà les erreurs de mission : ceci est un bug
                exe.finish("failed", {"ok": False, "question": None, "verification": None, "steps": [],
                                      "log": [], "error": f"{type(e).__name__}: {e}"})
            finally:  # filet : le flux est toujours fermé
                exe.finish("failed", {"ok": False, "question": None, "verification": None, "steps": [], "log": [],
                                      "error": "exécution interrompue sans résultat"})

        missions.put(job)

        def lines():
            while (item := exe.q.get()) is not None:
                yield json.dumps(item, ensure_ascii=False) + "\n"

        return StreamingResponse(lines(), media_type="application/x-ndjson")

    @app.post("/runs/{run_id}/cancel")
    def cancel_run(run_id: str):
        """Arrête l'exécution run_id et elle seule. En file : retirée, elle ne démarrera jamais. En cours : jeton levé
        (plus aucune requête, attente ni étape), arrêt du bras envoyé à la sandbox si un mouvement a été commandé, puis
        attente (cancel_wait, 3 s par défaut) que la mission ait réellement cessé. Déjà finie : rien n'est touché."""
        with registry:
            exe = executions.get(run_id)
        if exe is None:
            raise HTTPException(404, "exécution inconnue")
        with exe.lock:
            state = exe.state
            if state == "running":
                exe.state = "cancelling"
                exe.q.put(exe.status_line())
        if state == "pending":
            exe.finish("cancelled", {"ok": False, "question": None, "steps": [], "log": [],
                                     "verification": "Commande annulée avant son démarrage : aucune étape exécutée.",
                                     "report": {"cancelled": True, "steps": []}})
        elif state == "running":
            exe.token.cancel()  # appelle Context.halt_arm : POST /move/stop si le bras a reçu un mouvement
        exe.done.wait(cancel_wait)  # la mission peut finir une requête déjà partie (au plus son délai) : on le dit
        with exe.lock:
            out = {"run_id": exe.id, "status": exe.state}
        if state in TERMINAL:
            out["already"] = True
        halt = [h for h in exe.token.halt if isinstance(h, dict)]
        if halt:
            out["arm"] = halt[0]
        return out

    @app.get("/health")
    def health():
        return {"status": "ok", "robot_url": cfg.api_url, "busy": bool(running["n"]), "queue": missions.qsize(),
                "transcription": bool(cfg.oreus_asr_api_key),
                "understanding": "oreus" if cfg.oreus_api_key else "rules",
                "scenarios": [{"id": k, "consigne": v["consigne"]} for k, v in sorted(SCENARIOS.items())]}

    @app.post("/run")
    def run(req: RunRequest):
        """Commande immédiate (caméras, règles, question) ou mission du bras (mise en file si le bras travaille)."""
        if req.scenario and req.scenario not in LOADABLE:
            raise HTTPException(404, "scénario inconnu")
        offline = ("La sandbox est hors ligne : je ne lance aucune mission du bras. Je peux vérifier la sandbox "
                   "(« Quel est le statut de la sandbox ? ») ou changer son adresse.")
        if req.interface_only and (req.selection or req.scenario):
            return reply(offline, ok=False, detail="sandbox hors ligne : mission non lancée")
        if req.selection:  # answer to the agent's selection cards: always the pending instruction, never a command
            return stream(req.robot_url, consigne=req.instruction, sid=None, seed=req.seed,
                          selection_mode=req.selection_mode, selection=req.selection[:20])
        if not req.scenario:  # documentation, theme, Bypass All, sandbox, tutorial, story (interface_actions.py)
            outcome, usage = interface_actions.recognize(req.instruction), {}
            if outcome is None and cfg.oreus_api_key and interface_actions.mentions_interface(req.instruction):
                outcome, usage = interface_actions.llm_select(cfg, req.instruction, post=llm_post)
            if outcome is not None:
                return interface(outcome, req, usage)
        cmd = None if req.scenario else commands.parse(req.instruction, LOADABLE, current["sid"])
        if cmd is None and not req.scenario:
            try:  # retenir, oublier, rappeler des règles : tout de suite, sans attendre le bras
                memo = autonomie.parse(req.instruction)
            except Ambiguity as e:
                return reply(str(e), ok=False, question=str(e))
            if memo and memo["action"] in autonomie.MEMORY:
                text = autonomie.remember(memo, session)
                return reply(text, detail=f"mémoire des règles : {autonomie.describe_goal(memo)}")
        if req.interface_only and (cmd is None or cmd["cmd"] == "scenario"):
            return reply(offline, ok=False, detail="sandbox hors ligne : mission non lancée")
        if cmd is None:
            return stream(req.robot_url, consigne=req.instruction, sid=req.scenario, seed=req.seed,
                          selection_mode=req.selection_mode)
        if cmd["cmd"] == "question":
            return reply(cmd["text"], ok=False, question=cmd["text"])
        if cmd["cmd"] == "display":
            ui = {k: cmd[k] for k in ("cameras", "stats", "feeds") if cmd[k] is not None}
            text = describe_display(cmd)
            return reply(text, ui=ui, detail=f"commande d'affichage : {ui}")
        return stream(req.robot_url, consigne=None, sid=cmd["id"], seed=req.seed)  # charger un scénario

    def interface(outcome, req: RunRequest, usage: dict) -> StreamingResponse:
        """An interface request: a question, a refusal, or one action of the allow-list, validated here."""
        if isinstance(outcome, Clarify):
            return reply(outcome.question, ok=False, question=outcome.question, choices=outcome.choices,
                         detail="action d'interface : demande à préciser", usage=usage)
        if isinstance(outcome, Refusal):
            return reply(outcome.text, ok=False, detail="action d'interface : aucune", usage=usage)
        try:
            call = interface_actions.validate_call(outcome.action, outcome.args, req.instruction, policy)
        except ActionRefused as e:
            return reply(f"Je ne peux pas faire cela : {e}. Rien n'a été changé.", ok=False,
                         detail=f"action d'interface refusée ({outcome.action if isinstance(outcome, Call) else '?'})",
                         usage=usage)
        detail = f"action d'interface : {call.action}"
        if call.action == "sandbox.status":
            return status_stream(req.robot_url or cfg.api_url, usage)
        pending = broker.issue(call)
        out = {"id": pending.id, "action": call.action, "args": call.args}
        if pending.state == "awaiting_confirmation":
            question = (f"Je vais remplacer l'adresse de la sandbox par {call.args['url']} (adresse vérifiée par le "
                        "serveur). Confirmez-vous ce changement ?")
            return reply(question, ok=False, question=question, detail=detail, usage=usage,
                         interface={**out, "confirm": True})
        return reply("Je le fais dans l'interface…", detail=detail, usage=usage, interface=out)

    def status_stream(robot_url: str, usage: dict) -> StreamingResponse:
        """sandbox.status: « vérification en cours » at once, then the real result of the check."""
        def lines():
            yield json.dumps({"type": "log", "entry": {"ts": round(time.time(), 2), "event": "intent",
                                                       "detail": "action d'interface : sandbox.status", **usage}},
                             ensure_ascii=False) + "\n"
            yield json.dumps({"type": "log", "entry": {"ts": round(time.time(), 2), "event": "verification",
                                                       "detail": "Vérification de la sandbox en cours…"}},
                             ensure_ascii=False) + "\n"
            result = interface_actions.check_sandbox(robot_url, policy, sandbox_http, dry_run=dry_run)
            text = interface_actions.status_text(result)
            yield json.dumps({"type": "result", "ok": result["status"] == "available", "question": None,
                              "verification": text, "steps": [], "log": [],
                              "interface": {"action": "sandbox.status", "result": result}},
                             ensure_ascii=False) + "\n"
        return StreamingResponse(lines(), media_type="application/x-ndjson")

    @app.post("/interface-actions/{action_id}/confirm")
    def confirm_action(action_id: str, req: ConfirmRequest):
        """Operator's explicit answer to a sensitive action. Confirmed: the address is validated again and handed to
        the interface (still to be acknowledged); cancelled or expired: nothing changes."""
        def revalidate(call: Call) -> Call:
            return interface_actions.validate_call(call.action, call.args, call.args.get("url", ""), policy)
        try:
            pending, error = broker.confirm(action_id, req.decision, revalidate)
        except KeyError:
            raise HTTPException(404, "action inconnue") from None
        if error:
            return {"status": pending.state, "text": error}
        if pending.state == "cancelled":
            return {"status": "cancelled", "text": "Changement annulé : l'adresse de la sandbox reste inchangée."}
        return {"status": "ready", "id": pending.id, "action": pending.call.action, "args": pending.call.args}

    @app.post("/interface-actions/{action_id}/ack")
    def ack_action(action_id: str, req: AckRequest):
        """The interface reports what it really did: the confirmation is written from that report only."""
        try:
            state = req.clean_state()
        except ValueError:
            raise HTTPException(422, "état inattendu") from None
        try:
            ok, text = broker.ack(action_id, req.ok, state, req.error)
        except KeyError:
            raise HTTPException(404, "action inconnue") from None
        except PermissionError as e:
            raise HTTPException(409, str(e)) from None
        return {"ok": ok, "text": text}

    @app.post("/sandbox/check")
    def sandbox_check(req: SandboxCheck):
        """Settings window: the same policy as everywhere else, before the interface uses a typed address."""
        try:
            return {"ok": True, "url": policy.check(req.url).url}
        except SandboxURLError as e:
            return {"ok": False, "error": f"Adresse refusée : {e}."}

    def simulate(run_cfg: Config, on_event, consigne=None, sid=None, seed=None, selection_mode="manual",
                 selection=None, cancel: CancelToken | None = None) -> dict:
        import random
        from . import dryrun
        from .run import run_mission
        if sid:  # « charger un scénario » en simulation : une nouvelle scène tirée au hasard
            sim["scene"] = dryrun.random_scene(random.Random(seed), orphan=sim["rng"].random() < 0.5)
        run_dir = Path(run_cfg.runs_dir) / f"{time.strftime('%Y%m%d-%H%M%S')}-simulation"
        ctx = dryrun.SimContext(run_cfg, run_dir, sim["scene"], sim["rng"], on_event=on_event, session=session,
                                pace=1.5, cancel=cancel)
        sim["ctx"] = ctx
        try:
            return run_mission(run_cfg, consigne, ctx=ctx, selection_mode=selection_mode, selection=selection)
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
        return relay.get(f"{sandbox(robot_url, policy)}/state/robot")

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
        return relay.get(f"{sandbox(robot_url, policy)}/image/{name}/rgb")

    @app.get("/depth-preview")
    def depth_preview(robot_url: str):
        if dry_run:
            raise HTTPException(404, "pas de profondeur en simulation")
        return relay.get(f"{sandbox(robot_url, policy)}/image/top/depth", render=render_depth_png)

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
