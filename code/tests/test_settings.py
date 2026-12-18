"""ClawBot settings: the AI provider and agent are configured server-side only (.env), never from the browser.

Offline: missions are replaced by a fake, nothing calls the sandbox or Oreus.
"""
from __future__ import annotations

import asyncio
import json
import random

import clawbot.run as run_mod
from clawbot import dryrun
from clawbot.config import Config, load_config
from clawbot.server import RunRequest, create_app

SECRETS = {"oreus_api_key": "sk-agent-secret", "oreus_asr_api_key": "sk-asr-secret"}


def routes(app):
    return {(r.path, next(iter(r.methods))): r.endpoint for r in app.routes if hasattr(r, "methods")}


def make(tmp_path, **kw):
    cfg = Config(runs_dir=str(tmp_path / "runs"), **kw)
    return cfg, routes(create_app(cfg))


def test_health_sends_no_secret_nor_provider_details(tmp_path):
    cfg, r = make(tmp_path, **SECRETS)
    body = json.dumps(r[("/health", "GET")](), ensure_ascii=False)
    for value in (*SECRETS.values(), cfg.oreus_url, cfg.oreus_agent):
        assert value not in body
    h = json.loads(body)
    assert h["understanding"] == "oreus" and h["transcription"] is True


def test_health_says_keyword_understanding_without_a_key(tmp_path):
    _, r = make(tmp_path)
    assert r[("/health", "GET")]()["understanding"] == "rules"


def test_no_route_lets_the_browser_read_or_change_agent_settings(tmp_path):
    _, r = make(tmp_path, **SECRETS)
    assert not [k for k in r if k[0] == "/settings"]


def test_provider_and_agent_come_from_env(tmp_path, monkeypatch):
    monkeypatch.setenv("IQ_CONFIG", str(tmp_path / "absent.json"))
    monkeypatch.setenv("IQ_OREUS_URL", "https://oreus.example/v1")
    monkeypatch.setenv("IQ_OREUS_AGENT", "team.agent.env")
    cfg = load_config()
    assert (cfg.oreus_url, cfg.oreus_agent) == ("https://oreus.example/v1", "team.agent.env")
    monkeypatch.setenv("IQ_OREUS_URL", "")  # empty variable: keep the default
    assert load_config().oreus_url == Config().oreus_url


def test_missions_use_the_server_settings_and_the_ui_choices(tmp_path, monkeypatch):
    seen = []

    def fake_mission(cfg, consigne, **kw):
        seen.append((cfg.oreus_agent, cfg.api_url, kw.get("selection_mode")))
        return {"ok": True}
    monkeypatch.setattr(run_mod, "run_mission", fake_mission)
    # sandbox.example:3013 is plain http on a custom port: accepted only because the server allow-list names it
    _, r = make(tmp_path, oreus_agent="team.agent.5", sandbox_allowed_hosts=["sandbox.example:3013"])

    async def drain(resp):
        return [c async for c in resp.body_iterator]
    asyncio.run(drain(r[("/run", "POST")](RunRequest(instruction="Dépose le cube bleu sur le plateau bleu.",
                                                     robot_url="http://sandbox.example:3013/",
                                                     selection_mode="bypass"))))
    assert seen == [("team.agent.5", "http://sandbox.example:3013", "bypass")]


def test_agent_understanding_calls_the_configured_endpoint_and_agent(tmp_path):
    """The Oreus client of a mission is built from the server settings: endpoint as base URL, agent id as model."""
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
