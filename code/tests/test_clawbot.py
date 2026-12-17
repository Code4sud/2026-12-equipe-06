"""Tests hors ligne : lecture de consigne, sélection, calibration (sans la sandbox)."""
import numpy as np
import pytest

from clawbot.calibration import fit
from clawbot.challenges.manipulation import Ambiguity, parse, select


def test_parse_s1_s2_and_variants():
    assert parse("Dépose le cube bleu sur le plateau bleu.") == {
        "action": "place", "cube": {"color": "bleu"}, "tray": {"color": "bleu"}}
    assert parse("Dépose le grand cube jaune sur le plateau de droite.") == {
        "action": "place", "cube": {"color": "jaune", "size": "grand"}, "tray": {"side": "droite"}}
    assert parse("Mets le petit cube rouge dans le plateau de gauche") == {
        "action": "place", "cube": {"color": "rouge", "size": "petit"}, "tray": {"side": "gauche"}}
    assert parse("Prends le cube jaune")["action"] == "take"


def _o(kind, color, u, size=None):
    return {"id": f"{kind}-{color}-{u}", "color": color, "size": size, "px": [u, 0]}


def test_select_side_and_ambiguity():
    trays = [_o("t", "rouge", 100), _o("t", "bleu", 500), _o("t", "jaune", 900)]
    assert select(trays, {"side": "droite"}, "plateau")["color"] == "jaune"
    assert select(trays, {"side": "milieu"}, "plateau")["color"] == "bleu"
    cubes = [_o("c", "jaune", 100, "grand"), _o("c", "jaune", 300, "petit"), _o("c", "bleu", 500, "grand")]
    assert select(cubes, {"color": "jaune", "size": "grand"}, "cube")["px"][0] == 100
    with pytest.raises(Ambiguity):
        select(cubes, {"color": "jaune"}, "cube")
    with pytest.raises(Ambiguity):
        select(cubes, {"color": "vert"}, "cube")


def test_calibration_recovers_pinhole():
    f, cx, cy, H = 900.0, 640.0, 360.0, 1029.0  # caméra synthétique regardant vers le bas
    rng = np.random.default_rng(0)
    pts = np.column_stack([rng.uniform(0.1, 0.3, 10), rng.uniform(-0.15, 0.15, 10), rng.uniform(0, 0.15, 10)])
    obs = []
    for x, y, z in pts:
        d = H - z * 1000
        obs.append((cx - y * 1000 * f / d, cy - x * 1000 * f / d, d))
    cal = fit(obs, pts.tolist())
    assert cal.rms_m < 1e-6
    assert np.allclose(cal.to_robot(*obs[0]), pts[0], atol=1e-6)


def _tray(color, x, y, u, half=0.05):
    return {"id": f"plateau-{color}", "kind": "plateau", "color": color, "px": [u, 0], "xyz": [x, y, -0.018],
            "corners_xy": [[x - half, y - half], [x + half, y - half], [x + half, y + half], [x - half, y + half]]}


def _cube(color, size, x, y, u=0):
    return {"id": f"cube-{color}", "kind": "cube", "color": color, "size": size, "px": [u, 0], "xyz": [x, y, 0.005]}


def test_evaluate_against_expected_result():
    from clawbot.run import evaluate
    trays = [_tray("rouge", 0.2, 0.15, 100), _tray("bleu", 0.2, -0.15, 900)]
    initial = {"trays": trays, "cubes": [_cube("jaune", "grand", 0.3, 0.0), _cube("rouge", "petit", 0.1, 0.0)]}
    attendu = {"cube": {"color": "jaune", "size": "grand"}, "tray": {"side": "droite"}}
    ok = {"trays": trays, "cubes": [_cube("jaune", "grand", 0.21, -0.14), _cube("rouge", "petit", 0.1, 0.0)]}
    r = evaluate(attendu, initial, ok)
    assert r["ok"] and r["plateau_attendu"] == "plateau-bleu" and r["ecart_centre_plateau_m"] < 0.02
    wrong_tray = {"trays": trays, "cubes": [_cube("jaune", "grand", 0.2, 0.15), _cube("rouge", "petit", 0.1, 0.0)]}
    assert not evaluate(attendu, initial, wrong_tray)["ok"]
    knocked = {"trays": trays, "cubes": [_cube("jaune", "grand", 0.21, -0.14), _cube("rouge", "petit", 0.15, 0.05)]}
    r = evaluate(attendu, initial, knocked)
    assert not r["ok"] and r["autres_cubes_deplaces"] == ["cube-rouge"]


def test_calibration_extrapolates_beyond_measured_zone():
    # caméra un peu inclinée, mesures bruitées dans une petite zone : le bord de la table doit rester juste
    f, cx, cy = 920.0, 640.0, 360.0
    a = np.radians(3)
    R = np.array([[0, -1, 0], [-np.cos(a), 0, np.sin(a)], [-np.sin(a), 0, -np.cos(a)]])  # robot -> caméra
    C = np.array([0.25, 0.0, 0.99])
    rng = np.random.default_rng(1)

    def project(p):
        x, y, z = R @ (np.asarray(p) - C) * 1000
        return cx + f * x / z, cy + f * y / z, z

    pts = [(x, y, z) for z in (0.05, 0.12) for x in (0.13, 0.22, 0.30) for y in (-0.12, 0.0, 0.12)]
    obs = [tuple(np.array(project(p)) + rng.normal(0, [2, 2, 3])) for p in pts]
    cal = fit(obs, pts)
    for far in [(0.40, -0.25, -0.02), (0.37, 0.25, 0.0), (0.08, -0.3, 0.0)]:
        assert np.linalg.norm(np.array(cal.to_robot(*project(far))) - far) < 0.0035  # le modèle libre à 12 coefficients dépasse 4,5 mm ici


def test_control_failed_but_arrived_is_accepted():
    from clawbot.robot import MotionError, Robot
    rb = Robot(api=None, log=lambda *a: None)
    target = {"shoulder_pan": 100.0, "shoulder_lift": -86.0, "elbow_flex": 38.7, "wrist_flex": 62.6, "wrist_roll": 0.0}
    r = {"success": False, "status": "execution_failed", "error": "CONTROL_FAILED",
         "final_joints_deg": {**target, "shoulder_pan": 99.7, "shoulder_lift": -85.5, "wrist_flex": 62.25}}
    rb._check(r, "park", target)  # arrivé : pas d'erreur
    with pytest.raises(MotionError):
        rb._check({**r, "final_joints_deg": {**r["final_joints_deg"], "shoulder_pan": 90.0}}, "park", target)
    with pytest.raises(MotionError):
        rb._check({**r, "error": "START_STATE_IN_COLLISION"}, "park", target)


def test_from_llm_validates_oreus_answer():
    from clawbot.challenges.manipulation import from_llm
    assert from_llm({"action": "place", "cube": {"color": "jaune", "size": "grand"}, "tray": {"side": "droite"}}) == \
        {"action": "place", "cube": {"color": "jaune", "size": "grand"}, "tray": {"side": "droite"}}
    assert from_llm({"action": "take", "cube": {"color": "rouge", "side": None}}) == {"action": "take", "cube": {"color": "rouge"}}
    with pytest.raises(Ambiguity):
        from_llm({"question": "Sur quel plateau ?"})
    for bad in ({"action": "place", "cube": {"color": "violet"}, "tray": {}},   # couleur que la perception ignore
                {"action": "place", "cube": {"color": "bleu"}},                 # plateau manquant
                {"action": "fly", "cube": {}},
                {"action": "place", "cube": {}, "tray": {"size": "grand"}}):     # un plateau n'a pas de taille
        with pytest.raises(ValueError):
            from_llm(bad)


def test_api_waits_out_network_outage(monkeypatch, tmp_path):
    import requests
    from clawbot import api as api_mod
    monkeypatch.setattr(api_mod.time, "sleep", lambda s: None)
    client = api_mod.RobotAPI("http://x", net_patience=1e9)
    calls = {"n": 0}

    class Ok:
        status_code, ok, text = 200, True, "{}"
        def json(self): return {"ok": 1}

    def fake(*a, **k):
        calls["n"] += 1
        if calls["n"] <= 5:  # plus de coupures que d'essais autorisés : la patience doit les absorber
            raise requests.ConnectionError("coupure")
        return Ok()
    monkeypatch.setattr(client.http, "request", fake)
    assert client._call("POST", "/move/gripper", {"gripper": 10}, retries=0) == {"ok": 1}
    calls["n"] = 0
    with pytest.raises(api_mod.APIError):  # sans patience : échec immédiat (sonde d'état)
        client._call("GET", "/state/robot", retries=0, patience=0)


def test_server_streams_reasoning_then_result(monkeypatch, tmp_path):
    import asyncio
    import json as _json
    from fastapi import HTTPException
    import clawbot.run as run_mod
    from clawbot.config import Config
    from clawbot.server import RunRequest, ScenarioRequest, create_app

    def fake_mission(cfg, consigne, sid=None, seed=None, on_event=None):
        on_event({"t": 1.0, "kind": "raisonnement", "msg": "Je replie le bras."})
        on_event({"t": 2.0, "kind": "erreur", "msg": "Traceback (most recent call last):\n  ...\nAPIError: coupure"})
        return {"ok": True, "consigne": consigne, "scenario": sid, "verification": {"ecart_centre_plateau_m": 0.0123}}
    monkeypatch.setattr(run_mod, "run_mission", fake_mission)
    app = create_app(Config(runs_dir=str(tmp_path)))
    route = {r.path: r.endpoint for r in app.routes if hasattr(r, "endpoint")}

    async def body(resp):
        return "".join([c if isinstance(c, str) else c.decode() async for c in resp.body_iterator])
    resp = route["/run"](RunRequest(instruction="Dépose le cube bleu sur le plateau bleu."))
    lines = [_json.loads(l) for l in asyncio.run(body(resp)).splitlines()]
    assert [l["type"] for l in lines] == ["log", "log", "result"]
    assert lines[0]["entry"] == {"ts": 1.0, "event": "reasoning", "detail": "Je replie le bras."}
    assert lines[1]["entry"]["detail"] == "APIError: coupure"  # seule la dernière ligne de la trace
    assert lines[2]["ok"] and "1.2 cm" in lines[2]["verification"]
    with pytest.raises(HTTPException):
        route["/scenario"](ScenarioRequest(scenario="S9"))
    with pytest.raises(HTTPException):  # les relais n'acceptent qu'une adresse http(s)
        route["/camera/{name}"]("top", "file:///etc/passwd")
    with pytest.raises(HTTPException):
        route["/camera/{name}"]("../state", "http://sandbox")


def test_move_rejected_by_transient_500_is_resent(monkeypatch):
    from clawbot import robot as robot_mod
    from clawbot.api import APIError, JOINTS
    monkeypatch.setattr(robot_mod.time, "sleep", lambda s: None)
    calls = {"n": 0}

    class FakeAPI:
        def move_joints(self, **body):
            calls["n"] += 1
            if calls["n"] <= 3:  # plus de refus qu'un seul renvoi n'en absorbait
                raise APIError("POST /move/joints/manipulator -> 500: Internal Server Error")
            return {"sucess": True}

        def state(self):
            raise APIError("GET /state/robot -> 500")

    rb = robot_mod.Robot(FakeAPI(), log=lambda m: None)
    rb.joints_known = {j: 0.0 for j in JOINTS}
    monkeypatch.setattr(rb, "_check", lambda *a: None)
    monkeypatch.setattr(rb, "wait_settled", lambda: None)
    rb.joints(**{j: 1.0 for j in JOINTS})
    assert calls["n"] == 4
