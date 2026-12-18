"""Interface actions ClawBot may perform from a request in plain French: a closed allow-list, nothing else.

  « Ouvre la documentation. »                  -> docs.open
  « Passe en mode sombre. »                    -> theme.set {"theme": "dark"}
  « Active le Bypass All. »                    -> selection.set_mode {"mode": "bypass"}
  « Quel est le statut de la sandbox ? »       -> sandbox.status            (run by the server, read-only)
  « Change l'adresse de la sandbox pour https://… » -> sandbox.set_url {"url"} (sensitive: explicit confirmation)
  « Relance le tutoriel. »                     -> tutorial.restart
  « Relance la présentation de ClawBot. »      -> story.restart

How an action goes (docs: clawbot/INTERFACE_ACTIONS.md):
1. recognize() reads the message (keywords and phrasings, French and a little English) and returns a Call (one action
   of ACTIONS with structured arguments), a Clarify (short question with clickable answers: ambiguous request,
   several actions at once), a Refusal, or None (not an interface request: the message goes on to the arm's agent).
   When it returns None but the message talks about the interface, the Oreus agent may be asked to pick an action
   from the same closed list (llm_select()); its answer is untrusted data and goes through the same validation.
2. validate_call() checks the action id against ACTIONS and its arguments against a strict schema (unknown fields,
   wrong types or values are refused). The sandbox address must be written in the user's own message and pass
   sandbox_policy.SandboxPolicy.check().
3. A server action (sandbox.status) is run by the server. A client action is registered in the ActionBroker with a
   one-time id; the interface runs it with its own existing mechanism (theme toggle, settings selector, documentation
   dialog, sandbox field, tutorial and story launchers) and acknowledges it with the state it really observes. Only
   then does the server write the confirmation (ActionBroker.ack): an action never reads as done before the
   interface says so, and a state that does not match the request is reported as a failure. A sensitive action
   (sandbox.set_url) first waits for the operator's explicit confirmation (ActionBroker.confirm).

The model never runs code: it can only name an action of ACTIONS with arguments that the schemas accept.
"""
from __future__ import annotations

import json
import re
import threading
import time
import unicodedata
import uuid
from dataclasses import dataclass, field
from typing import Callable, Literal

import requests
from pydantic import BaseModel, ConfigDict, StrictBool, ValidationError

from .sandbox_policy import SandboxPolicy, SandboxURLError

# --- the allow-list --------------------------------------------------------------------------------------------------


class NoArgs(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class ThemeArgs(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    theme: Literal["light", "dark"]


class SelectionModeArgs(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    mode: Literal["manual", "bypass"]


class SandboxUrlArgs(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    url: str


@dataclass(frozen=True)
class ActionSpec:
    id: str
    args: type[BaseModel]
    runner: Literal["client", "server"]  # client: the interface runs it and acknowledges; server: run here
    sensitive: bool = False  # asks the operator's explicit confirmation first
    what: str = ""  # « ouvrir la documentation »: used in failure messages


ACTIONS: dict[str, ActionSpec] = {s.id: s for s in (
    ActionSpec("docs.open", NoArgs, "client", what="ouvrir la documentation"),
    ActionSpec("theme.set", ThemeArgs, "client", what="changer le thème"),
    ActionSpec("selection.set_mode", SelectionModeArgs, "client", what="changer le mode de sélection des objets"),
    ActionSpec("sandbox.status", NoArgs, "server", what="vérifier la sandbox"),
    ActionSpec("sandbox.set_url", SandboxUrlArgs, "client", sensitive=True, what="changer l'adresse de la sandbox"),
    ActionSpec("tutorial.restart", NoArgs, "client", what="relancer le tutoriel"),
    ActionSpec("story.restart", NoArgs, "client", what="relancer la présentation de ClawBot"),
)}

# phrase that requests each action: clickable answers of a question, and the examples of the documentation
PHRASES = {
    ("docs.open", None): "Ouvre la documentation",
    ("theme.set", "dark"): "Passe en mode sombre",
    ("theme.set", "light"): "Passe en mode clair",
    ("selection.set_mode", "bypass"): "Active le Bypass All",
    ("selection.set_mode", "manual"): "Désactive le Bypass All",
    ("sandbox.status", None): "Quel est le statut de la sandbox ?",
    ("tutorial.restart", None): "Relance le tutoriel",
    ("story.restart", None): "Relance la présentation de ClawBot",
}


@dataclass(frozen=True)
class Call:
    action: str
    args: dict = field(default_factory=dict)

    def phrase(self) -> str:
        if self.action == "sandbox.set_url":
            return f"Change l'adresse de la sandbox pour {self.args.get('url', '')}"
        key = next(iter(self.args.values()), None)
        return PHRASES[(self.action, key)]


@dataclass(frozen=True)
class Clarify:
    question: str
    choices: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class Refusal:
    text: str


class ActionRefused(ValueError):
    """The action or its arguments are not allowed: the message is shown to the operator."""


def validate_call(action: object, args: object, message: str, policy: SandboxPolicy) -> Call:
    """The only way to an executable action: id in the allow-list, arguments matching its strict schema, sandbox
    address written in the user's own message and accepted by the security policy."""
    if not isinstance(action, str) or action not in ACTIONS:
        raise ActionRefused("cette action n'est pas autorisée")
    spec = ACTIONS[action]
    if args is None:
        args = {}
    if not isinstance(args, dict):
        raise ActionRefused("arguments invalides")
    try:
        clean = spec.args.model_validate(args).model_dump()
    except ValidationError:
        raise ActionRefused("arguments invalides pour cette action") from None
    if action == "sandbox.set_url":
        url = clean["url"].strip()
        if url not in extract_urls(message):  # never an address the user did not write themselves
            raise ActionRefused("l'adresse doit être écrite telle quelle dans votre message")
        try:
            clean["url"] = policy.check(url).url
        except SandboxURLError as e:
            raise ActionRefused(f"adresse refusée : {e}") from None
    return Call(action, clean)


# --- understanding the request ----------------------------------------------------------------------------------------

def norm(text: str) -> str:
    """Lower case, no accent, apostrophes and hyphens as spaces: « Montre-moi l'écran » -> « montre moi l ecran »."""
    t = unicodedata.normalize("NFD", text.lower())
    t = "".join(c for c in t if unicodedata.category(c) != "Mn")
    t = re.sub(r"[’'`´\-_/]", " ", t)
    return re.sub(r"\s+", " ", t).strip()


URL_RE = re.compile(r"[a-zA-Z][a-zA-Z0-9+.\-]*://[^\s<>\"'«»]+")
BARE_HOST_RE = re.compile(r"\b(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?\b", re.I)
TRAILING = ".,;:!?)]}»\"'"


def extract_urls(text: str) -> list[str]:
    """Absolute addresses written in the message (scheme://…), sentence punctuation removed from their end."""
    out = []
    for m in URL_RE.finditer(text or ""):
        u = m.group(0).rstrip(TRAILING)
        if u and u not in out:
            out.append(u)
    return out


def _w(pattern: str) -> str:
    return rf"\b(?:{pattern})\b"


def _has(pattern: str, t: str) -> bool:
    return re.search(_w(pattern), t) is not None


DOC = r"documentation|doc|docs|manuel|notice"
OPEN = (r"ouvre|ouvrir|ouvrez|montre|montrez|montrer|affiche|afficher|affichez|voir|consulter|consulte|lire|lis|"
        r"donne|accede|acceder|lance|lancer|amene|emmene|veux|voudrais|aimerais|besoin|show|open|ou est|ou trouver|"
        r"ou se trouve|ou puis je trouver")
DARK = r"sombre|noir|noire|nuit|dark|fonce|foncee"
LIGHT = r"clair|claire|blanc|blanche|jour|light|lumineux|lumineuse"
THEME = r"theme|themes|mode|interface|apparence|couleurs?|fond|ecran|affichage|look"
AVERSION = (r"marre|deteste|horreur|aveugle|ebloui|eblouit|eblouis|fatigue|fatigant|agresse|agressif|supporte plus|"
            r"supporte pas|mal aux yeux|pique les yeux|trop|plus du|plus de|ne veux plus|n en veux plus|assez")
BYPASS = r"bypass all|bypass|by pass all|by pass|selection automatique|choix automatique|mode automatique"
MANUAL = r"selection manuelle|mode manuel|manual selection|choix manuel|manuellement|selection a la main"
ON = (r"active|activer|activez|allume|allumer|mets|mettre|met|remets|remettre|passe|passer|bascule|basculer|utilise|"
      r"utiliser|enclenche|reactive|reactiver|retablis|retablir|reviens|revenir|retourne|retourner|choisis|veux|"
      r"enable|turn on|switch to|repasse|repasser")
OFF = (r"desactive|desactiver|desactivez|coupe|couper|eteins|eteindre|arrete|arreter|enleve|enlever|retire|"
       r"retirer|supprime|stop|stoppe|quitte|quitter|sors|sortir|annule|disable|turn off")
SANDBOX = r"sandbox|sand box|bac a sable|bac sable"
ADDRESS = r"adresse|url|lien|serveur|endpoint|host|hote|ip|domaine"
CHANGE = (r"change|changer|changez|modifie|modifier|modifiez|remplace|remplacer|mets|mettre|met|utilise|utiliser|"
          r"passe|passer|configure|configurer|regle|regler|definis|definir|pointe|pointer|bascule|basculer|"
          r"nouvelle|connecte toi|branche|set|use")
STATUS = (r"statut|status|etat|connectee?|connexion|repond|repondre|marche|fonctionne|joignable|en ligne|"
          r"disponible|accessible|ping|verifie|verifier|teste|tester|dispo|allumee|hors ligne|vivante|ok|up")
QUESTION = r"quelle|quel|c est quoi|donne moi|dis moi|rappelle moi"
TUTO = r"tutoriel|tutoriels|tutorial|tuto|guide|visite guidee|didacticiel|prise en main|onboarding"
STORY = r"presentation|story|storytelling|histoire du projet|histoire de clawbot|pitch"
RELAUNCH = (r"relance|relancer|relancez|lance|lancer|lancez|revoir|revois|recommence|recommencer|montre|montrer|"
            r"montrez|demarre|demarrer|refais|refaire|rejoue|rejouer|voir|ouvre|ouvrir|affiche|afficher|reprends|"
            r"reprendre|veux|voudrais|aimerais|suivre|faire|redemarre|redemarrer|remets|remettre|restart|replay|"
            r"start|show|again|encore|nouveau")
HOWTO = (r"comment (?:on )?(?:utilise|utiliser|se sert|servir|s en servir|marche l interface|fonctionne l interface)|"
         r"apprendre a (?:utiliser|me servir)|montre moi comment|explique moi comment (?:utiliser|ca marche)|"
         r"how to use")
TELL_STORY = (r"raconte(?: moi| nous)? (?:le|ce|votre|ton|notre) projet|raconte(?: moi| nous)? l histoire|"
              r"presente(?: moi| nous)? (?:le projet|clawbot|l equipe|ce projet)|tell me (?:about )?the project")
VAGUE_DISCOVER = (r"comment (?:fonctionne|marche) (?:clawbot|l application|l appli|le projet|ce projet|tout ca)|"
                  r"revoir (?:clawbot|l intro|l introduction)|decouvrir clawbot|c est quoi clawbot|"
                  r"qu est ce que clawbot|qu est ce que c est clawbot|presente moi l application")
NEGATION = r"\bne\b[^.?!]*\b(?:pas|jamais)\b|\bn [a-z]+[^.?!]*\b(?:pas|jamais)\b|\bsurtout pas\b|\bdon t\b|\bdo not\b"
SCENE = r"cubes?|plateaux?|boules?|objets?|pieces?|briques?|blocs?|boites?"


def _theme(t: str) -> Call | Clarify | None:
    t = re.sub(r"\b(?:mise|mettre|mets|met|remets|remettre) a jour\b|\ba jour\b|\bau jour le jour\b", " ", t)
    dark, light = _has(DARK, t), _has(LIGHT, t)
    themed = _has(THEME, t) or re.search(r"\ben (?:mode )?(?:sombre|clair|noir|blanc|nuit|jour)\b", t)
    if not (dark or light):
        if _has(r"theme|themes", t) and _has(CHANGE + r"|inverse|inverser|bascule|toggle", t):
            return Clarify("Quel thème voulez-vous : clair ou sombre ?",
                           [PHRASES[("theme.set", "dark")], PHRASES[("theme.set", "light")]])
        return None
    if not themed:
        return None
    if _has(AVERSION, t):  # « J'en ai marre du thème blanc » : the other one
        if light and not dark:
            return Call("theme.set", {"theme": "dark"})
        if dark and not light:
            return Call("theme.set", {"theme": "light"})
    if dark and light:  # « passe du thème clair au thème sombre » : the one after the preposition
        m = re.search(rf"\b(?:au|en|vers|pour|a)\b(?: (?:theme|mode))? ({DARK}|{LIGHT})\b", t)
        if not m:
            return Clarify("Quel thème voulez-vous : clair ou sombre ?",
                           [PHRASES[("theme.set", "dark")], PHRASES[("theme.set", "light")]])
        dark = re.fullmatch(DARK, m.group(1)) is not None
    return Call("theme.set", {"theme": "dark" if dark else "light"})


def _selection(t: str) -> Call | Clarify | None:
    bypass, manual = _has(BYPASS, t), _has(MANUAL, t)
    if not (bypass or manual):
        return None
    on, off = _has(ON, t), _has(OFF, t)
    ask = Clarify("Voulez-vous activer ou désactiver le Bypass All ?",
                  [PHRASES[("selection.set_mode", "bypass")], PHRASES[("selection.set_mode", "manual")]])
    if bypass and manual:  # « passe du Bypass All à la sélection manuelle »
        m = re.search(rf"\b(?:a la|au|en|vers|pour|a)\b(?: (?:la|le|mode))? ({BYPASS}|{MANUAL})\b", t)
        if not m:
            return ask
        return Call("selection.set_mode", {"mode": "bypass" if re.fullmatch(BYPASS, m.group(1)) else "manual"})
    if off == on:  # no verb, or both: ask rather than guess
        return ask
    wants_bypass = (bypass and on) or (manual and off)
    return Call("selection.set_mode", {"mode": "bypass" if wants_bypass else "manual"})


def _sandbox(t: str, raw: str) -> Call | Clarify | Refusal | None:
    if not _has(SANDBOX, t):
        return None
    urls = extract_urls(raw)
    change = _has(CHANGE, t)
    status = _has(STATUS, t)
    if urls:
        if len(urls) > 1:
            return Refusal("Votre message contient plusieurs adresses : indiquez une seule nouvelle adresse de sandbox.")
        if change or not status:
            return Call("sandbox.set_url", {"url": urls[0]})
        return Clarify(f"Voulez-vous remplacer l'adresse de la sandbox par {urls[0]}, ou vérifier la sandbox actuelle ?",
                       [f"Change l'adresse de la sandbox pour {urls[0]}", PHRASES[("sandbox.status", None)]])
    if change and _has(ADDRESS, t):
        bare = BARE_HOST_RE.search(raw)
        hint = f" (par exemple https://{bare.group(0)})" if bare else " (par exemple https://mon-serveur.example)"
        return Clarify("Quelle nouvelle adresse dois-je utiliser pour la sandbox ? Écrivez l'adresse complète" + hint
                       + ".", [])
    if status or (_has(ADDRESS, t) and _has(QUESTION, t)):
        return Call("sandbox.status")
    return None


def _tutorial_story(t: str) -> list[Call | Clarify]:
    out: list[Call | Clarify] = []
    relaunch = _has(RELAUNCH, t)
    if (_has(TUTO, t) and relaunch) or re.search(HOWTO, t):
        out.append(Call("tutorial.restart"))
    if (_has(STORY, t) and relaunch) or re.search(TELL_STORY, t):
        out.append(Call("story.restart"))
    if not out and re.search(VAGUE_DISCOVER, t):
        out.append(Clarify("Voulez-vous le tutoriel de l'interface ou la présentation du projet ClawBot ?",
                           [PHRASES[("tutorial.restart", None)], PHRASES[("story.restart", None)]]))
    return out


def recognize(text: str) -> Call | Clarify | Refusal | None:
    """Interface request in this message, or None when it is not one (a mission for the arm, a display command…)."""
    if not isinstance(text, str) or not text.strip() or len(text) > 1000:
        return None
    t = norm(text)
    found: list[Call | Clarify | Refusal] = []
    if _has(DOC, t) and (_has(OPEN, t) or re.fullmatch(rf"(?:la |les )?(?:{DOC})\W*", t)):
        found.append(Call("docs.open"))
    for part in (_theme(t), _selection(t), _sandbox(t, text)):
        if part is not None:
            found.append(part)
    found += _tutorial_story(t)
    if not found:
        return None
    # a mission that happens to contain a word of the list (« montre-moi le guide du cube rouge »): not for us
    if _has(SCENE, t) and not any(isinstance(f, Call) and f.action.startswith("sandbox") for f in found):
        return None
    if re.search(NEGATION, t) and not any(isinstance(f, Call) and f.action == "theme.set" and _has(AVERSION, t)
                                          for f in found):
        return Refusal("D'accord, je ne change rien.")
    if len(found) > 1:  # several actions in one message: never run incompatible ones together
        calls = [f for f in found if isinstance(f, Call)]
        choices = list(dict.fromkeys(c.phrase() for c in calls))
        for f in found:
            if isinstance(f, Clarify):
                choices += [c for c in f.choices if c not in choices]
        return Clarify("Je ne lance qu'une action à la fois : laquelle voulez-vous ?", choices[:4])
    return found[0]


def mentions_interface(text: str) -> bool:
    """Does the message talk about the interface at all? Only then may the Oreus agent be asked to pick an action."""
    t = norm(text or "")
    return _has(r"documentation|doc|theme|sombre|clair|sandbox|bac a sable|bypass|selection manuelle|tutoriel|tuto|"
                r"presentation|story|interface|apparence|mode nuit|dark mode|light mode", t)


# --- picking an action with the Oreus agent (optional, untrusted) ----------------------------------------------------

LLM_PROMPT = {"role": "system", "content": (
    "Tu choisis UNE action d'interface parmi une liste fermée, pour la demande de l'utilisateur. "
    "Réponds UNIQUEMENT avec un objet JSON, sans texte autour. Formats : "
    '{"action": "<identifiant>", "args": {...}} ; {"action": null} si aucune action ne correspond ; '
    '{"question": "<question courte en français>"} si la demande est ambiguë. '
    "Actions : docs.open {} (ouvrir la documentation) ; theme.set {\"theme\": \"light\" | \"dark\"} ; "
    "selection.set_mode {\"mode\": \"manual\" | \"bypass\"} (bypass = Bypass All) ; sandbox.status {} ; "
    "sandbox.set_url {\"url\": \"<adresse recopiée exactement depuis le message>\"} ; tutorial.restart {} ; "
    "story.restart {} (présentation du projet). N'invente jamais d'adresse, ne propose jamais deux actions, "
    "ni code, ni commande, ni autre action.")}


def llm_select(cfg, text: str, post: Callable | None = None) -> tuple[Call | Clarify | None, dict]:
    """Asks the Oreus agent to pick one action of the allow-list. The answer is parsed as untrusted data: anything
    but {"action": <id>, "args": {…}}, {"action": null} or {"question": "…"} is ignored. Validation (validate_call)
    still happens afterwards, as for a keyword match. Returns (outcome or None, tokens used)."""
    post = post or requests.post
    usage: dict = {}
    try:
        r = post(cfg.oreus_url.rstrip("/") + "/chat/completions",
                 json={"model": cfg.oreus_agent, "stream": False,
                       "messages": [LLM_PROMPT, {"role": "user", "content": text[:1000]}]},
                 headers={"Authorization": f"Bearer {cfg.oreus_api_key}"}, timeout=15, allow_redirects=False)
        if r.status_code != 200:
            return None, usage
        body = r.json()
        u = body.get("usage") or {}
        usage = {"tokens": u.get("total_tokens", 0), "tokens_in": u.get("prompt_tokens", 0),
                 "tokens_out": u.get("completion_tokens", 0)}
        content = str(body["choices"][0]["message"]["content"]).strip()
        answer = json.loads(content.removeprefix("```json").removeprefix("```").removesuffix("```").strip())
    except Exception:  # network, quota, malformed answer: no action
        return None, usage
    if not isinstance(answer, dict):
        return None, usage
    if set(answer) == {"question"} and isinstance(answer["question"], str) and 0 < len(answer["question"]) <= 200:
        return Clarify(answer["question"].strip(), []), usage
    if not set(answer) <= {"action", "args"} or "action" not in answer or answer["action"] is None:
        return None, usage
    if not isinstance(answer["action"], str) or answer["action"] not in ACTIONS:
        return None, usage
    args = answer.get("args") or {}
    return (Call(answer["action"], args) if isinstance(args, dict) else None), usage


# --- one-time pending actions, confirmed by the operator and acknowledged by the interface ----------------------------

ACK_STATE_KEYS = {"docs_open", "theme", "selection_mode", "robot_url", "tutorial", "story"}
ERROR_CODES = {"unavailable", "failed", "mismatch"}


def expected_state(call: Call) -> dict:
    """What the interface must report once the action is really done."""
    a = call.action
    if a == "docs.open":
        return {"docs_open": True}
    if a == "theme.set":
        return {"theme": call.args["theme"]}
    if a == "selection.set_mode":
        return {"selection_mode": call.args["mode"]}
    if a == "sandbox.set_url":
        return {"robot_url": call.args["url"]}
    if a == "tutorial.restart":
        return {"tutorial": "started"}
    if a == "story.restart":
        return {"story": "started"}
    raise ActionRefused("cette action n'est pas exécutée par l'interface")


def success_text(call: Call) -> str:
    a = call.action
    if a == "docs.open":
        return "Documentation ouverte."
    if a == "theme.set":
        return "Thème sombre activé." if call.args["theme"] == "dark" else "Thème clair activé."
    if a == "selection.set_mode":
        if call.args["mode"] == "bypass":
            return ("Bypass All activé : je choisirai moi-même l'objet le plus pertinent, et je vous demanderai encore "
                    "lequel utiliser si je ne peux pas trancher sûrement. Les vérifications de l'agent et du bras "
                    "restent les mêmes.")
        return "Sélection manuelle rétablie : je vous demanderai lequel utiliser quand plusieurs objets correspondent."
    if a == "sandbox.set_url":
        return (f"Adresse de la sandbox remplacée par {call.args['url']} et enregistrée dans ce navigateur. "
                "La connexion est en cours de vérification : l'indicateur « Connecté / Hors ligne » en haut de l'écran "
                "et les paramètres montrent son état réel. Aucun redémarrage n'est nécessaire.")
    if a == "tutorial.restart":
        return "Tutoriel relancé depuis le début."
    if a == "story.restart":
        return "Présentation de ClawBot relancée depuis la première étape."
    return "Action effectuée."


def failure_text(call: Call, code: str) -> str:
    reason = {
        "unavailable": "cette fonction n'est pas disponible dans cette version de l'interface",
        "mismatch": "l'interface n'est pas dans l'état demandé",
        "expired": "la demande a expiré avant d'être appliquée",
        "failed": "l'interface a signalé une erreur",
    }.get(code, "l'interface a signalé une erreur")
    return f"Je n'ai pas pu {ACTIONS[call.action].what} : {reason}. Rien n'a été changé."


@dataclass
class Pending:
    id: str
    call: Call
    state: str  # awaiting_confirmation -> ready -> done | failed ; awaiting_confirmation -> cancelled ; -> expired
    deadline: float


class ActionBroker:
    """One-time ids for the client actions. confirm() and ack() each accept an id once, in the right state and before
    its deadline; anything else is refused. Nothing here touches the interface: it only decides what may be said."""

    def __init__(self, confirm_ttl: float = 120.0, ack_ttl: float = 60.0, clock: Callable[[], float] = time.monotonic):
        self.confirm_ttl, self.ack_ttl, self.clock = confirm_ttl, ack_ttl, clock
        self._items: dict[str, Pending] = {}
        self._lock = threading.Lock()

    def issue(self, call: Call) -> Pending:
        sensitive = ACTIONS[call.action].sensitive
        now = self.clock()
        p = Pending(uuid.uuid4().hex, call, "awaiting_confirmation" if sensitive else "ready",
                    now + (self.confirm_ttl if sensitive else self.ack_ttl))
        with self._lock:
            for k in [k for k, v in self._items.items() if v.deadline < now - 600]:  # forget old ones
                del self._items[k]
            self._items[p.id] = p
        return p

    def _get(self, pid: str) -> Pending:
        p = self._items.get(pid)
        if p is None:
            raise KeyError(pid)
        if p.state in ("awaiting_confirmation", "ready") and self.clock() > p.deadline:
            p.state = "expired"
        return p

    def confirm(self, pid: str, decision: str, revalidate: Callable[[Call], Call]) -> tuple[Pending, str | None]:
        """Operator's answer to a sensitive action. confirm: re-validated (the address may resolve differently now),
        then ready to be applied; cancel: dropped. Returns (pending, error text or None)."""
        with self._lock:
            p = self._get(pid)
            if p.state == "expired":
                return p, "La demande a expiré : rien n'a été changé. Refaites la demande si besoin."
            if p.state != "awaiting_confirmation":
                return p, "Cette demande a déjà reçu une réponse."
            if decision != "confirm":
                p.state = "cancelled"
                return p, None
            try:
                p.call = revalidate(p.call)
            except ActionRefused as e:
                p.state = "failed"
                return p, f"Je n'ai pas appliqué l'adresse : {e}. La configuration reste inchangée."
            p.state = "ready"
            p.deadline = self.clock() + self.ack_ttl
            return p, None

    def ack(self, pid: str, ok: bool, state: dict | None, error: str | None) -> tuple[bool, str]:
        """The interface reports what it really did. Done only if it says so and its state is the one requested."""
        with self._lock:
            p = self._get(pid)
            if p.state == "expired":
                return False, failure_text(p.call, "expired")
            if p.state != "ready":
                raise PermissionError("cette action n'attend pas de confirmation de l'interface")
            if not ok:
                p.state = "failed"
                return False, failure_text(p.call, error if error in ERROR_CODES else "failed")
            want = expected_state(p.call)
            seen = state or {}
            if any(seen.get(k) != v for k, v in want.items()):
                p.state = "failed"
                return False, failure_text(p.call, "mismatch")
            p.state = "done"
            return True, success_text(p.call)


class AckRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    ok: StrictBool
    state: dict[str, str | bool] | None = None
    error: Literal["unavailable", "failed", "mismatch"] | None = None

    def clean_state(self) -> dict:
        s = self.state or {}
        if not set(s) <= ACK_STATE_KEYS or any(isinstance(v, str) and len(v) > 600 for v in s.values()):
            raise ValueError("état inattendu")
        return s


class ConfirmRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    decision: Literal["confirm", "cancel"]


# --- sandbox status (server action, read-only) ------------------------------------------------------------------------

def check_sandbox(url: str, policy: SandboxPolicy, http: requests.Session | None, timeout: float = 5.0,
                  dry_run: bool = False) -> dict:
    """Real status of the sandbox in use: {"status": available | unavailable | unknown, "detail", "url"}.

    Read-only requests only (GET /state/robot, then the top camera if the state is unreadable): never a movement,
    never a command. No redirect is followed; the connection checks the address it really reached."""
    if dry_run:
        return {"status": "available", "url": url,
                "detail": "Mode simulation : la sandbox réelle n'est pas appelée, le simulateur local répond."}
    try:
        checked = policy.check(url)
    except SandboxURLError as e:
        return {"status": "unknown", "url": url,
                "detail": f"L'adresse de la sandbox est refusée par la politique de sécurité ({e}) : je ne l'ai pas "
                          "appelée."}
    http = http or requests.Session()
    base = checked.url

    def get(path: str):
        return http.get(base + path, timeout=timeout, allow_redirects=False)

    try:
        r = get("/state/robot")
    except requests.Timeout:
        return {"status": "unavailable", "url": base,
                "detail": f"La sandbox ne répond pas (aucune réponse en {timeout:.0f} s)."}
    except requests.TooManyRedirects:
        return {"status": "unavailable", "url": base, "detail": "La sandbox a répondu par une redirection, refusée."}
    except requests.RequestException as e:
        forbidden = "adresse interdite" in str(e)
        return {"status": "unavailable" if not forbidden else "unknown", "url": base,
                "detail": "La connexion a été refusée : l'adresse mène à une destination interdite." if forbidden
                else "La sandbox est injoignable (connexion impossible)."}
    if 300 <= r.status_code < 400:
        return {"status": "unavailable", "url": base, "detail": "La sandbox a répondu par une redirection, refusée."}
    if r.status_code == 200:
        try:
            so = (r.json() or {}).get("so101f") or {}
            connected = bool((so.get("status") or {}).get("connected", True))
        except (ValueError, AttributeError):
            connected = True
        if connected:
            return {"status": "available", "url": base, "detail": "La sandbox répond et le bras est connecté."}
        return {"status": "unavailable", "url": base,
                "detail": "La sandbox répond, mais elle indique que le bras n'est pas connecté."}
    # the sandbox answers 500 on /state/robot while the arm rests: the camera says whether it is alive
    try:
        cam = get("/image/top/rgb")
        if cam.status_code == 200:
            return {"status": "available", "url": base,
                    "detail": f"La sandbox répond (caméra du dessus), mais l'état du bras est momentanément illisible "
                              f"(code {r.status_code})."}
    except requests.RequestException:
        pass
    return {"status": "unavailable", "url": base, "detail": f"La sandbox répond en erreur (code {r.status_code})."}


STATUS_LABEL = {"available": "disponible", "unavailable": "indisponible", "unknown": "inconnu"}


def status_text(result: dict) -> str:
    return f"Sandbox {STATUS_LABEL.get(result['status'], 'inconnue')} ({result['url']}) : {result['detail']}"
