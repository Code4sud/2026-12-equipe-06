"""Tests hors ligne : lecture de consigne, sélection, calibration (sans la sandbox)."""
import numpy as np
import pytest

from clawbot.calibration import fit
from clawbot.challenges.manipulation import Ambiguity, parse, select


def test_parse_s1_s2_and_variants():
    assert parse("Dépose le cube bleu sur le plateau bleu.") == {
        "action": "place", "cube": {"color": "bleu", "shape": "cube"}, "tray": {"color": "bleu"}}
    assert parse("Dépose le grand cube jaune sur le plateau de droite.") == {
        "action": "place", "cube": {"color": "jaune", "size": "grand", "shape": "cube"}, "tray": {"side": "droite"}}
    assert parse("Mets le petit cube rouge dans le plateau de gauche") == {
        "action": "place", "cube": {"color": "rouge", "size": "petit", "shape": "cube"}, "tray": {"side": "gauche"}}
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
    monkeypatch.setattr(client, "sleep", lambda s: None)  # attentes interruptibles (jeton d'annulation)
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
    from clawbot.server import RunRequest, create_app

    def fake_mission(cfg, consigne, sid=None, seed=None, on_event=None, **kw):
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
    # chaque mission annonce d'abord son identifiant et son état (arrêt : POST /runs/{run_id}/cancel)
    assert [(l["type"], l["status"]) for l in lines if l["type"] == "status"] == [("status", "pending"), ("status", "running")]
    assert lines[-1]["status"] == "completed" and lines[-1]["run_id"] == lines[0]["run_id"]
    lines = [l for l in lines if l["type"] != "status"]
    assert [l["type"] for l in lines] == ["log", "log", "result"]
    assert lines[0]["entry"] == {"ts": 1.0, "event": "reasoning", "detail": "Je replie le bras."}
    assert lines[1]["entry"]["detail"] == "APIError: coupure"  # seule la dernière ligne de la trace
    assert lines[2]["ok"] and "1.2 cm" in lines[2]["verification"]
    with pytest.raises(HTTPException):
        route["/run"](RunRequest(instruction="x", scenario="S99"))
    # commandes : caméra sans mission, scénario = chargement sans consigne
    # display commands: no mission, the request goes to the UI, which applies it and confirms what changed
    def shown(text):
        lines = [_json.loads(l) for l in asyncio.run(body(route["/run"](RunRequest(instruction=text)))).splitlines()]
        assert lines[-1]["ok"] and lines[-1]["question"] is None
        return lines[-1]
    assert shown("Masque la caméra pince")["ui"] == {"feeds": {"names": ["gripper"], "show": False}}
    assert shown("Affiche les caméras et les statistiques")["ui"] == {"cameras": True, "stats": True}
    assert shown("Hide the stats panel")["ui"] == {"stats": False}
    last = shown("Affiche uniquement le chatbot")
    assert last["ui"] == {"cameras": False, "stats": False} and "caméras masquées" in last["verification"]
    lines = [_json.loads(l) for l in asyncio.run(body(route["/run"](RunRequest(instruction="Charge le scénario S3")))).splitlines()]
    assert "Scénario S3 chargé" in lines[-1]["verification"]
    lines = [_json.loads(l) for l in asyncio.run(body(route["/run"](RunRequest(instruction="Charge le scénario S5")))).splitlines()]
    assert "Scénario S5 chargé" in lines[-1]["verification"]  # chargeable même sans attendu évalué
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


# ---------------------------------------------------------------- v2 : synonymes et tri multi-objets

def test_synonyms_map_to_known_words():
    from clawbot.challenges import parse as parse_any
    assert parse_any("Pose la grosse boîte azur sur la plateforme de droite") == {
        "action": "place", "cube": {"size": "grand", "color": "bleu", "shape": "cube"}, "tray": {"side": "droite"}}
    assert parse_any("Mets le bloc doré dans le bac bleu") == {
        "action": "place", "cube": {"color": "jaune", "shape": "cube"}, "tray": {"color": "bleu"}}


def test_sort_instructions_and_variants():
    from clawbot.challenges import parse as parse_any
    by_color = [{"cube": {"shape": "cube"}, "tray": {"color": "same"}}]
    for t in ("Range tous les cubes sur les plateaux de même couleur.", "Range les cubes selon leur couleur.",
              "Trie les boîtes par couleur", "Mets chaque bloc sur la plateforme de sa couleur"):
        assert parse_any(t) == {"action": "sort", "rules": by_color}, t
    s4 = {"action": "sort", "rules": [{"cube": {"size": "grand", "shape": "cube"}, "tray": {"color": "rouge"}},
                                      {"cube": {"size": "petit", "shape": "cube"}, "tray": {"color": "bleu"}}]}
    assert parse_any("Mets les grands cubes sur le plateau rouge et les petits sur le bleu.") == s4
    assert parse_any("Mets les grosses boîtes dans le bac rouge et les mini dans la plateforme bleue") == s4
    assert parse_any("Range les petites boîtes selon leur couleur")["rules"] == [
        {"cube": {"size": "petit", "shape": "cube"}, "tray": {"color": "same"}}]
    assert parse_any("Dépose le cube bleu sur le plateau bleu.")["action"] == "place"  # un seul cube : manipulation
    with pytest.raises(Ambiguity):
        parse_any("Range les cubes")


def _scube(color, size, x, y, u):
    return {"kind": "cube", "id": f"cube-{color}-{u}", "color": color, "size": size, "xyz": [x, y, 0.02], "px": [u, 0]}


def _stray(color, x, y, u):
    h = 0.055
    return {"kind": "tray", "id": f"plateau-{color}-{u}", "color": color, "xyz": [x, y, 0.005], "px": [u, 0], "angle_deg": 0,
            "corners_xy": [[x - h, y - h], [x + h, y - h], [x + h, y + h], [x - h, y + h]]}


def test_sort_assign_evaluate_and_slots():
    from clawbot.challenges import tri
    trays = [_stray("bleu", 0.10, 0.26, 100), _stray("rouge", 0.24, 0.10, 300), _stray("jaune", 0.24, -0.11, 500)]
    cubes = [_scube("bleu", "petit", 0.20, 0.0, 200), _scube("rouge", "grand", 0.15, -0.05, 250),
             _scube("vert", "petit", 0.18, 0.05, 260), _scube("jaune", "petit", 0.24, -0.11, 500)]  # jaune déjà rangé
    scene = {"cubes": cubes, "trays": trays}
    rules = [{"cube": {}, "tray": {"color": "same"}}]
    todo, left = tri.assign(scene, rules)
    assert sorted((c["color"], t["color"]) for c, t in todo) == [("bleu", "bleu"), ("rouge", "rouge")]
    assert [c["color"] for c, _ in left] == ["vert"]  # pas de plateau vert
    # première règle satisfaite : l'exception passe avant la règle générale
    todo, _ = tri.assign(scene, [{"cube": {"color": "bleu"}, "tray": {"color": "jaune"}}] + rules)
    assert ("bleu", "jaune") in [(c["color"], t["color"]) for c, t in todo]

    final = {"trays": trays, "cubes": [_scube("bleu", "petit", 0.08, 0.24, 90), _scube("rouge", "grand", 0.24, 0.10, 300),
                                       cubes[2], cubes[3]]}
    assert tri.evaluate({"rules": rules}, scene, final)["ok"]
    assert not tri.evaluate({"rules": rules}, scene, {"trays": trays, "cubes": cubes})["ok"]

    # emplacements : dans le plateau, avec la marge au bord, loin du cube déjà posé
    slots = tri.tray_slots(trays[0])
    assert len(slots) == 5 and all(tri.point_in_tray(s, trays[0], margin=-0.02) for s in slots)
    first = tri.choose_slot(trays[0], [], expected=2)
    occupant = {"xyz": [first[0], first[1], 0.02]}
    second = tri.choose_slot(trays[0], [occupant], expected=2)
    assert ((second[0] - first[0]) ** 2 + (second[1] - first[1]) ** 2) ** 0.5 > 0.06


def test_from_llm_sort_rules():
    from clawbot.challenges import from_llm as from_any
    assert from_any({"action": "sort", "rules": [{"cube": {"size": "grand", "color": None}, "tray": {"color": "rouge"}}]}) == \
        {"action": "sort", "rules": [{"cube": {"size": "grand"}, "tray": {"color": "rouge"}}]}
    assert from_any({"action": "sort", "rules": [{"cube": {}, "tray": {"color": "same"}}]})["rules"][0]["tray"] == {"color": "same"}
    for bad in ({"action": "sort", "rules": []}, {"action": "sort", "rules": [{"cube": {"color": "violet"}, "tray": {"color": "same"}}]},
                {"action": "sort", "rules": [{"cube": {}, "tray": {"size": "grand"}}]}, {"action": "dance"}):
        with pytest.raises(ValueError):
            from_any(bad)
    with pytest.raises(Ambiguity):
        from_any({"question": "Par couleur ou par taille ?"})


def test_relay_fetches_once_for_many_clients(monkeypatch):
    import threading
    from clawbot import server

    calls = []

    class R:
        content, headers, status_code = b"png", {"content-type": "image/png"}, 200

        def raise_for_status(self):
            pass

    def fake_get(url, timeout, **kw):
        assert kw == {"allow_redirects": False}  # a redirect is never followed by the relays
        calls.append(url)
        import time as _t
        _t.sleep(0.05)
        return R()
    monkeypatch.setattr(server.requests, "get", fake_get)
    relay = server.Relay(max_age=5)
    out = []
    threads = [threading.Thread(target=lambda: out.append(relay.get("http://sb/image/top/rgb").body)) for _ in range(8)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert out == [b"png"] * 8 and len(calls) == 1  # 8 clients simultanés, une seule lecture de la sandbox


def test_agent_commands():
    from clawbot.commands import parse
    sc = ["S1", "S2", "S3", "S4"]
    assert parse("Charge le scénario S3", sc) == {"cmd": "scenario", "id": "S3"}
    assert parse("Passe au scénario 2", sc) == {"cmd": "scenario", "id": "S2"}
    assert parse("Recharge le scénario", sc, current="S1") == {"cmd": "scenario", "id": "S1"}
    assert parse("Charge le scénario 9", sc)["cmd"] == "question"
    def d(cameras=None, stats=None, feeds=None):
        return {"cmd": "display", "cameras": cameras, "stats": stats, "feeds": feeds}
    assert parse("Affiche la caméra top", sc) == d(feeds={"names": ["top"], "show": True})
    assert parse("Cache le flux de profondeur", sc) == d(feeds={"names": ["depth"], "show": False})
    assert parse("Masque toutes les caméras", sc) == d(cameras=False)
    assert parse("Affiche toutes les caméras", sc) == d(cameras=True, feeds={"names": ["all"], "show": True})
    assert parse("Masque la caméra pince", sc) == d(feeds={"names": ["gripper"], "show": False})
    assert parse("Hide the camera", sc) == d(cameras=False)
    # statistics, in French and English, told apart from the cameras
    for show in ("Affiche les statistiques", "Montre-moi les stats", "Réaffiche la télémétrie", "Show the statistics.",
                 "Display the stats.", "Show the stats panel.", "Show me the stats again.", "Réaffiche les statistiques."):
        assert parse(show, sc) == d(stats=True), show
    for hide in ("Masque les statistiques", "Ferme le panneau des stats", "Hide the statistics.",
                 "Hide the stats panel.", "Close the stats", "Cache les statistiques.", "Cache également les statistiques"):
        assert parse(hide, sc) == d(stats=False), hide
    # the requests of the layout spec, several elements at once included
    expected = {
        "Affiche les caméras.": d(cameras=True),
        "Réaffiche les caméras.": d(cameras=True),
        "Je veux voir les caméras": d(cameras=True),
        "Masque les caméras.": d(cameras=False),
        "Affiche les caméras et les statistiques.": d(cameras=True, stats=True),
        "Show the cameras and the stats": d(cameras=True, stats=True),
        "Masque les caméras et les statistiques.": d(cameras=False, stats=False),
        "Affiche les caméras sans les statistiques": d(cameras=True, stats=False),
        "Affiche uniquement le chatbot.": d(cameras=False, stats=False),
        "Cache tout sauf le chatbot.": d(cameras=False, stats=False),
        "Show only the chat": d(cameras=False, stats=False),
        "Réaffiche tout.": d(cameras=True, stats=True),
        "Masque tout": d(cameras=False, stats=False),
        "Affiche la caméra pince et masque les stats": d(stats=False, feeds={"names": ["gripper"], "show": True}),
    }
    for text, cmd in expected.items():
        assert parse(text, sc) == cmd, text
    assert parse("les statistiques", sc) is None  # no verb: not a display command
    for mission in ("Enlève tout de la table", "Retire le cube de la pince", "Range tout"):
        assert parse(mission, sc) is None, mission
    for mission in ("Dépose le cube bleu sur le plateau bleu.", "Range les cubes selon leur couleur.",
                    "Mets les grands cubes sur le plateau rouge et les petits sur le bleu."):
        assert parse(mission, sc) is None


def test_missions_queue_while_camera_and_rules_answer_at_once(monkeypatch, tmp_path):
    """Deux missions envoyées d'un coup passent l'une après l'autre ; caméras et règles répondent sans attendre."""
    import asyncio
    import json as _json
    import threading
    import time as _t
    import clawbot.run as run_mod
    from clawbot.config import Config
    from clawbot.server import RunRequest, create_app

    gate, order = threading.Event(), []

    def slow_mission(cfg, consigne, sid=None, seed=None, on_event=None, session=None, **kw):
        order.append(("début", consigne))
        if consigne == "Range la zone de travail":
            gate.wait(5)
        order.append(("fin", consigne))
        return {"ok": True, "consigne": consigne, "scenario": sid, "agent": {"moved": 0}}
    monkeypatch.setattr(run_mod, "run_mission", slow_mission)
    app = create_app(Config(runs_dir=str(tmp_path)))
    route = {r.path: r.endpoint for r in app.routes if hasattr(r, "endpoint")}

    async def body(resp):
        return [_json.loads(l) for l in "".join([c if isinstance(c, str) else c.decode()
                                                 async for c in resp.body_iterator]).splitlines()]
    first = route["/run"](RunRequest(instruction="Range la zone de travail"))
    _t.sleep(0.2)  # la première mission occupe le bras
    second = route["/run"](RunRequest(instruction="Range les cubes selon leur couleur."))
    cam = asyncio.run(body(route["/run"](RunRequest(instruction="Masque la caméra pince"))))
    rule = asyncio.run(body(route["/run"](RunRequest(instruction="Les grands cubes vont sur le plateau rouge."))))
    assert cam[-1]["ui"]["feeds"]["show"] is False and "noté" in rule[-1]["verification"]  # immédiats, bras occupé
    assert order == [("début", "Range la zone de travail")]  # la seconde mission attend
    gate.set()
    lines2 = [l for l in asyncio.run(body(second)) if l["type"] != "status"]
    asyncio.run(body(first))
    assert lines2[0]["entry"]["event"] == "queue" and "1 mission" in lines2[0]["entry"]["detail"]
    assert [o[0] for o in order] == ["début", "fin", "début", "fin"]  # l'une après l'autre, dans l'ordre


# ---------------------------------------------------------------- défi 4 : autonomie, en simulation (sans le bras)

def _sim_cfg(tmp_path):
    from clawbot.config import Config
    return Config(runs_dir=str(tmp_path), oreus_api_key="")


def test_challenge4_parse():
    from clawbot.challenges import parse as parse_any
    for t in ("Range la zone de travail et vérifie le résultat.", "Range la scène selon les règles annoncées, puis vérifie le résultat.",
              "Exécute le rangement. Si la consigne est ambiguë, demande une précision avant d'agir.", "Remets tout en ordre"):
        assert parse_any(t) == {"action": "tidy"}, t
    assert parse_any("Les grands cubes vont sur le plateau rouge.") == {
        "action": "announce", "rules": [{"cube": {"size": "grand", "shape": "cube"}, "tray": {"color": "rouge"}}]}
    assert parse_any("Oublie les règles")["action"] == "forget"
    assert parse_any("C'est quoi les règles ?")["action"] == "rules"
    assert parse_any("Range les petits cubes par couleur, sauf le bleu le plus à droite qui va sur le plateau jaune.")["rules"][0] == \
        {"cube": {"size": "petit", "shape": "cube", "color": "bleu", "side": "droite"}, "tray": {"color": "jaune"}}


def test_challenge4_conversation_rule_question_answer(tmp_path):
    """Règle annoncée -> rangement -> question (cube sans plateau) -> réponse -> rangement vérifié."""
    import random
    from clawbot import dryrun
    scene = dryrun.random_scene(random.Random(4), n_cubes=(5, 6), orphan=True)
    t0, t1 = scene["trays"][0]["color"], scene["trays"][1]["color"]
    msgs = [f"Les grands cubes vont sur le plateau {t0}.", "Range la zone de travail et vérifie le résultat.",
            f"Mets-les sur le plateau {t1}."]
    reps, ctx = dryrun.conversation(_sim_cfg(tmp_path), msgs[:2], scene, seed=4, oreus=False, run_dir=tmp_path / "a")
    assert "noté" in reps[0]["reponse"]
    assert reps[1]["question"] and ctx.stats["saisies"] == 0  # la question vient AVANT d'agir
    reps, ctx = dryrun.conversation(_sim_cfg(tmp_path), msgs, scene, seed=4, oreus=False, run_dir=tmp_path / "b")
    assert reps[2]["ok"] and reps[2]["agent"]["checks"] and ctx.stats["depots"] > 0


def test_challenge4_bench_no_false_success(tmp_path):
    """Sur des scènes tirées au hasard et avec des aléas, l'agent range tout ou reconnaît son échec, jamais l'inverse."""
    from clawbot import dryrun
    report = dryrun.bench(_sim_cfg(tmp_path), n=4, oreus=False, noise=dryrun.Noise(0.3, 0.016, 0.2, 0.1))
    rows = [l.split("|") for l in report.splitlines() if l.startswith("| ") and "/" in l.split("|")[2]]
    assert rows and all(r[5].strip() == "0" for r in rows)  # colonne « succès annoncé à tort »


def test_cube_slipping_in_transport_is_caught_by_gripper_camera(tmp_path):
    """Le cube glisse à chaque transport : l'agent ne lâche rien, ne se déclare pas réussi et dit pourquoi."""
    import random
    from clawbot import dryrun
    scene = dryrun.random_scene(random.Random(2))
    cube, tray = scene["cubes"][0], scene["trays"][0]
    msg = f"Dépose le {cube['size']} cube {cube['color']} sur le plateau {tray['color']}."
    reps, ctx = dryrun.conversation(_sim_cfg(tmp_path), [msg], scene, seed=2, oreus=False, run_dir=tmp_path / "a",
                                    noise=dryrun.Noise(0, 0, 0, slip=1.0))
    assert not reps[-1]["ok"] and "glissé" in reps[-1]["cause"] and ctx.stats["depots"] == 0
    reps, ctx = dryrun.conversation(_sim_cfg(tmp_path), [msg], scene, seed=2, oreus=False, run_dir=tmp_path / "b",
                                    noise=dryrun.Noise(0, 0, 0, slip=0.0))
    assert reps[-1]["ok"] and ctx.stats["depots"] == 1


def test_real_arm_pick_and_drop_check_gripper_camera():
    """Code du vrai bras (pas la simulation) : contrôle pince après levée, puis au-dessus du plateau avant d'ouvrir."""
    from types import SimpleNamespace
    import numpy as np
    from clawbot.challenges import manipulation
    from clawbot.config import Config
    calls = []
    rb = SimpleNamespace(plan=lambda x, y, z, yaw: ({"x": x}, np.eye(3)), go=lambda q, label: calls.append(label),
                         gripper=lambda a: calls.append(f"pince {a}") or 17.5)
    frac = iter([0.30, 0.05])  # cube vu après la levée, plus vu au-dessus du plateau
    ctx = SimpleNamespace(cfg=Config(), robot=rb, log=lambda *a, **k: None, think=lambda t: None,
                          held_fraction=lambda color, label: next(frac), gripper_angle=lambda: 1.0)
    cube = {"color": "bleu", "size": "petit", "xyz": [0.25, 0.0, 0.02], "yaw_img_deg": 0}
    tray = {"xyz": [0.2, 0.15, 0.0], "angle_deg": 0}
    held, angle, cause = manipulation.pick(ctx, cube)
    assert held is cube and angle == 17.5 and calls[-1] == "cube levé :"
    calls.clear()
    assert manipulation.drop(ctx, cube, tray) is False
    assert calls == ["au-dessus du plateau :"]  # ni descente ni ouverture : le cube a glissé


# ---------------------------------------------------------------- boules (sphères) et cubes

def test_shape_detected_from_top_view():
    """Vu de dessus, une boule remplit son cercle circonscrit, un cube non (mesuré sur la sandbox : 1,00 contre 0,67)."""
    import cv2
    from clawbot.perception import detect
    rgb = np.full((300, 400, 3), 128, np.uint8)
    depth = np.full((300, 400), 1000, np.uint16)
    cv2.circle(rgb, (100, 150), 14, (0, 0, 220), -1)
    cv2.circle(depth, (100, 150), 14, 975, -1)
    cv2.rectangle(rgb, (250, 135), (278, 163), (0, 0, 220), -1)
    cv2.rectangle(depth, (250, 135), (278, 163), 975, -1)
    cubes = detect(rgb, depth, None)["cubes"]
    assert [(c["id"], c["shape"]) for c in cubes] == [("boule-rouge-0", "boule"), ("cube-rouge-1", "cube")]


def test_shape_in_instructions_and_sorting():
    from clawbot.challenges import parse as parse_any
    from clawbot.challenges.tri import assign
    assert parse_any("Range les boules rouges sur le plateau rouge")["rules"] == [
        {"cube": {"color": "rouge", "shape": "boule"}, "tray": {"color": "rouge"}}]
    assert parse_any("Mets la sphère jaune dans le bac bleu")["cube"] == {"color": "jaune", "shape": "boule"}
    assert parse_any("Mets les grosses balles dans le bac rouge et les petites dans le bleu")["rules"][1]["cube"] == \
        {"size": "petit", "shape": "boule"}
    assert "shape" not in parse_any("Range les objets rouges sur le plateau rouge")["rules"][0]["cube"]
    red_tray = _tray("rouge", 0.30, 0.0, 600)
    boule = {**_scube("rouge", "petit", 0.15, 0.05, 100), "shape": "boule", "id": "boule-rouge-100"}
    cube = {**_scube("rouge", "petit", 0.15, -0.05, 300), "shape": "cube"}
    scene = {"cubes": [boule, cube], "trays": [red_tray]}
    for words, moved in (("boules", ["boule-rouge-100"]), ("cubes", ["cube-rouge-300"]), ("objets", ["boule-rouge-100", "cube-rouge-300"])):
        todo, _ = assign(scene, parse_any(f"Range les {words} rouges sur le plateau rouge")["rules"])
        assert sorted(c["id"] for c, _ in todo) == moved, words


def test_sort_with_no_matching_object_asks_instead_of_succeeding():
    """Constaté sur la sandbox : « range les boules rouges » sans boule rouge en vue concluait « réussi »."""
    from types import SimpleNamespace
    from clawbot.challenges.manipulation import NotFound
    from clawbot.challenges.tri import solve
    ctx = SimpleNamespace(log=lambda *a, **k: None, think=lambda m: None)
    scene = {"cubes": [{**_scube("rouge", "petit", 0.15, 0.05, 100), "shape": "cube"}],
             "trays": [_tray("rouge", 0.30, 0.0, 600)]}
    with pytest.raises(NotFound):
        solve(ctx, {"rules": [{"cube": {"color": "rouge", "shape": "boule"}, "tray": {"color": "rouge"}}]}, scene)


def test_ambiguous_object_offers_clickable_choices(tmp_path):
    """Deux cubes de la même couleur : l'agent demande lequel et propose un choix par cube ; cliquer un choix
    (son libellé renvoyé tel quel) reprend la consigne avec cet objet."""
    import random
    from collections import Counter
    from clawbot import dryrun
    for seed in range(50):  # une scène avec au moins deux cubes de la même couleur
        scene = dryrun.random_scene(random.Random(seed), n_cubes=(5, 6))
        color, n = Counter(c["color"] for c in scene["cubes"]).most_common(1)[0]
        if n >= 2:
            break
    msg = f"Dépose le cube {color} sur le plateau {scene['trays'][0]['color']}."
    reps, _ = dryrun.conversation(_sim_cfg(tmp_path), [msg], scene, oreus=False, run_dir=tmp_path / "a")
    choices = reps[0]["choices"]
    assert reps[0]["question"] and len(choices) == n and all(color in c for c in choices)
    reps, ctx = dryrun.conversation(_sim_cfg(tmp_path), [msg, choices[-1]], scene, oreus=False, run_dir=tmp_path / "b")
    assert reps[1]["ok"] and ctx.stats["depots"] == 1


def test_options_name_each_candidate_alone():
    from clawbot.challenges.manipulation import fits, options, select
    objs = [{"color": "rouge", "size": "grand", "px": [10, 0]}, {"color": "rouge", "size": "petit", "px": [20, 0]},
            {"color": "rouge", "size": "petit", "px": [30, 0]}, {"color": "bleu", "size": "petit", "px": [40, 0]}]
    opts = options([o for o in objs if fits(o, {"color": "rouge"})], objs, "cube")
    assert opts == [{"color": "rouge", "size": "grand"}, {"color": "rouge", "size": "petit", "side": "gauche"},
                    {"color": "rouge", "size": "petit", "side": "droite"}]
    assert [select(objs, o, "cube") for o in opts] == objs[:3]


def test_unknown_object_asks_which_one_after_looking(tmp_path):
    """« Prends le stylo » : l'agent ne sait pas ce qu'est un stylo ; il regarde la table, demande lequel en proposant
    les objets vus, sans rien saisir, puis accepte un clic ou une précision spatiale tapée (« celui de gauche »)."""
    import random
    from clawbot import dryrun
    scene = dryrun.random_scene(random.Random(3), n_cubes=(4, 5))
    tray = scene["trays"][0]["color"]
    msg = f"Dépose le stylo sur le plateau {tray}."
    reps, ctx = dryrun.conversation(_sim_cfg(tmp_path), [msg], scene, oreus=False, run_dir=tmp_path / "a")
    assert "stylo" in reps[0]["question"] and len(reps[0]["choices"]) >= 2 and ctx.stats["saisies"] == 0
    reps, ctx = dryrun.conversation(_sim_cfg(tmp_path), [msg, reps[0]["choices"][0]], scene, oreus=False,
                                    run_dir=tmp_path / "b")
    assert reps[1]["ok"] and ctx.stats["depots"] == 1
    reps, ctx = dryrun.conversation(_sim_cfg(tmp_path), [msg, "celui le plus à gauche"], scene, oreus=False,
                                    run_dir=tmp_path / "c")
    assert reps[1]["ok"] and ctx.stats["depots"] == 1


def test_unknown_object_parse_and_typed_answer():
    from clawbot.challenges import parse
    from clawbot.challenges.manipulation import Ambiguity, precise
    assert parse("Dépose la grosse pyramide rouge sur le plateau bleu")["cube"] == \
        {"size": "grand", "color": "rouge", "unknown": "pyramide"}
    with pytest.raises(Ambiguity):
        parse("Bonjour")  # sans verbe de saisie : pas une consigne, pas de bras
    goal = {"action": "place", "cube": {"unknown": "stylo"}, "tray": {"color": "bleu"}}
    assert precise(goal, "cube", "celui de gauche")["cube"] == {"side": "gauche"}
    assert precise(goal, "cube", "Prends le cube bleu") is None  # nouvelle consigne, pas une réponse


def test_action_plan_is_listed_then_checked(tmp_path):
    """Tri multi-objets : le plan d'action liste saisir/déplacer/poser par cube, puis tout est coché à la fin."""
    import random
    from clawbot import dryrun
    scene = dryrun.random_scene(random.Random(4), n_cubes=(3, 4))
    events = []
    reps, _ = dryrun.conversation(_sim_cfg(tmp_path), ["Range les cubes sur les plateaux de même couleur."], scene,
                                  seed=4, noise=dryrun.Noise(0, 0, 0, 0), oreus=False, run_dir=tmp_path / "a",
                                  on_event=events.append)
    plans = [e["steps"] for e in events if e["kind"] == "étapes"]
    first_moves = next(p for p in plans if any(s["label"].startswith("Saisir") for s in p))
    assert [s["label"] for s in first_moves[:3]] == ["Comprendre la consigne", "Observer la scène",
                                                     "Identifier les objets et planifier"]
    assert first_moves[-1]["label"] == "Vérifier le résultat" and len(first_moves) % 3 == 1
    assert any(s["state"] == "doing" for p in plans[1:-1] for s in p)  # coché au fil de l'eau, pas seulement à la fin
    assert reps[0]["ok"] and {s["state"] for s in plans[-1]} <= {"done", "skipped"}


@pytest.mark.parametrize("failure", ["saisie ratée", "erreur de mouvement"])
def test_sort_defers_failed_pick_to_the_end(tmp_path, monkeypatch, failure):
    """Tri : un objet raté (ou dont le mouvement est refusé) est laissé, les autres sont rangés sans nouvelle capture,
    puis il est repris à la fin."""
    import random
    from clawbot import dryrun
    from clawbot.robot import MotionError
    pick, calls = dryrun.SimContext.pick, []

    def flaky(self, cube, max_attempts=3):
        calls.append(cube["xyz"][:2])  # les ids changent à chaque perception : on suit les positions
        if len(calls) == 1:  # la toute première saisie échoue
            if failure == "erreur de mouvement":
                raise MotionError("point hors d'atteinte (test)")
            return None, None, "saisie ratée (test)"
        return pick(self, cube, max_attempts)
    monkeypatch.setattr(dryrun.SimContext, "pick", flaky)
    scene = dryrun.random_scene(random.Random(4), n_cubes=(4, 4))
    events = []
    reps, ctx = dryrun.conversation(_sim_cfg(tmp_path), ["Range les cubes sur les plateaux de même couleur."], scene,
                                    seed=4, noise=dryrun.Noise(0, 0, 0, 0), oreus=False, run_dir=tmp_path / "a",
                                    on_event=events.append)
    assert reps[0]["ok"] and len(calls) >= 3
    assert calls[-1] == calls[0] and calls[0] not in calls[1:-1]  # repris en dernier, après tous les autres
    assert ctx.stats["perceptions"] == 3  # scène de départ, contrôle final, contrôle après la reprise


def test_ball_grasp_beside_fixed_jaw_below_equator():
    """Saisie : une boule a la mâchoire fixe à BALL_GAP d'elle, la pointe sous son équateur et la pince fermée juste
    au-delà du contact ; un cube a sa face contre la mâchoire fixe, pointe à GRASP_HEIGHT, pince fermée à fond."""
    import numpy as np
    from types import SimpleNamespace
    from clawbot.challenges import manipulation as m
    from clawbot.config import Config
    cfg, goes, closes = Config(), [], []
    rb = SimpleNamespace(plan=lambda x, y, z, yaw=None: ({"x": x, "y": y, "z": z}, np.eye(3)),  # x local = x robot
                         go=lambda q, label="": goes.append(q), gripper=lambda angle: closes.append(angle) or 25.0)
    ctx = SimpleNamespace(cfg=cfg, robot=rb, log=lambda *a, **k: None, think=lambda *a: None,
                          held_fraction=lambda color, label: 0.5)
    for shape, size, d, offset, height, close in (
            ("boule", "grand", 33.0, 0.0165 + m.BALL_GAP, 0.0165 - m.BALL_BELOW_EQUATOR, 23.0),
            ("boule", "petit", 23.0, 0.0115 + m.BALL_GAP, m.BALL_FLOOR, 15.0),  # équateur sous le plancher MoveIt
            ("cube", "grand", 35.0, cfg.cube_large / 2, m.GRASP_HEIGHT, cfg.gripper_closed)):
        goes.clear(), closes.clear()
        obj = {"shape": shape, "size": size, "color": "rouge", "xyz": [0.2, 0.0, 0.03], "yaw_img_deg": 0.0,
               "height_mm": d}
        assert m.pick(ctx, obj)[0] is obj
        assert abs(goes[1]["x"] - (0.2 + offset + m.JAW_OFFSET)) < 1e-9, (shape, goes[1])  # position de saisie
        assert abs(goes[1]["z"] - (cfg.z_table + height)) < 1e-9, (shape, goes[1])
        assert closes[-1] == close, (shape, closes)


def test_labels_agree_in_gender():
    """« la petite boule bleue », « la grande boule verte la plus à droite » : couleur et taille accordées."""
    from clawbot.challenges.manipulation import describe, move_steps, noun
    assert describe({"shape": "boule", "size": "petit", "color": "bleu"}, "cube") == "la petite boule bleue"
    assert describe({"shape": "boule", "size": "grand", "color": "vert", "side": "droite"}, "cube") == \
        "la grande boule verte la plus à droite"
    assert describe({"shape": "boule", "color": "rouge"}, "cube") == "la boule rouge"
    assert describe({"size": "petit", "color": "bleu"}, "cube") == "le petit cube bleu"
    assert describe({"color": "vert"}, "plateau") == "le plateau vert"
    assert noun({"shape": "boule", "size": "petit", "color": "jaune"}) == "petite boule jaune"
    assert move_steps({"shape": "boule", "size": "petit", "color": "bleu"}, {"color": "bleu"})[0] == \
        "Saisir la petite boule bleue"


@pytest.mark.parametrize("text, cube, tray", [
    ("Pose la petite boule bleutée sur le plateau vert pistache.", {"shape": "boule", "size": "petit", "color": "bleu"},
     {"color": "vert"}),
    ("Mets la GROSSE balle rougeâtre dans le bac jaunâtre", {"shape": "boule", "size": "grand", "color": "rouge"},
     {"color": "jaune"}),
    ("Dépose le pavé géant émeraude sur la plaque azure", {"shape": "cube", "size": "grand", "color": "vert"},
     {"color": "bleu"}),
    ("prends la minuscule bille dorée", {"shape": "boule", "size": "petit", "color": "jaune"}, None),
])
def test_human_variants_are_understood(text, cube, tray):
    goal = parse(text)
    assert goal["cube"] == cube and goal.get("tray") == tray


def test_oreus_feminine_or_plural_values_are_accepted():
    from clawbot.challenges import from_llm
    goal = from_llm({"action": "place", "cube": {"shape": "boule", "size": "petite", "color": "bleue"},
                     "tray": {"color": "Vertes"}})
    assert goal["cube"] == {"shape": "boule", "size": "petit", "color": "bleu"} and goal["tray"] == {"color": "vert"}
    rules = from_llm({"action": "sort", "rules": [{"cube": {"color": "rouges", "shape": "boules"}, "tray": {"color": "same"}}]})
    assert rules["rules"][0]["cube"] == {"color": "rouge", "shape": "boule"}


def test_above_pose_descend_puis_remonte_a_l_ecart():
    """Près de la base la pince verticale ne monte pas à APPROACH : approche plus basse, puis passage en hauteur
    décalé vers l'extérieur pour que l'objet tenu ne frôle pas ses voisins."""
    from types import SimpleNamespace

    from clawbot.challenges.manipulation import above_pose
    from clawbot.robot import MotionError

    class Arm:  # atteint z <= 0.045 partout, plus haut seulement à plus de 0.18 m de la base
        kin = SimpleNamespace(frame=lambda q: (np.array(q["p"]), np.eye(3)))

        def plan(self, x, y, z, yaw=None):
            if z > 0.045 and np.hypot(x, y) < 0.18:
                raise MotionError("hors d'atteinte")
            return {"p": (x, y, z)}, np.eye(3)
    q, high = above_pose(Arm(), (0.15, 0.0), 0.003, 0.0, 0)  # side 0 : pointe au centre
    assert q["p"][2] == pytest.approx(0.043) and high["p"] == pytest.approx((0.184, 0.0, 0.053))  # pointe à 0.154 (demi-mâchoire), +3 cm
    q, high = above_pose(Arm(), (0.25, 0.0), 0.003, 0.0, 0)  # loin de la base : approche normale, pas de passage
    assert q["p"][2] == pytest.approx(0.053) and high is None
    with pytest.raises(MotionError):
        above_pose(Arm(), (0.1, 0.0), 0.05, 0.0, 0)
