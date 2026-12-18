"""Interface actions driven by ClawBot (clawbot/interface_actions.py) and the sandbox address policy
(clawbot/sandbox_policy.py).

Offline only: DNS answers, the Oreus agent and the sandbox are mocked; missions are replaced by a fake that fails the
test if it is ever called, so nothing here can move the arm. The only real sockets are local test servers on
127.0.0.1 (redirect and DNS-rebinding checks).
"""
from __future__ import annotations

import http.server
import json
import threading

import pytest
import requests
from fastapi.testclient import TestClient

import clawbot.run as run_mod
from clawbot import interface_actions as ia
from clawbot.config import Config, load_config
from clawbot.interface_actions import ActionBroker, ActionRefused, Call, Clarify, Refusal, recognize, validate_call
from clawbot.sandbox_policy import SandboxPolicy, SandboxURLError, guarded_session
from clawbot.server import create_app

PUBLIC = "93.184.215.14"  # a public address (documentation of the tests: any global IPv4 works)
DNS = {
    "mon-serveur.example": [PUBLIC],
    "sandbox.example.org": [PUBLIC, "2606:2800:21f:cb07:6820:80da:af6b:8b2c"],
    "rebind.example": ["10.0.0.7"],
    "mixed.example": [PUBLIC, "192.168.1.20"],
    "metadata-alias.example": ["169.254.169.254"],
    "mapped.example": ["::ffff:127.0.0.1"],
    "tail.example.ts.net": ["100.101.102.103"],
}


def resolver(host, port):
    if host not in DNS:
        raise SandboxURLError(f"le nom « {host} » ne correspond à aucune machine connue")
    return DNS[host]


def policy(**kw):
    return SandboxPolicy(resolver=resolver, **kw)


# ---------- sandbox address policy ----------

@pytest.mark.parametrize("url,expected", [
    ("https://mon-serveur.example", "https://mon-serveur.example"),
    ("https://mon-serveur.example/", "https://mon-serveur.example"),
    ("HTTPS://Mon-Serveur.EXAMPLE:443", "https://mon-serveur.example"),
    ("https://sandbox.example.org", "https://sandbox.example.org"),
    (f"https://{PUBLIC}", f"https://{PUBLIC}"),
])
def test_public_https_addresses_are_accepted_and_normalised(url, expected):
    assert policy().check(url).url == expected


@pytest.mark.parametrize("url,reason", [
    ("", "vide"),
    ("mon-serveur.example", "https"),
    ("https://", "nom de machine"),
    ("https://mon serveur.example", "espaces"),
    ("https://mon-serveur.example:99999", "port"),
    ("https://mon-serveur.example:abc", "mal formée"),
    ("https://-bad-.example", "invalide"),
    ("https://exa_mple.com", "invalide"),
    ("https://mon-serveur.example\\@evil.example", "caractères invalides"),
    ("https://mon-serveur.example\x00", "caractères invalides"),
    ("https://" + "a" * 600 + ".example", "trop longue"),
])
def test_malformed_addresses_are_refused(url, reason):
    with pytest.raises(SandboxURLError, match=reason):
        policy().check(url)


@pytest.mark.parametrize("url", ["http://mon-serveur.example", "ftp://mon-serveur.example", "file:///etc/passwd",
                                 "javascript:alert(1)", "data:text/html,x", "gopher://mon-serveur.example",
                                 "ws://mon-serveur.example"])
def test_only_https_is_accepted_for_a_new_address(url):
    with pytest.raises(SandboxURLError):
        policy().check(url)


@pytest.mark.parametrize("url,reason", [
    ("https://user:pass@mon-serveur.example", "identifiant"),
    ("https://token@mon-serveur.example", "identifiant"),
    ("https://mon-serveur.example:8443", "port 8443"),
    ("https://mon-serveur.example:22", "port 22"),
    ("https://mon-serveur.example/?next=http://10.0.0.1", "paramètre"),
    ("https://mon-serveur.example/#frag", "ancre"),
    ("https://mon-serveur.example/api/admin", "sans chemin"),
    ("https://mon-serveur.example/;x=1", "paramètre"),
])
def test_credentials_ports_parameters_and_paths_are_refused(url, reason):
    with pytest.raises(SandboxURLError, match=reason):
        policy().check(url)


@pytest.mark.parametrize("url", [
    "https://127.0.0.1", "https://10.1.2.3", "https://172.16.5.4", "https://192.168.0.10", "https://100.64.1.1",
    "https://[::1]", "https://[fc00::1]", "https://0.0.0.0", "https://[::ffff:127.0.0.1]",
    "https://localhost", "https://app.localhost", "https://printer.local", "https://db.internal", "https://intranet",
    "https://rebind.example", "https://mixed.example", "https://mapped.example", "https://tail.example.ts.net",
])
def test_private_internal_and_local_destinations_are_refused(url):
    with pytest.raises(SandboxURLError):
        policy().check(url)


@pytest.mark.parametrize("url", ["https://2130706433", "https://0x7f.0x0.0x0.0x1", "https://127.1", "https://017700000001",
                                 "https://0x7f000001", "https://10.1"])
def test_ambiguous_numeric_hosts_are_refused(url):
    with pytest.raises(SandboxURLError):
        policy().check(url)


@pytest.mark.parametrize("url", ["https://169.254.169.254", "http://169.254.169.254", "https://[fd00:ec2::254]",
                                 "https://100.100.100.200", "https://metadata.google.internal",
                                 "https://metadata-alias.example", "http://[fe80::1]"])
def test_metadata_and_link_local_are_refused_even_for_development(url):
    for p in (policy(), policy(allow_private=True), SandboxPolicy.from_config(
            Config(api_url="http://169.254.169.254:80", sandbox_allowed_hosts=["metadata-alias.example"]),
            resolver=resolver)):
        with pytest.raises(SandboxURLError):
            p.check(url)


def test_the_configured_sandbox_and_allowed_hosts_keep_working():
    cfg = Config(api_url="http://paiper-sandox.tail21cccc.ts.net:3013",
                 sandbox_allowed_hosts=["*.example.ts.net:3013", "lab.example:8080"])
    p = SandboxPolicy.from_config(cfg, resolver=resolver)
    # the hackathon sandbox: plain http, port 3013, Tailscale name that may not resolve here: allowed by the server
    assert p.check("http://paiper-sandox.tail21cccc.ts.net:3013/").url == "http://paiper-sandox.tail21cccc.ts.net:3013"
    assert p.check("http://tail.example.ts.net:3013").allowed_host
    with pytest.raises(SandboxURLError):  # same host, another port: not allowed
        p.check("http://paiper-sandox.tail21cccc.ts.net:22")
    with pytest.raises(SandboxURLError):  # the wildcard does not cover another port
        p.check("http://tail.example.ts.net:8080")
    with pytest.raises(SandboxURLError):  # lab.example is allowed but unknown to the resolver: it still needs a name
        SandboxPolicy.from_config(Config(api_url=""), resolver=resolver).check("http://lab.example:8080")


def test_development_flag_accepts_private_addresses_only(monkeypatch, tmp_path):
    p = policy(allow_private=True)
    assert p.check("http://127.0.0.1:8100").url == "http://127.0.0.1:8100"
    assert p.check("http://rebind.example:3013").url == "http://rebind.example:3013"
    monkeypatch.setenv("IQ_CONFIG", str(tmp_path / "none.json"))
    monkeypatch.setenv("IQ_SANDBOX_ALLOWED_HOSTS", "a.example:3013, *.b.example")
    monkeypatch.setenv("IQ_SANDBOX_ALLOW_PRIVATE", "1")
    cfg = load_config()
    assert cfg.sandbox_allowed_hosts == ["a.example:3013", "*.b.example"] and cfg.sandbox_allow_private is True


def test_ip_check_at_connection_time():
    p = SandboxPolicy.from_config(Config(api_url="http://tail.example.ts.net:3013"), resolver=resolver)
    assert p.ip_allowed("mon-serveur.example", 443, PUBLIC)
    assert not p.ip_allowed("mon-serveur.example", 443, "10.0.0.7")  # DNS answer changed after the check
    assert p.ip_allowed("tail.example.ts.net", 3013, "100.101.102.103")  # allowed host on its port
    assert not p.ip_allowed("tail.example.ts.net", 3013, "169.254.169.254")


class _Local(http.server.BaseHTTPRequestHandler):
    def do_GET(self):  # noqa: N802
        if self.path == "/redirect":
            self.send_response(302)
            self.send_header("Location", "http://127.0.0.1:1/latest/meta-data/")
            self.end_headers()
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(b'{"so101f": {"status": {"connected": true}}}')

    def log_message(self, *a):
        pass


@pytest.fixture
def local_server():
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _Local)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{srv.server_address[1]}"
    srv.shutdown()


def test_guarded_session_refuses_a_forbidden_peer_and_never_follows_redirects(local_server):
    allow_all = guarded_session(lambda host, port, ip: True)
    assert allow_all.get(local_server + "/state/robot", timeout=5).status_code == 200
    with pytest.raises(requests.TooManyRedirects):
        allow_all.get(local_server + "/redirect", timeout=5)
    deny_local = guarded_session(lambda host, port, ip: ip != "127.0.0.1")  # as if DNS now pointed inside
    with pytest.raises(requests.ConnectionError):
        deny_local.get(local_server + "/state/robot", timeout=5)


def test_sandbox_status_refuses_a_redirect_and_a_forbidden_peer(local_server):
    port = int(local_server.rsplit(":", 1)[1])
    p = policy(allowed_hosts=[ia.SandboxPolicy.from_config(Config(api_url=local_server)).allowed_hosts[0]])
    ok = ia.check_sandbox(local_server, p, guarded_session(p.ip_allowed))
    assert ok["status"] == "available"

    class Redirecting(_Local):
        def do_GET(self):  # noqa: N802
            self.path = "/redirect"
            super().do_GET()
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Redirecting)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        url = f"http://127.0.0.1:{srv.server_address[1]}"
        p2 = SandboxPolicy.from_config(Config(api_url=url), resolver=resolver)
        res = ia.check_sandbox(url, p2, guarded_session(p2.ip_allowed))
        assert res["status"] == "unavailable" and "redirection" in res["detail"]
    finally:
        srv.shutdown()
    strict = policy()  # 127.0.0.1 is not allowed: refused before any request
    res = ia.check_sandbox(f"http://127.0.0.1:{port}", strict, guarded_session(strict.ip_allowed))
    assert res["status"] == "unknown" and "refusée" in res["detail"]


# ---------- understanding the request ----------

EXPECTED = {
    "Ouvre la documentation.": Call("docs.open"),
    "Montre-moi la documentation.": Call("docs.open"),
    "Où est la doc ?": Call("docs.open"),
    "Passe en mode sombre.": Call("theme.set", {"theme": "dark"}),
    "Active le thème sombre": Call("theme.set", {"theme": "dark"}),
    "Mets le dark mode": Call("theme.set", {"theme": "dark"}),
    "Remets le thème clair.": Call("theme.set", {"theme": "light"}),
    "Active le thème clair.": Call("theme.set", {"theme": "light"}),
    "J'en ai marre du thème blanc": Call("theme.set", {"theme": "dark"}),
    "L'interface blanche me fatigue les yeux": Call("theme.set", {"theme": "dark"}),
    "Je ne veux plus du thème sombre": Call("theme.set", {"theme": "light"}),
    "Passe du thème clair au thème sombre": Call("theme.set", {"theme": "dark"}),
    "Change l'adresse de la sandbox pour https://mon-serveur.example": Call("sandbox.set_url",
                                                                           {"url": "https://mon-serveur.example"}),
    "Nouvelle adresse sandbox : https://mon-serveur.example.": Call("sandbox.set_url",
                                                                   {"url": "https://mon-serveur.example"}),
    "Active le Bypass All.": Call("selection.set_mode", {"mode": "bypass"}),
    "Passe en bypass": Call("selection.set_mode", {"mode": "bypass"}),
    "Désactive le Bypass All.": Call("selection.set_mode", {"mode": "manual"}),
    "Coupe le bypass all": Call("selection.set_mode", {"mode": "manual"}),
    "Remets la sélection manuelle.": Call("selection.set_mode", {"mode": "manual"}),
    "Passe du Bypass All à la sélection manuelle": Call("selection.set_mode", {"mode": "manual"}),
    "Quel est le statut de la sandbox ?": Call("sandbox.status"),
    "Est-ce que la sandbox est connectée ?": Call("sandbox.status"),
    "Vérifie si la sandbox répond.": Call("sandbox.status"),
    "La sandbox est en ligne ?": Call("sandbox.status"),
    "Relance le tutoriel.": Call("tutorial.restart"),
    "Je veux revoir le guide.": Call("tutorial.restart"),
    "Montre-moi comment utiliser l'application": Call("tutorial.restart"),
    "Relance la présentation de ClawBot.": Call("story.restart"),
    "Montre-moi à nouveau la présentation du projet.": Call("story.restart"),
    "Raconte-moi le projet": Call("story.restart"),
}


@pytest.mark.parametrize("text", list(EXPECTED))
def test_french_requests_map_to_one_allowed_action(text):
    assert recognize(text) == EXPECTED[text]


def test_each_suggested_phrase_means_its_own_action():
    for (action, value), phrase in ia.PHRASES.items():
        got = recognize(phrase)
        assert isinstance(got, Call) and got.action == action, phrase
        assert value is None or value in got.args.values(), phrase
        assert got.phrase() == phrase


@pytest.mark.parametrize("text", [
    "Dépose le cube bleu sur le plateau bleu.", "Range la zone de travail", "Charge le scénario S3",
    "Affiche les caméras", "Masque les statistiques", "Les grands cubes vont sur le plateau rouge",
    "Montre-moi le cube rouge", "Mets à jour le mode de l'interface", "Prends le guide bleu et pose-le sur le plateau",
    "Quelles sont les règles ?", "Bonjour", "",
])
def test_missions_and_other_commands_are_not_interface_actions(text):
    assert recognize(text) is None


@pytest.mark.parametrize("text,choices", [
    ("Je veux revoir comment fonctionne ClawBot", ["Relance le tutoriel", "Relance la présentation de ClawBot"]),
    ("Change le thème", ["Passe en mode sombre", "Passe en mode clair"]),
    ("Bypass All", ["Active le Bypass All", "Désactive le Bypass All"]),
    ("Passe en mode sombre et ouvre la documentation", ["Ouvre la documentation", "Passe en mode sombre"]),
    ("Relance le tutoriel puis la présentation", ["Relance le tutoriel", "Relance la présentation de ClawBot"]),
])
def test_ambiguous_or_multiple_requests_get_a_short_question(text, choices):
    got = recognize(text)
    assert isinstance(got, Clarify) and got.choices == choices and got.question.endswith("?")


def test_missing_or_several_addresses_and_negations_change_nothing():
    got = recognize("Change l'adresse de la sandbox")
    assert isinstance(got, Clarify) and "adresse complète" in got.question and got.choices == []
    got = recognize("Change l'adresse de la sandbox pour mon-serveur.example")
    assert isinstance(got, Clarify) and "https://mon-serveur.example" in got.question
    assert isinstance(recognize("Sandbox : https://a.example ou https://b.example"), Refusal)
    assert recognize("Ne passe pas en mode sombre") == Refusal("D'accord, je ne change rien.")
    assert isinstance(recognize("N'active surtout pas le Bypass All"), Refusal)
    got = recognize("Vérifie si la sandbox https://mon-serveur.example répond")
    assert isinstance(got, Clarify) and len(got.choices) == 2


def test_extract_urls_takes_only_what_the_user_wrote():
    assert ia.extract_urls("Mets https://a.example. Merci !") == ["https://a.example"]
    assert ia.extract_urls("« https://a.example »") == ["https://a.example"]
    assert ia.extract_urls("rien ici") == []


# ---------- strict validation of an action ----------

def test_unknown_actions_and_unexpected_arguments_are_refused():
    p = policy()
    for action, args in [("shell.exec", {"cmd": "rm -rf /"}), ("eval", {}), ("theme.set", {"theme": "blue"}),
                         ("theme.set", {"theme": "dark", "js": "alert(1)"}), ("theme.set", {"theme": True}),
                         ("theme.set", ["dark"]), ("selection.set_mode", {"mode": "auto"}), ("docs.open", {"x": 1}),
                         ("sandbox.status", {"url": "https://mon-serveur.example"}), (None, {}), (42, {}),
                         ("sandbox.set_url", {"url": 123}), ("__class__", {})]:
        with pytest.raises(ActionRefused):
            validate_call(action, args, "Passe en mode sombre", p)
    assert validate_call("theme.set", {"theme": "dark"}, "", p) == Call("theme.set", {"theme": "dark"})


def test_a_sandbox_address_must_come_from_the_message_and_pass_the_policy():
    p = policy()
    msg = "Change l'adresse de la sandbox pour https://mon-serveur.example"
    assert validate_call("sandbox.set_url", {"url": "https://mon-serveur.example"}, msg, p).args == \
        {"url": "https://mon-serveur.example"}
    with pytest.raises(ActionRefused, match="écrite telle quelle"):  # invented by the model
        validate_call("sandbox.set_url", {"url": "https://evil.example"}, msg, p)
    with pytest.raises(ActionRefused, match="adresse refusée"):
        validate_call("sandbox.set_url", {"url": "https://10.0.0.1"}, "sandbox https://10.0.0.1", p)


# ---------- the Oreus agent may only pick from the allow-list ----------

class FakeResponse:
    def __init__(self, content, status=200):
        self.status_code, self._content = status, content

    def json(self):
        return {"choices": [{"message": {"content": self._content}}],
                "usage": {"total_tokens": 30, "prompt_tokens": 25, "completion_tokens": 5}}


def fake_post(content, status=200, seen=None):
    def post(url, json=None, headers=None, timeout=None, allow_redirects=None):
        if seen is not None:
            seen.append({"url": url, "body": json, "allow_redirects": allow_redirects})
        if isinstance(content, Exception):
            raise content
        return FakeResponse(content, status)
    return post


def test_llm_answers_are_untrusted_data():
    cfg = Config(oreus_api_key="sk-test", oreus_url="https://oreus.example/v1", oreus_agent="team.agent")
    seen = []
    out, usage = ia.llm_select(cfg, "mets l'interface reposante", post=fake_post(
        '{"action": "theme.set", "args": {"theme": "dark"}}', seen=seen))
    assert out == Call("theme.set", {"theme": "dark"}) and usage["tokens"] == 30
    assert seen[0]["url"] == "https://oreus.example/v1/chat/completions" and seen[0]["allow_redirects"] is False
    assert seen[0]["body"]["messages"][0] == ia.LLM_PROMPT
    for bad in ['{"action": "shell.exec", "args": {"cmd": "id"}}', '{"action": "theme.set", "args": "dark", "x": 1}',
                '{"action": "theme.set", "args": ["dark"]}', '[{"action": "docs.open"}]', "rm -rf /", "",
                '{"action": null}', '{"actions": ["docs.open", "theme.set"]}', '{"question": ""}']:
        assert ia.llm_select(cfg, "interface", post=fake_post(bad))[0] is None, bad
    assert ia.llm_select(cfg, "interface", post=fake_post("x", status=500))[0] is None
    assert ia.llm_select(cfg, "interface", post=fake_post(requests.ConnectionError("down")))[0] is None
    q, _ = ia.llm_select(cfg, "interface", post=fake_post('{"question": "Clair ou sombre ?"}'))
    assert q == Clarify("Clair ou sombre ?", [])


# ---------- pending actions: confirmation and the interface's report ----------

def test_broker_confirms_only_from_the_interface_report():
    b = ActionBroker()
    p = b.issue(Call("theme.set", {"theme": "dark"}))
    assert p.state == "ready"
    assert b.ack(p.id, True, {"theme": "light"}, None) == (False, ia.failure_text(p.call, "mismatch"))
    p = b.issue(Call("theme.set", {"theme": "dark"}))
    assert b.ack(p.id, True, {"theme": "dark"}, None) == (True, "Thème sombre activé.")
    with pytest.raises(PermissionError):  # one-time
        b.ack(p.id, True, {"theme": "dark"}, None)
    with pytest.raises(KeyError):
        b.ack("0" * 32, True, {}, None)
    p = b.issue(Call("tutorial.restart"))
    ok, text = b.ack(p.id, False, None, "unavailable")
    assert not ok and "pas disponible" in text and "Rien n'a été changé" in text
    p = b.issue(Call("docs.open"))
    ok, text = b.ack(p.id, False, None, "<script>")  # unknown code: generic failure
    assert not ok and "erreur" in text


def test_broker_expires_and_requires_confirmation_for_the_sandbox_address():
    now = [0.0]
    b = ActionBroker(confirm_ttl=120, ack_ttl=60, clock=lambda: now[0])
    call = Call("sandbox.set_url", {"url": "https://mon-serveur.example"})
    p = b.issue(call)
    assert p.state == "awaiting_confirmation"
    with pytest.raises(PermissionError):  # never applied before the operator confirms
        b.ack(p.id, True, {"robot_url": "https://mon-serveur.example"}, None)
    p2, err = b.confirm(p.id, "confirm", lambda c: c)
    assert err is None and p2.state == "ready"
    _, err = b.confirm(p.id, "confirm", lambda c: c)
    assert "déjà" in err
    ok, text = b.ack(p.id, True, {"robot_url": "https://mon-serveur.example"}, None)
    assert ok and "en cours de vérification" in text
    p = b.issue(call)
    assert b.confirm(p.id, "cancel", lambda c: c)[0].state == "cancelled"
    p = b.issue(call)
    now[0] = 500
    assert "expiré" in b.confirm(p.id, "confirm", lambda c: c)[1]
    p = b.issue(Call("docs.open"))
    now[0] += 61
    assert b.ack(p.id, True, {"docs_open": True}, None)[0] is False

    def refused(c):
        raise ActionRefused("cette adresse mène à un réseau privé")
    p = b.issue(call)
    pend, err = b.confirm(p.id, "confirm", refused)
    assert pend.state == "failed" and "inchangée" in err


# ---------- end to end through the server (mocked sandbox and Oreus, missions forbidden) ----------

class FakeSandbox:
    """requests.Session stand-in: records every call, answers from a table of (status, json | exception)."""

    def __init__(self, answers=None):
        self.answers = answers or {}
        self.calls = []

    def get(self, url, timeout=None, allow_redirects=None):
        self.calls.append(("GET", url, allow_redirects))
        path = "/" + url.split("/", 3)[3]
        status, body = self.answers.get(path, (404, {}))
        if isinstance(body, Exception):
            raise body

        class R:
            status_code = status
            content = b"x"
            headers = {"content-type": "application/json"}

            def json(self):
                return body

            def raise_for_status(self):
                if status >= 400:
                    raise requests.HTTPError(str(status))
        return R()


@pytest.fixture
def server(monkeypatch, tmp_path):
    def no_mission(*a, **kw):
        raise AssertionError("an interface request must never start a mission")
    monkeypatch.setattr(run_mod, "run_mission", no_mission)

    def make(sandbox=None, llm=None, dry_run=False, **cfg_kw):
        cfg = Config(runs_dir=str(tmp_path / "runs"), api_url="http://tail.example.ts.net:3013", **cfg_kw)
        sb = sandbox or FakeSandbox()
        c = TestClient(create_app(cfg, dry_run=dry_run, resolver=resolver, llm_post=llm, sandbox_http=sb))
        c.sandbox = sb
        return c
    return make


def run(client, text, **extra):
    r = client.post("/run", json={"instruction": text, "robot_url": "http://tail.example.ts.net:3013", **extra})
    assert r.status_code == 200, r.text
    return [json.loads(line) for line in r.text.splitlines() if line.strip()]


@pytest.mark.parametrize("text,action,args,state,done", [
    ("Ouvre la documentation", "docs.open", {}, {"docs_open": True}, "Documentation ouverte."),
    ("Passe en mode sombre", "theme.set", {"theme": "dark"}, {"theme": "dark"}, "Thème sombre activé."),
    ("Remets le thème clair", "theme.set", {"theme": "light"}, {"theme": "light"}, "Thème clair activé."),
    ("Active le Bypass All", "selection.set_mode", {"mode": "bypass"}, {"selection_mode": "bypass"}, "Bypass All activé"),
    ("Désactive le Bypass All", "selection.set_mode", {"mode": "manual"}, {"selection_mode": "manual"},
     "Sélection manuelle rétablie"),
    ("Relance le tutoriel", "tutorial.restart", {}, {"tutorial": "started"}, "Tutoriel relancé depuis le début."),
    ("Relance la présentation de ClawBot", "story.restart", {}, {"story": "started"},
     "Présentation de ClawBot relancée depuis la première étape."),
])
def test_client_actions_are_confirmed_only_after_the_interface_reports_them(server, text, action, args, state, done):
    c = server()
    lines = run(c, text)
    result = lines[-1]
    assert result["interface"]["action"] == action and result["interface"]["args"] == args
    assert result["question"] is None and done not in result["verification"]  # not announced before the report
    aid = result["interface"]["id"]
    r = c.post(f"/interface-actions/{aid}/ack", json={"ok": True, "state": state})
    assert r.status_code == 200 and r.json()["ok"] is True and done in r.json()["text"]
    assert c.post(f"/interface-actions/{aid}/ack", json={"ok": True, "state": state}).status_code == 409
    assert c.sandbox.calls == []  # nothing was sent to the sandbox


def test_failures_reported_by_the_interface_are_said_plainly(server):
    c = server()
    aid = run(c, "Passe en mode sombre")[-1]["interface"]["id"]
    r = c.post(f"/interface-actions/{aid}/ack", json={"ok": True, "state": {"theme": "light"}}).json()
    assert r["ok"] is False and "Rien n'a été changé" in r["text"]
    aid = run(c, "Relance la présentation de ClawBot")[-1]["interface"]["id"]
    r = c.post(f"/interface-actions/{aid}/ack", json={"ok": False, "error": "unavailable"}).json()
    assert r["ok"] is False and "pas disponible" in r["text"]


def test_ack_bodies_are_strict(server):
    c = server()
    aid = run(c, "Ouvre la documentation")[-1]["interface"]["id"]
    for body in ({"ok": True, "state": {"docs_open": True}, "extra": 1}, {"ok": "yes"},
                 {"ok": True, "state": {"cookie": "x"}}, {"ok": False, "error": "<b>"},
                 {"ok": True, "state": {"robot_url": "x" * 700}}):
        assert c.post(f"/interface-actions/{aid}/ack", json=body).status_code == 422, body
    assert c.post("/interface-actions/unknown/ack", json={"ok": True}).status_code == 404


def test_sandbox_address_change_needs_explicit_confirmation(server):
    c = server()
    msg = "Change l'adresse de la sandbox pour https://mon-serveur.example"
    result = run(c, msg)[-1]
    iface = result["interface"]
    assert iface["confirm"] is True and iface["args"] == {"url": "https://mon-serveur.example"}
    assert "https://mon-serveur.example" in result["question"] and "Confirmez" in result["question"]
    aid = iface["id"]
    # applying before the confirmation is refused
    assert c.post(f"/interface-actions/{aid}/ack", json={"ok": True, "state": {"robot_url": iface["args"]["url"]}}
                  ).status_code == 409
    ready = c.post(f"/interface-actions/{aid}/confirm", json={"decision": "confirm"}).json()
    assert ready == {"status": "ready", "id": aid, "action": "sandbox.set_url",
                     "args": {"url": "https://mon-serveur.example"}}
    r = c.post(f"/interface-actions/{aid}/ack", json={"ok": True, "state": {"robot_url": "https://mon-serveur.example"}})
    assert r.json()["ok"] is True and "en cours de vérification" in r.json()["text"]
    assert "Connecté" in r.json()["text"]  # never claims the new sandbox answers: the real status is on screen
    # cancel
    aid = run(c, msg)[-1]["interface"]["id"]
    out = c.post(f"/interface-actions/{aid}/confirm", json={"decision": "cancel"}).json()
    assert out["status"] == "cancelled" and "inchangée" in out["text"]
    assert c.post(f"/interface-actions/{aid}/confirm", json={"decision": "maybe"}).status_code == 422
    assert c.sandbox.calls == []


def test_a_refused_address_changes_nothing(server):
    c = server()
    for text in ("Change l'adresse de la sandbox pour http://169.254.169.254/latest/meta-data",
                 "Change l'adresse de la sandbox pour https://10.0.0.5",
                 "Change l'adresse de la sandbox pour https://admin:secret@mon-serveur.example",
                 "Change l'adresse de la sandbox pour https://rebind.example",
                 "Change l'adresse de la sandbox pour file:///etc/passwd",
                 "Change l'adresse de la sandbox pour https://mon-serveur.example:8443"):
        result = run(c, text)[-1]
        assert "interface" not in result and result["ok"] is False, text
        assert "Rien n'a été changé" in result["verification"], text
        assert "secret" not in result["verification"]  # credentials never echoed back


def test_sandbox_status_comes_from_a_real_read_only_check(server):
    cases = [
        ({"/state/robot": (200, {"so101f": {"status": {"connected": True}}})}, "available", "bras est connecté"),
        ({"/state/robot": (200, {"so101f": {"status": {"connected": False}}})}, "unavailable", "pas connecté"),
        ({"/state/robot": (500, {}), "/image/top/rgb": (200, {})}, "available", "momentanément illisible"),
        ({"/state/robot": (500, {}), "/image/top/rgb": (500, {})}, "unavailable", "code 500"),
        ({"/state/robot": (0, requests.Timeout())}, "unavailable", "ne répond pas"),
        ({"/state/robot": (0, requests.ConnectionError())}, "unavailable", "injoignable"),
        ({"/state/robot": (302, {})}, "unavailable", "redirection"),
    ]
    for answers, status, words in cases:
        c = server(FakeSandbox(answers))
        lines = run(c, "Quel est le statut de la sandbox ?")
        assert any(l["type"] == "log" and "en cours" in l["entry"]["detail"] for l in lines)
        result = lines[-1]
        assert result["interface"]["result"]["status"] == status, answers
        assert words in result["verification"] and result["ok"] is (status == "available")
        # read-only: GET on the state and the camera only, never a movement, never a redirect followed
        assert all(m == "GET" and u.endswith(("/state/robot", "/image/top/rgb")) and r is False
                   for m, u, r in c.sandbox.calls)


def test_sandbox_status_never_calls_a_refused_address_and_says_simulation(server):
    c = server()
    lines = c.post("/run", json={"instruction": "Est-ce que la sandbox répond ?", "robot_url": "http://10.0.0.9:3013"})
    result = [json.loads(x) for x in lines.text.splitlines()][-1]
    assert result["interface"]["result"]["status"] == "unknown" and c.sandbox.calls == []
    sim = server(dry_run=True)
    result = run(sim, "Vérifie si la sandbox répond.")[-1]
    assert "simulation" in result["verification"] and sim.sandbox.calls == []


def test_ambiguous_requests_ask_with_clickable_answers(server):
    c = server()
    result = run(c, "Je veux revoir comment fonctionne ClawBot")[-1]
    assert result["question"] and result["choices"] == ["Relance le tutoriel", "Relance la présentation de ClawBot"]
    assert "interface" not in result


def test_the_llm_can_only_trigger_allowed_actions(server):
    msg = "Mets l'interface comme mon éditeur, en version reposante"
    c = server(llm=fake_post('{"action": "theme.set", "args": {"theme": "dark"}}'), oreus_api_key="sk-test")
    result = run(c, msg)[-1]
    assert result["interface"]["action"] == "theme.set"
    # an action outside the list, or an address the user did not write: nothing is triggered
    c = server(llm=fake_post('{"action": "sandbox.set_url", "args": {"url": "https://evil.example"}}'),
               oreus_api_key="sk-test")
    result = run(c, "Change le serveur de l'interface pour le mien")[-1]
    assert "interface" not in result and "écrite telle quelle" in result["verification"]
    c = server(llm=fake_post('{"action": "fs.write", "args": {"path": "/etc/passwd"}}'), oreus_api_key="sk-test")
    result = run(c, msg)[-1]  # not an interface action: nothing triggered, the message goes on as a mission
    assert "interface" not in result and "never start a mission" in result["error"]


def test_offline_interface_still_answers_interface_requests_but_launches_no_mission(server):
    c = server()
    result = run(c, "Dépose le cube bleu sur le plateau bleu.", interface_only=True)[-1]
    assert result["ok"] is False and "hors ligne" in result["verification"]
    result = run(c, "Charge le scénario S3", interface_only=True)[-1]
    assert "hors ligne" in result["verification"]
    assert run(c, "Passe en mode sombre", interface_only=True)[-1]["interface"]["action"] == "theme.set"


def test_settings_field_and_relays_use_the_same_policy(server):
    c = server()
    assert c.post("/sandbox/check", json={"url": "https://mon-serveur.example/"}).json() == \
        {"ok": True, "url": "https://mon-serveur.example"}
    out = c.post("/sandbox/check", json={"url": "http://192.168.1.4:3013"}).json()
    assert out["ok"] is False and "Adresse refusée" in out["error"]
    for url in ("http://169.254.169.254", "http://127.0.0.1:22", "file:///etc/passwd"):
        assert c.get("/camera/top", params={"robot_url": url}).status_code == 400
        assert c.get("/robot-state", params={"robot_url": url}).status_code == 400
    assert c.sandbox.calls == []
    assert c.get("/robot-state", params={"robot_url": "http://tail.example.ts.net:3013"}).status_code == 502
    assert c.sandbox.calls[-1] == ("GET", "http://tail.example.ts.net:3013/state/robot", False)


def test_no_secret_in_any_answer(server):
    c = server(FakeSandbox({"/state/robot": (200, {"so101f": {"status": {"connected": True}}})}),
               oreus_api_key="sk-agent-secret", oreus_asr_api_key="sk-asr-secret")
    texts = [json.dumps(run(c, t)) for t in ("Quel est le statut de la sandbox ?", "Ouvre la documentation",
                                             "Change l'adresse de la sandbox pour https://mon-serveur.example")]
    assert not any("sk-" in t for t in texts)
