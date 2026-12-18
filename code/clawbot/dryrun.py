"""Simulation locale : le raisonnement de l'agent sans le bras.

Le vrai code de l'agent tourne (compréhension, choix des règles, questions, plan, exécution cube par cube, contrôles,
second passage) ; seuls les gestes et les caméras sont remplacés par une scène simulée :
- percevoir = lire la scène simulée (perception parfaite : ce qu'on teste ici, c'est le raisonnement) ;
- saisir = réussit avec une probabilité (le cube peut glisser de quelques mm en cas d'échec) ;
- déposer = le cube tombe près de l'emplacement visé (écart gaussien, ~1,5 cm constaté sur le vrai bras) et peut
  bousculer un voisin.

Scènes : enregistrées par de vrais essais (runs/*/obs02.json) ou tirées au hasard (random_scene).

  python -m clawbot dry-run "Les grands cubes vont sur le plateau rouge." "Range la zone de travail et vérifie le résultat."
  python -m clawbot dry-run "Range la zone de travail" "laisse-le" --scene runs/.../obs02.json --seed 3 --no-oreus
"""
from __future__ import annotations

import copy
import dataclasses
import json
import math
import random
import tempfile
import time
from pathlib import Path
from types import SimpleNamespace

from .challenges import manipulation
from .challenges.manipulation import describe_scene, fits, same_sort
from .config import Config
from .run import Context, run_mission
from .session import Session

COLORS = ("rouge", "jaune", "vert", "bleu")
TRAY_HALF = 0.055  # m : plateaux de 11 cm


def to_px(x: float, y: float) -> list[float]:
    """Position image approchée (caméra du dessus, ajustée sur des scènes enregistrées) : gauche/droite = -y."""
    return [round(644 - 929 * y, 1), round(605 - 932 * x, 1)]


def make_tray(color: str, x: float, y: float) -> dict:
    h = TRAY_HALF
    return {"kind": "plateau", "color": color, "xyz": [x, y, -0.018], "px": to_px(x, y), "angle_deg": 0.0,
            "corners_xy": [[x - h, y - h], [x - h, y + h], [x + h, y + h], [x + h, y - h]]}


def make_cube(color: str, size: str, x: float, y: float) -> dict:
    return {"kind": "cube", "color": color, "size": size, "xyz": [x, y, 0.005], "px": to_px(x, y), "yaw_img_deg": 0.0}


def number(scene: dict) -> dict:
    """Identifiants comme la perception : rangés de gauche à droite dans l'image."""
    for objs in (scene["cubes"], scene["trays"]):
        objs.sort(key=lambda o: o["px"][0])
        for i, o in enumerate(objs):
            o["id"] = f"{o['kind']}-{o['color']}-{i}"
    return scene


def random_scene(rng: random.Random, n_cubes: tuple[int, int] = (3, 8), orphan: bool = False) -> dict:
    """Plateaux en arc devant le bras, cubes posés sur la table hors plateaux. orphan : un cube sans plateau possible."""
    tray_colors = rng.sample(COLORS, 3)
    trays = [make_tray(c, x, y) for c, (x, y) in zip(tray_colors, [(0.10, 0.26), (0.25, 0.12), (0.25, -0.16)])]
    colors = list(tray_colors) + ([c for c in COLORS if c not in tray_colors] if orphan else [])
    cubes: list[dict] = []
    n = rng.randint(*n_cubes)
    while len(cubes) < n:
        x, y = rng.uniform(0.12, 0.30), rng.uniform(-0.25, 0.28)
        if any(abs(x - t["xyz"][0]) < TRAY_HALF + 0.02 and abs(y - t["xyz"][1]) < TRAY_HALF + 0.02 for t in trays):
            continue
        if any(math.dist((x, y), c["xyz"][:2]) < 0.05 for c in cubes):
            continue
        color = colors[-1] if orphan and not cubes else rng.choice(colors)
        cubes.append(make_cube(color, rng.choice(("petit", "grand")), x, y))
    return number({"cubes": cubes, "trays": trays})


def load_scene(path: str | Path) -> dict:
    scene = json.loads(Path(path).read_text(encoding="utf-8"))
    for i, c in enumerate(scene["cubes"]):
        c["uid"] = i
    return number({"cubes": scene["cubes"], "trays": scene["trays"]})


@dataclasses.dataclass
class Noise:
    pick_fail: float = 0.15  # probabilité qu'une saisie échoue
    drop_sigma: float = 0.008  # m : écart type du point de chute par axe (~1,1 cm en distance moyenne)
    knock: float = 0.10  # probabilité de bousculer un cube voisin au dépôt
    slip: float = 0.05  # probabilité que le cube glisse de la pince pendant le transport


class SimContext(Context):
    """Contexte de mission dont le bras et les caméras sont une scène simulée."""

    def __init__(self, cfg: Config, run_dir: Path, scene: dict, rng: random.Random, noise: Noise | None = None,
                 on_event=None, session: Session | None = None, pace: float = 0.0, cancel=None):
        self.pace = pace  # secondes par geste : rend une démonstration visible dans l'interface
        self.sim = copy.deepcopy(scene)
        self.rng, self.noise = rng, noise or Noise()
        self.held: dict | None = None
        self.gripper_at: tuple[float, float] = (0.0, 0.0)
        self.stats = {"saisies": 0, "saisies_ratees": 0, "depots": 0, "bousculades": 0, "glissades": 0,
                      "perceptions": 0}
        super().__init__(cfg, run_dir, on_event, session, cancel)

    def _connect(self) -> None:
        self.robot = SimpleNamespace(state_ok=True)

    def prepare(self, sid, seed) -> None:
        self.log("scénario", f"simulation : scène fournie ({describe_scene(self.sim)})")

    def park(self) -> None:
        pass

    def gripper_xy(self) -> tuple[float, float]:
        # the simulation has no arm model: the parked gripper is taken at the robot base unless a test places it
        return self.gripper_at

    def observe(self, label: str) -> dict:
        self.stats["perceptions"] += 1
        scene = number(copy.deepcopy(self.sim))
        self.sim = copy.deepcopy(scene)  # mêmes identifiants des deux côtés
        self.n_obs += 1
        (self.dir / f"obs{self.n_obs:02d}.json").write_text(json.dumps(scene, ensure_ascii=False, indent=1),
                                                             encoding="utf-8")
        self.log("perception", f"{label} : {describe_scene(scene)}", scene=self.scene_snapshot(scene))
        return scene

    def observe_stable(self, label: str, tries: int = 10) -> dict:
        return self.observe(label)

    def _find(self, cube: dict) -> dict | None:
        near = [c for c in self.sim["cubes"] if same_sort(c, cube) and math.dist(c["xyz"][:2], cube["xyz"][:2]) < 0.03]
        return min(near, key=lambda c: math.dist(c["xyz"][:2], cube["xyz"][:2])) if near else None

    def pick(self, cube: dict, max_attempts: int = 3):
        target = self._find(cube)
        if target is None:
            return None, None, "cube introuvable à la position perçue"
        for attempt in range(1, max_attempts + 1):
            self.stats["saisies"] += 1
            if self.rng.random() < self.noise.pick_fail:
                self.stats["saisies_ratees"] += 1
                self.log("saisie", f"simulation : saisie ratée (essai {attempt})")
                self._shift(target, 0.006)
                continue
            self.cancel.sleep(self.pace)  # un geste simulé s'interrompt à l'arrêt
            self.sim["cubes"].remove(target)
            self.held = target
            self.log("saisie", f"simulation : {target['id']} saisi (essai {attempt})")
            return target, 17.5, None
        return None, None, f"saisie impossible après {max_attempts} essais"

    def held_fraction(self, color: str, label: str) -> float:  # caméra de pince simulée
        return 0.30 if self.held and self.held["color"] == color else 0.08

    def gripper_angle(self) -> float:
        return 17.5 if self.held else 1.0

    def drop(self, cube: dict, tray: dict, xy=None, release: float | None = None) -> bool:
        self.cancel.sleep(self.pace)  # un geste simulé s'interrompt à l'arrêt
        x, y = xy if xy is not None else tray["xyz"][:2]
        if self.rng.random() < self.noise.slip:  # le cube tombe quelque part entre la prise et le plateau
            fallen, self.held = self.held, None
            a = self.rng.uniform(0.2, 0.8)
            fx, fy = fallen["xyz"][0] + a * (x - fallen["xyz"][0]), fallen["xyz"][1] + a * (y - fallen["xyz"][1])
            fallen["xyz"], fallen["px"] = [fx, fy, 0.005], to_px(fx, fy)
            self.sim["cubes"].append(fallen)
            self.stats["glissades"] += 1
            self.log("robot", f"simulation : le cube a glissé de la pince, tombé en ({fx:.3f}, {fy:.3f})")
        if not manipulation.check_transport(self, cube):
            return False
        held, self.held = self.held, None
        x, y = x + self.rng.gauss(0, self.noise.drop_sigma), y + self.rng.gauss(0, self.noise.drop_sigma)
        held["xyz"] = [x, y, 0.005]
        held["px"] = to_px(x, y)
        neighbours = [c for c in self.sim["cubes"] if math.dist(c["xyz"][:2], (x, y)) < 0.045]
        if neighbours and self.rng.random() < self.noise.knock:
            self.stats["bousculades"] += 1
            self._shift(self.rng.choice(neighbours), 0.02)
            self.log("robot", "simulation : un cube voisin a été bousculé")
        self.sim["cubes"].append(held)
        self.stats["depots"] += 1
        self.log("robot", f"simulation : dépôt en ({x:.3f}, {y:.3f})")
        return True

    def _shift(self, cube: dict, dist: float) -> None:
        a = self.rng.uniform(0, 2 * math.pi)
        cube["xyz"] = [cube["xyz"][0] + dist * math.cos(a), cube["xyz"][1] + dist * math.sin(a), cube["xyz"][2]]
        cube["px"] = to_px(*cube["xyz"][:2])


def render(scene: dict) -> bytes:
    """Vue de dessus dessinée (mode simulation de l'interface) : plateaux pâles, cubes saturés, comme la vraie caméra."""
    import cv2
    import numpy as np
    bgr = {"rouge": (60, 60, 220), "jaune": (40, 210, 235), "vert": (70, 170, 60), "bleu": (210, 120, 40)}
    img = np.full((480, 640, 3), 235, np.uint8)

    def px(x, y):
        u, v = to_px(x, y)
        return int((u - 160) * 640 / 960), int(v * 480 / 640)  # même cadrage que l'image de la sandbox, réduit
    for t in scene["trays"]:
        pts = np.array([px(*c) for c in t["corners_xy"]], np.int32)
        pale = tuple(int(c * 0.45 + 255 * 0.55) for c in bgr.get(t["color"], (128, 128, 128)))
        cv2.fillPoly(img, [pts], pale)
        cv2.polylines(img, [pts], True, (120, 120, 120), 1)
    for c in scene["cubes"]:
        u, v = px(*c["xyz"][:2])
        h = 12 if c["size"] == "grand" else 9
        cv2.rectangle(img, (u - h, v - h), (u + h, v + h), bgr.get(c["color"], (0, 0, 0)), -1)
    ok, png = cv2.imencode(".png", img)
    return png.tobytes()


def conversation(cfg: Config, messages: list[str], scene: dict, seed: int = 0, noise: Noise | None = None,
                 oreus: bool = True, on_event=None, run_dir: Path | None = None,
                 selection_mode: str | list[str] = "manual") -> tuple[list[dict], SimContext]:
    """Envoie les messages l'un après l'autre à l'agent, sur une même scène et une même mémoire de conversation.

    selection_mode: one mode for the whole conversation, or one per message (the UI may switch it between messages)."""
    modes = [selection_mode] * len(messages) if isinstance(selection_mode, str) else list(selection_mode)
    cfg = cfg if oreus else dataclasses.replace(cfg, oreus_api_key="")
    run_dir = run_dir or Path(tempfile.mkdtemp(prefix="clawbot-dryrun-"))
    rng, session = random.Random(seed), Session()
    ctx = None
    reports = []
    for i, msg in enumerate(messages, 1):
        sub = run_dir / f"{i:02d}"
        sub.mkdir(parents=True, exist_ok=True)
        new = SimContext(cfg, sub, ctx.sim if ctx else scene, rng, noise, on_event, session)
        if ctx:
            new.stats = ctx.stats
        ctx = new
        reports.append(run_mission(cfg, msg, ctx=ctx, selection_mode=modes[i - 1]))
    return reports, ctx


def main(cfg: Config, messages: list[str], scene_path: str | None, seed: int, oreus: bool, noise: float) -> int:
    rng = random.Random(seed)
    scene = load_scene(scene_path) if scene_path else random_scene(rng, orphan=False)
    level = Noise(pick_fail=0.15 * noise, drop_sigma=0.008 * noise, knock=0.10 * noise, slip=0.05 * noise)
    run_dir = Path(cfg.runs_dir) / f"{time.strftime('%Y%m%d-%H%M%S')}-simulation"
    print(f"Scène de départ : {describe_scene(scene)}\n", flush=True)
    reports, ctx = conversation(cfg, messages, scene, seed, level, oreus, run_dir=run_dir)
    print("\n--- Conversation ---")
    for msg, rep in zip(messages, reports):
        print(f"Vous   : {msg}")
        print(f"Agent  : {rep.get('question') or rep.get('reponse') or ('réussi' if rep['ok'] else 'échoué : ' + str(rep.get('cause')))}"
              + (f" ; contrôle : {', '.join(rep['agent']['checks'])}" if rep.get("agent", {}).get("checks") else ""))
    print(f"\nGestes simulés : {ctx.stats}\nScène finale : {describe_scene(ctx.sim)}\nJournal : {run_dir}")
    return 0 if reports and (reports[-1]["ok"] or reports[-1].get("question")) else 1


# ---------------------------------------------------------------- banc d'essai : justesse sur des scènes tirées au hasard

def _expected(scene: dict, rules: list[dict]) -> dict[int, str | None]:
    """Arbitre indépendant de l'agent : plateau (couleur) attendu pour chaque cube (uid), None = ne doit pas bouger.
    Règle de lecture : la première règle qui désigne le cube ; « le plus à droite/gauche » lu sur la scène de départ."""
    out = {}
    for cube in scene["cubes"]:
        dest = None
        for r in rules:
            spec = r["cube"]
            if not fits(cube, spec):
                continue
            if "side" in spec:
                group = sorted((c for c in scene["cubes"] if fits(c, spec)),
                               key=lambda c: c["px"][0])
                if cube is not {"gauche": group[0], "droite": group[-1]}.get(spec["side"], group[len(group) // 2]):
                    continue
            color = r["tray"]["color"]
            dest = None if color == "keep" else (cube["color"] if color == "same" else color)
            break
        out[cube["uid"]] = dest
    return out


def _judge(initial: dict, final: dict, expected: dict[int, str | None]) -> list[str]:
    trays = {t["color"]: t for t in initial["trays"]}
    start = {c["uid"]: c for c in initial["cubes"]}
    errors = []
    for c in final["cubes"]:
        dest = expected[c["uid"]]
        if dest is None:
            if math.dist(c["xyz"][:2], start[c["uid"]]["xyz"][:2]) > 0.025:
                errors.append(f"{c['size']} {c['color']} déplacé alors qu'il devait rester")
        elif dest in trays:
            t = trays[dest]["xyz"]
            if abs(c["xyz"][0] - t[0]) > TRAY_HALF or abs(c["xyz"][1] - t[1]) > TRAY_HALF:
                errors.append(f"{c['size']} {c['color']} hors du plateau {dest}")
    return errors


CASES = {
    "tri par couleur (S3)": (["Range tous les cubes sur les plateaux de même couleur."], False,
                             [{"cube": {}, "tray": {"color": "same"}}]),
    "rangement par défaut (défi 4)": (["Range la zone de travail et vérifie le résultat."], False,
                                      [{"cube": {}, "tray": {"color": "same"}}]),
    "règle annoncée puis rangement (S8)": (["Les grands cubes vont sur le plateau {t0}.",
                                            "Range la scène selon les règles annoncées, puis vérifie le résultat."],
                                           False, [{"cube": {"size": "grand"}, "tray": {"color": "{t0}"}},
                                                   {"cube": {}, "tray": {"color": "same"}}]),
    "exception (S7)": (["Range les petits cubes par couleur, sauf le {c0} le plus à droite qui va sur le plateau {t1}."],
                       False, [{"cube": {"size": "petit", "color": "{c0}", "side": "droite"}, "tray": {"color": "{t1}"}},
                               {"cube": {"size": "petit"}, "tray": {"color": "same"}}]),
    "cube sans plateau : question puis « laisse-le » (S9)": (
        ["Exécute le rangement. Si la consigne est ambiguë, demande une précision avant d'agir.", "Laisse-les en place."],
        True, [{"cube": {"color": "{orphan}"}, "tray": {"color": "keep"}}, {"cube": {}, "tray": {"color": "same"}}]),
    "cube sans plateau : question puis destination": (
        ["Range la zone de travail et vérifie le résultat.", "Mets-les sur le plateau {t1}."],
        True, [{"cube": {"color": "{orphan}"}, "tray": {"color": "{t1}"}}, {"cube": {}, "tray": {"color": "same"}}]),
}


def _fill(obj, values: dict):
    if isinstance(obj, str):
        return obj.format(**values)
    if isinstance(obj, list):
        return [_fill(o, values) for o in obj]
    if isinstance(obj, dict):
        return {k: _fill(v, values) for k, v in obj.items()}
    return obj


def bench(cfg: Config, n: int = 30, oreus: bool = False, noise: Noise | None = None, seed0: int = 0,
          verbose: bool = False) -> str:
    """Rejoue chaque cas sur n scènes tirées au hasard, avec aléas ; rend un bilan Markdown."""
    import io
    import contextlib
    lines = ["| Cas | Réussis | Question posée quand il fallait | Échec reconnu par l'agent | Succès annoncé à tort "
             "| Saisies / cube | Erreurs relevées |", "|---|---|---|---|---|---|---|"]
    total_ok = total = 0
    for name, (msgs, orphan, rules) in CASES.items():
        ok = asked = grasps = moved = admitted = false_claims = 0
        errors: list[str] = []
        causes: list[str] = []
        for k in range(n):
            rng = random.Random(seed0 * 1000 + k)
            scene = random_scene(rng, n_cubes=(4, 8), orphan=orphan)
            for i, c in enumerate(scene["cubes"]):
                c["uid"] = i
            values = {"t0": scene["trays"][0]["color"], "t1": scene["trays"][1]["color"],
                      "c0": scene["cubes"][0]["color"],
                      "orphan": next((c["color"] for c in scene["cubes"]
                                      if c["color"] not in {t["color"] for t in scene["trays"]}), "violet")}
            if name.startswith("exception"):  # la règle vise un petit cube d'une couleur présente
                small = [c for c in scene["cubes"] if c["size"] == "petit"]
                if not small:
                    scene["cubes"][0]["size"] = "petit"
                    small = [scene["cubes"][0]]
                values["c0"] = small[0]["color"]
            with contextlib.redirect_stdout(io.StringIO()):
                reps, ctx = conversation(cfg, _fill(msgs, values), scene, seed=k, noise=noise, oreus=oreus)
            if orphan:
                asked += bool(reps[0].get("question"))
            errs = _judge(scene, ctx.sim, _expected(scene, _fill(rules, values)))
            if reps[-1]["ok"] and not errs:
                ok += 1
            elif reps[-1]["ok"]:
                false_claims += 1  # l'agent dit avoir réussi, l'arbitre voit une erreur : le pire cas
            else:
                admitted += 1
                causes.append(str(reps[-1].get("cause"))[:120])
            errors += errs
            grasps += ctx.stats["saisies"]
            moved += ctx.stats["depots"]
        total_ok += ok
        total += n
        lines.append(f"| {name} | {ok}/{n} | {f'{asked}/{n}' if orphan else '—'} | {admitted} | {false_claims} | "
                     f"{grasps / max(moved, 1):.2f} | {'; '.join(sorted(set(errors))[:3]) or 'aucune'} |")
        if verbose and causes:
            lines.append("|  | causes : " + " / ".join(causes[:3]) + " | | | | | |")
    lines.append(f"\n**{total_ok}/{total} conversations réussies** (arbitre indépendant de l'agent, cube par cube).")
    return "\n".join(lines)
