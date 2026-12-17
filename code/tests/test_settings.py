"""AI agent settings window (GET/PUT /settings): validation, persistence, and effect on the next missions.

Offline: missions are replaced by a fake, nothing calls the sandbox or Oreus.
"""
from __future__ import annotations

import asyncio
import json

import pytest
from fastapi import HTTPException

import clawbot.run as run_mod
from clawbot.config import Config, load_config, save_config
from clawbot.server import RunRequest, SettingsUpdate, check_settings, create_app


def routes(app):
    return {(r.path, next(iter(r.methods))): r.endpoint for r in app.routes if hasattr(r, "methods")}


def drain(resp):
    async def go():
        return [c async for c in resp.body_iterator]
    return asyncio.run(go())


def make(tmp_path, **kw):
    cfg = Config(runs_dir=str(tmp_path / "runs"), oreus_api_key=kw.pop("key", ""), **kw)
    app = create_app(cfg, config_file=tmp_path / "config.json")
    return cfg, routes(app)


def test_get_settings_exposes_values_but_never_the_key(tmp_path):
    _, r = make(tmp_path, key="secret-123")
    s = r[("/settings", "GET")]()
    assert s["oreus_url"] == Config().oreus_url
    assert s["oreus_agent"] == Config().oreus_agent
    assert s["oreus_key"] is True and s["dry_run"] is False
    assert "secret-123" not in json.dumps(s)


def test_put_settings_applies_persists_and_keeps_other_keys(tmp_path):
    (tmp_path / "config.json").write_text(json.dumps({"oreus_api_key": "kept"}), encoding="utf-8")
    cfg, r = make(tmp_path)
    out = r[("/settings", "PUT")](SettingsUpdate(oreus_url=" https://oreus.example/api/v1/ ", oreus_agent="team.agent.2"))
    assert out["persisted"] is True and out["warning"] is None
    assert cfg.oreus_url == "https://oreus.example/api/v1" and cfg.oreus_agent == "team.agent.2"
    saved = json.loads((tmp_path / "config.json").read_text(encoding="utf-8"))
    assert saved == {"oreus_api_key": "kept", "oreus_url": "https://oreus.example/api/v1", "oreus_agent": "team.agent.2"}


def test_saved_settings_survive_a_restart(tmp_path, monkeypatch):
    monkeypatch.setenv("IQ_CONFIG", str(tmp_path / "config.json"))
    save_config({"oreus_agent": "team.agent.3"})
    assert load_config().oreus_agent == "team.agent.3"


def test_partial_update_leaves_the_other_field(tmp_path):
    cfg, r = make(tmp_path)
    r[("/settings", "PUT")](SettingsUpdate(oreus_agent="other.agent"))
    assert cfg.oreus_url == Config().oreus_url and cfg.oreus_agent == "other.agent"


@pytest.mark.parametrize("update, message", [
    ({"oreus_url": ""}, "obligatoire"),
    ({"oreus_url": "app.oreus.ai/api"}, "http:// ou https://"),
    ({"oreus_url": "ftp://app.oreus.ai"}, "http:// ou https://"),
    ({"oreus_url": "https://app.oreus.ai/api?x=1"}, "paramètre"),
    ({"oreus_agent": "   "}, "obligatoire"),
    ({"oreus_agent": "mon agent"}, "invalide"),
    ({"oreus_agent": "x" * 201}, "invalide"),
])
def test_invalid_values_are_refused_with_a_clear_message_and_change_nothing(tmp_path, update, message):
    cfg, r = make(tmp_path)
    with pytest.raises(HTTPException) as e:
        r[("/settings", "PUT")](SettingsUpdate(**update))
    assert e.value.status_code == 422 and message in e.value.detail
    assert cfg.oreus_url == Config().oreus_url and cfg.oreus_agent == Config().oreus_agent
    assert not (tmp_path / "config.json").exists()


def test_save_failure_is_reported_but_the_value_applies_until_restart(tmp_path):
    cfg = Config(runs_dir=str(tmp_path / "runs"))
    blocker = tmp_path / "file"
    blocker.write_text("x")
    app = create_app(cfg, config_file=blocker / "config.json")  # parent is a file: cannot be written
    out = routes(app)[("/settings", "PUT")](SettingsUpdate(oreus_agent="team.agent.4"))
    assert out["persisted"] is False and "perdus au redémarrage" in out["warning"]
    assert cfg.oreus_agent == "team.agent.4"


def test_next_mission_uses_the_saved_settings(tmp_path, monkeypatch):
    seen = []

    def fake_mission(cfg, consigne, **kw):
        seen.append((cfg.oreus_url, cfg.oreus_agent, cfg.api_url, kw.get("selection_mode")))
        return {"ok": True}
    monkeypatch.setattr(run_mod, "run_mission", fake_mission)
    _, r = make(tmp_path)
    r[("/settings", "PUT")](SettingsUpdate(oreus_url="https://oreus.example/v1", oreus_agent="team.agent.5"))
    drain(r[("/run", "POST")](RunRequest(instruction="Dépose le cube bleu sur le plateau bleu.",
                                         robot_url="http://sandbox.example:3013/", selection_mode="bypass")))
    assert seen == [("https://oreus.example/v1", "team.agent.5", "http://sandbox.example:3013", "bypass")]


def test_agent_understanding_calls_the_configured_endpoint_and_agent(tmp_path):
    """The Oreus client of a mission is built from the settings: endpoint as base URL, agent id as model."""
    import random
    from clawbot import dryrun
    cfg = Config(runs_dir=str(tmp_path), oreus_api_key="k", oreus_url="https://oreus.example/v1",
                 oreus_agent="team.agent.6")
    ctx = dryrun.SimContext(cfg, tmp_path / "run", dryrun.random_scene(random.Random(0)), random.Random(0))
    assert ctx.oreus.base == "https://oreus.example/v1"
    calls = []

    def fake_call(method, path, body):
        calls.append((method, path, body["model"]))
        raise RuntimeError("offline")  # falls back to the rules, as when Oreus is unreachable
    ctx.oreus._call = fake_call
    ctx.understand("Dépose le cube bleu sur le plateau bleu.")
    assert calls == [("POST", "/chat/completions", "team.agent.6")]


def test_check_settings_normalises():
    assert check_settings(SettingsUpdate(oreus_url="https://a.b/c/", oreus_agent=" x.y ")) == \
        {"oreus_url": "https://a.b/c", "oreus_agent": "x.y"}
