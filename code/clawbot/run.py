"""Chaîne complète d'un scénario + rapport (réussi/échoué, écart avec l'attendu, cause d'échec)."""
from __future__ import annotations

import json
import time
import traceback
from pathlib import Path

import cv2

from .api import APIError, RobotAPI
from .calibration import Calibration
from .cancel import Cancelled, CancelToken
from . import challenges
from .challenges import autonomie, manipulation, tri
from .challenges.manipulation import (MANUAL, SELECTION_MODES, Ambiguity, canon, describe, describe_scene, fits,
                                      noun, precise, same_sort, select)
from .config import Config
from .perception import annotate, decode, detect, held_fraction, point_in_tray
from .robot import Robot
from .scenarios import SCENARIOS
from .session import Session


class Context:
    def __init__(self, cfg: Config, run_dir: Path, on_event=None, session: Session | None = None,
                 cancel: CancelToken | None = None):
        self.cfg = cfg
        # arrêt demandé par l'opérateur (serveur) : vérifié par chaque requête, chaque attente et chaque étape
        self.cancel = cancel or CancelToken()
        self.on_event = on_event  # diffusion en direct du journal (interface)
        self.session = session or Session()  # règles annoncées, question en attente
        self.selection_mode = MANUAL  # object selection: "manual" asks which one, "bypass" lets the agent decide
        self.dir = run_dir
        run_dir.mkdir(parents=True, exist_ok=True)
        self.events: list[dict] = []
        self.steps: list[dict] = []  # plan d'action : {"label", "state"} (voir step())
        self.n_obs = 0
        self.oreus = None
        if cfg.oreus_api_key:  # même client HTTP que la sandbox : appels journalisés dans api.jsonl, retries sur 5xx
            self.oreus = RobotAPI(cfg.oreus_url, log_path=run_dir / "api.jsonl", timeout=60.0, retries=1, net_patience=0,
                                  cancel=self.cancel)
            self.oreus.http.headers["Authorization"] = f"Bearer {cfg.oreus_api_key}"
        self._connect()
        self.cancel.on_cancel(self.halt_arm)

    def _connect(self) -> None:
        """Le bras et ses caméras (remplacés par une scène simulée dans dryrun.py)."""
        self.api = RobotAPI(self.cfg.api_url, log_path=self.dir / "api.jsonl", cancel=self.cancel)
        self.robot = Robot(self.api, log=lambda m: self.log("robot", m))
        self.calib = Calibration.load(self.cfg.calibration_file)
        if self.calib is None:
            raise RuntimeError(f"pas de calibration ({self.cfg.calibration_file}) : lancer d'abord `python -m clawbot calibrate`")

    def halt_arm(self) -> dict:
        """Appelée une fois, depuis le fil qui demande l'arrêt. Si un mouvement a été commandé pendant cette mission, le
        bras peut être en marche : on envoie l'arrêt prévu par la sandbox (POST /move/stop), rien d'autre. Annuler une
        requête HTTP n'arrête pas un bras : seul cet ordre le fait, et sa réponse ne prouve pas l'immobilité."""
        api = getattr(self, "api", None)
        if api is None or not getattr(api, "motion_sent", False):
            return {"stop_sent": False, "detail": "aucun mouvement du bras n'avait été commandé"}
        return api.emergency_stop()

    def understand(self, consigne: str) -> dict:
        """Consigne -> objectif : agent Oreus si configuré (réponse validée), sinon analyse par règles.

        Si l'agent avait posé une question, le message est d'abord lu comme sa réponse : il complète la consigne en
        attente (l'agent Oreus reçoit l'échange entier)."""
        pending, self.session.pending = self.session.pending, None
        messages = [SHAPES_PROMPT, {"role": "user", "content": consigne}]
        if pending:
            for c in pending.get("choices") or []:  # clic sur un des choix proposés (ou son libellé retapé)
                if canon(c["label"]).strip(" .") == canon(consigne).strip(" ."):
                    self.think(f"Vous avez choisi {c['label'].lower()} : je reprends la consigne "
                               f"« {pending['consigne']} » avec cet objet.")
                    return c["goal"]
            goal = pending.get("partial") and precise(pending["partial"], pending["key"], consigne)
            if goal:
                self.think(f"Je lis « {consigne} » comme la précision demandée : je reprends la consigne "
                           f"« {pending['consigne']} » avec {describe(goal[pending['key']], pending['what'])}.")
                return goal
            goal = autonomie.answer(pending, consigne)
            if goal:
                self.think(f"Je lis ce message comme la réponse à ma question ; je reprends la consigne en attente "
                           f"« {pending['consigne']} » avec cette précision.")
                return goal
            messages = [SHAPES_PROMPT, {"role": "user", "content": pending["consigne"]},
                        {"role": "assistant", "content": json.dumps({"question": pending["question"]}, ensure_ascii=False)},
                        {"role": "user", "content": consigne}]
        else:
            try:  # objet au nom inconnu (« prends le stylo ») : demander lequel après avoir vu la scène, pas avant
                goal = challenges.parse(consigne)
                if goal.get("cube", {}).get("unknown"):
                    self.think(f"La consigne parle de {describe(goal['cube'], 'cube')}, que je ne sais pas reconnaître : "
                               f"je regarde la table pour vous proposer les objets que je vois.")
                    return goal
            except Ambiguity:
                pass
        if self.oreus:
            self.think("Je confie la lecture de la consigne à l'agent Oreus, qui la traduit en objectif structuré."
                       + (" Il reçoit aussi ma question précédente et la consigne en attente." if pending else ""))
            usage = {}  # consommation réelle rendue par Oreus, comptée même si la réponse est inutilisable
            try:
                r = self.oreus._call("POST", "/chat/completions", {
                    "model": self.cfg.oreus_agent, "stream": False, "messages": messages})
                u = r.get("usage") or {}  # entrée et sortie séparées : prix et énergie diffèrent
                usage = {"tokens": u.get("total_tokens", 0), "tokens_in": u.get("prompt_tokens", 0),
                         "tokens_out": u.get("completion_tokens", 0)}
                text = r["choices"][0]["message"]["content"].strip()
                answer = json.loads(text.removeprefix("```json").removeprefix("```").removesuffix("```"))
                self.log("compréhension", f"agent Oreus : {answer}", **usage)
                return challenges.from_llm(answer)
            except Ambiguity:
                raise
            except Exception as e:  # réseau, quota, JSON invalide, valeur inconnue : on ne bloque pas le robot
                self.log("compréhension", f"agent Oreus inutilisable ({str(e)[:200]}) : analyse par règles", **usage)
                self.think("L'agent Oreus n'a pas donné de réponse exploitable : je lis la consigne par mots-clés.")
        if pending:  # « par couleur » en réponse à « selon quelle règle ? » : la consigne complétée
            try:
                return challenges.parse(f"{pending['consigne']} {consigne}")
            except Ambiguity:
                pass
        return challenges.parse(consigne)

    def log(self, kind: str, msg: str, **extra) -> None:
        e = {"t": round(time.time(), 2), "kind": kind, "msg": msg, **extra}
        self.events.append(e)
        print(f"[{kind}] {msg}", flush=True)
        with open(self.dir / "journal.jsonl", "a", encoding="utf-8") as f:
            f.write(json.dumps(e, ensure_ascii=False) + "\n")
        if self.on_event:
            self.on_event(e)

    def think(self, msg: str) -> None:
        """Raisonnement de l'agent, en clair, au moment où il décide."""
        self.log("raisonnement", msg)

    # plan d'action montré à l'opérateur : une liste d'étapes cochées au fil de la mission
    # interrupted / cancelled : étape en cours au moment de l'arrêt / étape jamais lancée à cause de l'arrêt
    STEP_STATES = ("todo", "doing", "done", "failed", "skipped", "interrupted", "cancelled")

    def plan_steps(self, *labels: str) -> None:
        """Ajoute des étapes à faire à la fin du plan d'action."""
        self.cancel.check()
        self.steps += [{"label": label, "state": "todo"} for label in labels]
        self.publish_steps()

    def step(self, label: str, state: str = "doing") -> None:
        """Passe la première étape encore ouverte de ce libellé à `state` ; l'étape en cours, si c'en est une autre,
        est cochée. Une étape absente (reprise après un échec) est insérée après la dernière étape entamée."""
        assert state in self.STEP_STATES, state
        self.cancel.check()  # après l'arrêt, aucune étape ne démarre ni ne change d'état
        target = next((s for s in self.steps if s["label"] == label and s["state"] in ("todo", "doing")), None)
        if target is None:
            at = max((i + 1 for i, s in enumerate(self.steps) if s["state"] != "todo"), default=0)
            target = {"label": label, "state": "todo"}
            self.steps.insert(at, target)
        for s in self.steps:
            if s is not target and s["state"] == "doing":
                s["state"] = "done"
        target["state"] = state
        self.publish_steps()

    def publish_steps(self) -> None:
        done = sum(s["state"] == "done" for s in self.steps)
        self.log("étapes", f"plan d'action : {done}/{len(self.steps)} étapes faites",
                 steps=[dict(s) for s in self.steps])

    # gestes du bras : passés par le contexte pour qu'une simulation (dryrun.py) puisse les remplacer
    def pick(self, cube: dict, max_attempts: int = 3):
        return manipulation.pick(self, cube, max_attempts)

    def drop(self, cube: dict, tray: dict, xy=None, release: float | None = None) -> bool:
        return manipulation.drop(self, cube, tray, xy, release)

    def gripper_angle(self) -> float | None:
        st = self.robot.wait_settled()
        return st["joints"]["data"]["gripper"] if st else None

    def park(self) -> None:
        self.robot.joints(**self.cfg.park_joints)

    def gripper_xy(self) -> tuple[float, float] | None:
        """Gripper tip (x, y) in the robot frame, from the last known joints (the parked pose when the scene was
        observed) through the API's forward kinematics; None if unknown, so Bypass All asks instead of guessing."""
        try:
            p, _ = self.robot.kin.frame(self.robot.joints_known or self.cfg.park_joints)
            return float(p[0]), float(p[1])
        except Exception as e:
            self.log("perception", f"position de la pince inconnue ({str(e)[:120]})")
            return None

    def prepare(self, sid: str, seed: int | None) -> None:
        """Recharger le scénario remet sa scène à l'état initial (pas de /sandbox/reset)."""
        self.log("scénario", f"chargement {sid} (seed {seed})")
        r, dt = self.api.load_and_wait(sid, seed)
        self.log("scénario", f"scène prête après {dt:.0f} s (réponse : {r})")

    def observe_stable(self, label: str, tries: int = 10) -> dict:
        """Les objets d'un scénario apparaissent en hauteur et tombent : on attend deux perceptions identiques."""
        def key(sc):
            return sorted((o.get("shape", o["kind"]), o["color"], o.get("size", ""), round(o["xyz"][0], 2), round(o["xyz"][1], 2),
                           round(o["xyz"][2], 2)) for o in sc["cubes"] + sc["trays"])
        prev = self.observe(f"{label} (attente de stabilité)")
        for _ in range(tries):
            self.cancel.sleep(1.0)
            cur = self.observe(label)
            if key(cur) == key(prev):
                return cur
            prev = cur
        self.log("perception", "scène encore instable : on continue avec la dernière perception")
        return prev

    def held_fraction(self, color: str, label: str) -> float:
        img = decode(self.api.gripper_rgb())
        self.n_obs += 1
        name = f"obs{self.n_obs:02d}-pince.png"
        cv2.imwrite(str(self.dir / name), img)
        frac = held_fraction(img, color)
        self.log("perception", f"{label} : caméra de pince", image=name)
        return frac

    def observe(self, label: str) -> dict:
        rgb = decode(self.api.top_rgb())
        depth = decode(self.api.top_depth(), depth=True)
        scene = detect(rgb, depth, self.calib, self.cfg.cube_small * 1000, self.cfg.cube_large * 1000)
        self.n_obs += 1
        name = f"obs{self.n_obs:02d}"
        cv2.imwrite(str(self.dir / f"{name}.png"), annotate(rgb, scene))
        (self.dir / f"{name}.json").write_text(json.dumps(scene, ensure_ascii=False, indent=1), encoding="utf-8")
        summary = ", ".join(noun(c) for c in scene["cubes"]) or "aucun objet"
        self.log("perception", f"{label} : {len(scene['cubes'])} objets ({summary}), "
                               f"{len(scene['trays'])} plateaux ({', '.join(t['color'] for t in scene['trays'])})",
                 image=f"{name}.png")
        return scene


# complément aux instructions de l'agent Oreus (rédigées pour des cubes seuls), envoyé avec chaque consigne
SHAPES_PROMPT = {"role": "system", "content": (
    "La scène peut aussi contenir des boules (sphères). Dans \"cube\" (objet à déplacer), ajoute le critère "
    "\"shape\" : \"boule\" si la consigne parle de boules, sphères, balles ou billes ; \"cube\" si elle dit "
    "cube, boîte, bloc ou brique ; rien si elle dit objet, pièce ou élément. Exemple : « Range les boules rouges "
    "sur le plateau rouge » donne {\"action\": \"sort\", \"rules\": [{\"cube\": {\"color\": \"rouge\", "
    "\"shape\": \"boule\"}, \"tray\": {\"color\": \"rouge\"}}]}.")}


def evaluate(attendu: dict, initial: dict, final: dict) -> dict:
    """Compare la scène finale au point évalué du scénario, indépendamment de ce que l'agent a compris."""
    if "rules" in attendu:  # tri multi-objets
        return tri.evaluate(attendu, initial, final)
    try:
        tray = select(initial["trays"], attendu["tray"], "plateau")
    except Ambiguity as e:
        return {"ok": False, "ecart": f"plateau attendu introuvable : {e}"}
    spec = attendu["cube"]
    match = lambda c: fits(c, spec)
    before = [c for c in initial["cubes"] if match(c) and point_in_tray(c["xyz"], tray)]
    inside = [c for c in final["cubes"] if match(c) and point_in_tray(c["xyz"], tray)]
    ok = len(inside) > len(before)
    out = {"ok": ok, "plateau_attendu": tray["id"], "cube_attendu": spec}
    if inside:
        c = inside[0]
        out["ecart_centre_plateau_m"] = round(((c["xyz"][0] - tray["xyz"][0]) ** 2 + (c["xyz"][1] - tray["xyz"][1]) ** 2) ** 0.5, 4)
    # autres cubes déplacés sans raison (> 2 cm)
    moved = []
    for c0 in initial["cubes"]:
        if match(c0):
            continue
        near = [c for c in final["cubes"] if same_sort(c, c0)
                and ((c["xyz"][0] - c0["xyz"][0]) ** 2 + (c["xyz"][1] - c0["xyz"][1]) ** 2) ** 0.5 < 0.02]
        if not near:
            moved.append(c0["id"])
    out["autres_cubes_deplaces"] = moved
    out["ok"] = ok and not moved
    return out


def run_scenario(cfg: Config, sid: str, seed: int | None = None, consigne: str | None = None) -> dict:
    return run_mission(cfg, consigne or SCENARIOS[sid]["consigne"], sid, seed)


def run_mission(cfg: Config, consigne: str | None, sid: str | None = None, seed: int | None = None,
                on_event=None, session: Session | None = None, ctx: Context | None = None,
                selection_mode: str = MANUAL, cancel: CancelToken | None = None) -> dict:
    """Une mission : charge le scénario sid s'il est donné, sinon agit sur la scène présente.

    Comprendre -> percevoir -> planifier/agir -> vérifier. Sans consigne, se contente de charger et d'observer la scène
    (« Charge le scénario S3 »). Une consigne de mémoire (« Les grands cubes vont sur le plateau rouge ») ne touche pas
    au bras. Une question posée reste en attente dans la session : le message suivant y répond.
    ctx : contexte déjà construit (simulation, dryrun.py) ; par défaut, le bras de la sandbox.
    selection_mode : "manual" (ask which object when several match) or "bypass" (the agent picks it from the scene).
    cancel : jeton d'arrêt du serveur. Une fois l'arrêt demandé, plus aucune requête, attente ni étape : la mission rend
    un rapport « cancelled », l'étape en cours est « interrupted », les suivantes « cancelled » (non exécutées).
    """
    if selection_mode not in SELECTION_MODES:
        raise ValueError(f"unknown selection mode: {selection_mode!r}")
    sc = SCENARIOS.get(sid)
    run_dir = ctx.dir if ctx else Path(cfg.runs_dir) / f"{time.strftime('%Y%m%d-%H%M%S')}-{sid or 'scene'}-seed{seed}"
    ctx = ctx or Context(cfg, run_dir, on_event, session, cancel)
    ctx.selection_mode = selection_mode
    report = {"scenario": sid, "seed": seed, "consigne": consigne, "dossier": str(run_dir),
              "selection_mode": selection_mode}
    t0 = time.time()
    goal = None
    try:
        ctx.cancel.check()  # arrêtée avant même de commencer
        if sid:
            ctx.prepare(sid, seed)
        if consigne is not None:
            goal = ctx.understand(consigne)
            ctx.log("compréhension", f"objectif : {goal}")
            ctx.think(f"J'ai compris l'objectif : {challenges.describe_goal(goal)}.")
        if goal and goal["action"] in autonomie.MEMORY:  # retenir / oublier / rappeler des règles : pas de bras
            reply = autonomie.remember(goal, ctx.session)
            ctx.think(reply)
            report.update(ok=True, reponse=reply)
        else:
            if goal is not None:  # mission du bras : le plan d'action s'affiche, les gestes s'y ajoutent une fois planifiés
                ctx.plan_steps("Comprendre la consigne", "Observer la scène", "Identifier les objets et planifier")
                ctx.step("Comprendre la consigne", "done")
                ctx.step("Observer la scène")
            ctx.think("Je replie le bras sur le côté pour qu'il ne masque pas la table à la caméra du dessus.")
            ctx.park()
            initial = ctx.observe_stable("scène de référence")
            ctx.think(f"Sur la table je vois {describe_scene(initial)}.")
            if goal is None:
                report.update(ok=True, scene=describe_scene(initial))
            else:
                ctx.step("Identifier les objets et planifier")
                result = challenges.solve(ctx, goal, initial)
                report["agent"] = {k: v for k, v in result.items() if k in ("ok", "cause", "moved", "checks")}
                if sc and consigne == sc["consigne"]:
                    ctx.park()
                    final = ctx.observe("contrôle du point évalué")
                    report["verification"] = evaluate(sc["attendu"], initial, final)
                    report["ok"] = report["verification"]["ok"]
                else:  # consigne libre : seul le contrôle de l'agent fait foi
                    report["ok"] = result["ok"]
                if not report["ok"]:
                    report["cause"] = result.get("cause") or "la scène finale ne correspond pas au point évalué"
    except Cancelled:
        # rien ne bouge plus : ni repli du bras, ni ouverture de pince, ni nouvelle perception
        report.update(ok=False, cancelled=True, cause="commande arrêtée à la demande de l'opérateur",
                      arret_bras=[h for h in ctx.cancel.halt if isinstance(h, dict)])
        report.pop("verification", None)
        ctx.log("annulation", "commande arrêtée à la demande de l'opérateur : aucune étape suivante ne sera lancée")
    except Ambiguity as e:
        choices, partial = [], {}
        key = {"cube": "cube", "plateau": "tray"}.get(getattr(e, "what", None))
        if goal and key in goal:  # objet ambigu, inconnu ou introuvable : une réponse cliquable par objet visible
            choices = [{"label": describe(o, e.what)[0].upper() + describe(o, e.what)[1:], "goal": {**goal, key: o}}
                       for o in e.options]
            partial = {"partial": goal, "key": key, "what": e.what}  # pour une réponse tapée (« celui de gauche »)
        ctx.session.pending = {"consigne": consigne, "question": str(e), "goal": getattr(e, "goal", None),
                               "missing": getattr(e, "missing", None), "choices": choices, **partial}
        report["choices"] = [c["label"] for c in choices]
        asked_ok = bool(sc and consigne == sc["consigne"] and sc["attendu"].get("question_ok"))
        report.update(ok=asked_ok, question=str(e))
        if not asked_ok:
            report["cause"] = f"consigne ambiguë ou impossible : {e}"
        ctx.log("question", str(e))
    except Exception as e:
        report.update(ok=False, cause=f"{type(e).__name__}: {str(e)[:200]}")
        ctx.log("erreur", traceback.format_exc())
    if ctx.steps and report.get("cancelled"):  # arrêt : l'étape en cours est interrompue, les suivantes non exécutées
        for s in ctx.steps:
            if s["state"] == "doing":
                s["state"] = "interrupted"
            elif s["state"] == "todo":
                s["state"] = "cancelled"
        ctx.publish_steps()
        report["steps"] = [dict(s) for s in ctx.steps]
    elif ctx.steps:  # fin de mission : l'étape en cours est faite, ou c'est là que la mission s'est arrêtée ;
        for s in ctx.steps:  # après une réussite, ce qui restait à faire s'est révélé inutile
            if s["state"] == "doing":
                s["state"] = "done" if report["ok"] else "failed"
            elif s["state"] == "todo" and report["ok"]:
                s["state"] = "skipped"
        ctx.publish_steps()
    report["duree_s"] = round(time.time() - t0, 1)
    report["etat_robot_lisible"] = ctx.robot.state_ok
    (run_dir / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    (run_dir / "report.md").write_text(to_markdown(report), encoding="utf-8")
    ctx.log("bilan", f"{sid or 'mission'} : "
            + ("ARRÊTÉE" if report.get("cancelled") else "RÉUSSI" if report["ok"] else "ÉCHOUÉ")
            + (f" ({report.get('cause')})" if not report["ok"] else ""))
    return report


def to_markdown(r: dict) -> str:
    v = r.get("verification", {})
    status = "ARRÊTÉE" if r.get("cancelled") else "RÉUSSI" if r["ok"] else "ÉCHOUÉ"
    lines = [f"# {r['scenario'] or 'Mission'} (seed {r['seed']}) : {status}", "",
             f"- Consigne : {r['consigne']}", f"- Durée : {r['duree_s']} s"]
    if "cubes_attendus" in v:  # tri multi-objets
        lines += [f"- Cubes à ranger : {v['cubes_attendus']}, déplacés par l'agent : {r.get('agent', {}).get('moved', 'n/a')}",
                  f"- Manquants : {'; '.join(v['manquants']) or 'aucun'}",
                  f"- Sans plateau possible : {', '.join(v['sans_plateau']) or 'aucun'}"]
    elif v:
        lines += [f"- Plateau attendu : {v.get('plateau_attendu')}, cube attendu : {v.get('cube_attendu')}",
                  f"- Écart centre cube / centre plateau : {v.get('ecart_centre_plateau_m', 'n/a')} m",
                  f"- Autres cubes déplacés : {v.get('autres_cubes_deplaces') or 'aucun'}"]
    if not r["ok"]:
        lines.append(f"- Cause : {r.get('cause')}")
    return "\n".join(lines) + "\n"
