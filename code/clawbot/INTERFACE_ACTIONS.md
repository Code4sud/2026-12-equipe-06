# Interface actions driven by ClawBot

ClawBot can act on a few interface settings when asked in plain French. It can only pick an action from a closed
allow-list. It never runs generated code, JavaScript, shell commands or arbitrary HTTP requests.

Code: `clawbot/interface_actions.py` (allow-list, understanding, validation, pending actions, sandbox status),
`clawbot/sandbox_policy.py` (sandbox address policy), `ui/src/lib/interfaceActions.ts` (execution in the interface).

## Available actions

| Id | Arguments (strict schema) | Run by | Examples |
|---|---|---|---|
| `docs.open` | `{}` | interface | « Ouvre la documentation », « Montre-moi la documentation », « Où est la doc ? » |
| `theme.set` | `{"theme": "light" \| "dark"}` | interface | « Passe en mode sombre », « Remets le thème clair », « J'en ai marre du thème blanc » |
| `selection.set_mode` | `{"mode": "manual" \| "bypass"}` | interface | « Active le Bypass All », « Désactive le Bypass All », « Remets la sélection manuelle » |
| `sandbox.status` | `{}` | server (read-only) | « Quel est le statut de la sandbox ? », « Est-ce que la sandbox est connectée ? », « Vérifie si la sandbox répond » |
| `sandbox.set_url` | `{"url": string}`, **confirmation required** | interface, after confirmation | « Change l'adresse de la sandbox pour https://mon-serveur.example » |
| `tutorial.restart` | `{}` | interface | « Relance le tutoriel », « Je veux revoir le guide », « Montre-moi comment utiliser l'application » |
| `story.restart` | `{}` | interface | « Relance la présentation de ClawBot », « Raconte-moi le projet » |

Every schema is a Pydantic model with `extra="forbid"` and `strict=True`: an unknown field, a wrong type or a value
outside the list is refused. The interface checks the same rules again (`checkInterfaceAction`) before running
anything.

## How a request is handled

1. `POST /run` first passes the message to `interface_actions.recognize()`. This deterministic parser works on the
   normalised text (lower case, no accents) and matches intent families such as nouns, verbs, aversion ("marre du
   thème blanc" means dark), negation and prepositions ("du clair au sombre"). It returns one of the following:
   - a `Call`: one action with its arguments;
   - a `Clarify`: a short question with clickable answers, when the request is ambiguous (« Je veux revoir comment
     fonctionne ClawBot » asks: tutorial or presentation?), when it is incomplete (no address given) or when one
     message asks for several actions (only one action runs per message);
   - a `Refusal`: for example a negation (« Ne passe pas en mode sombre »), or several addresses in one message;
   - `None`: the message is not an interface request. It continues to the display commands, the rules and the arm's
     missions, as before.
2. When the parser returns `None` but the message talks about the interface, and an Oreus key is configured, the
   Oreus agent may be asked to choose an action from the same list (`llm_select()`, fixed system prompt). Its answer
   is treated as untrusted data. Only `{"action": <id>, "args": {…}}`, `{"action": null}` or `{"question": "…"}` are
   read. Anything else is ignored.
3. `validate_call()` is the only way to get an executable action. It checks the id against the allow-list and the
   arguments against the schema. For `sandbox.set_url` it also checks that the address is written word for word in
   the user's message (the model cannot invent one) and that it passes the sandbox policy.
4. Execution depends on who runs the action:
   - **Server action** (`sandbox.status`): the stream first shows « Vérification de la sandbox en cours… », then the
     real result.
   - **Interface action**: the server registers it in the `ActionBroker` with a one-time id (60 s to be applied) and
     sends `{"interface": {"id", "action", "args"}}` in the result line. The interface runs it with its existing
     mechanism (see below), reads back the state actually shown, and reports it with
     `POST /interface-actions/{id}/ack` `{"ok", "state"?, "error"?}`. The server compares that state with the request
     (`expected_state()`) and returns the text shown in the conversation. The text says the action is done only when
     the interface confirms it and its state matches. Otherwise the text says what failed and that nothing changed.
     An id is accepted once. An unknown key in `state`, an unknown error code or an extra field is refused (422).

## Confirmations (sandbox address)

`sandbox.set_url` is sensitive:

1. The address is validated by the server (policy below). The result line carries `interface.confirm: true` and the
   question « Je vais remplacer l'adresse de la sandbox par … Confirmez-vous ce changement ? ».
2. The conversation shows a card with the validated address and two buttons, « Appliquer cette adresse » and
   « Annuler ». Nothing is applied before the operator answers. The server refuses an `ack` on an action that has not
   been confirmed (409).
3. `POST /interface-actions/{id}/confirm` `{"decision": "confirm" | "cancel"}`, within 120 s. On confirm, the server
   validates the address again (DNS may have changed) and returns the action to apply. On cancel or expiry, nothing
   changes. Each id gets one answer only.
4. The interface applies the address with the setter used by the settings window. That means the same persistence
   (`localStorage` key `clawbot:robot`, sent with every request as `robot_url`), and the settings field shows the new
   address. The interface then sends its `ack`. The confirmation says the connection is being checked: the
   « Connecté / Hors ligne » indicator, fed by the existing polling, shows the real status. No restart is needed. The
   address is used from the next request, and ClawBot never says the new sandbox answers before it actually does.

## Sandbox address policy (`sandbox_policy.py`)

It applies to every address the server calls: settings window (`POST /sandbox/check` before saving), ClawBot,
relays (`/robot-state`, `/camera/*`, `/depth-preview`), missions and the status check.

- The address is parsed with `urllib.parse`, not with a regex alone. Only `scheme://host[:port]` is accepted: no
  credentials (`user:pass@`), no path, no query, no fragment, no `;params`, no spaces, control characters or
  backslashes, at most 512 characters.
- IDN host names are encoded with the `idna` codec. Ambiguous numeric hosts (`2130706433`, `0x7f.1`, `127.1`) are
  refused, and IPv4-mapped IPv6 addresses are checked as IPv4.
- A new address must use **https on port 443**.
- Every address the name resolves to must be public (`ipaddress.is_global`). Loopback, private, shared (CGNAT /
  Tailscale), reserved and unspecified ranges are refused, as well as local names (`localhost`, `*.local`,
  `*.internal`, single-label names…).
- **Explicit exceptions, server-side only** (`.env`, never from the browser or from ClawBot):
  - The host:port of `IQ_API_URL` is always allowed. This keeps the hackathon sandbox, a plain-http Tailscale host
    on port 3013, working.
  - `IQ_SANDBOX_ALLOWED_HOSTS` adds entries: `host`, `host:port` or `*.suffix[:port]`.
  - `IQ_SANDBOX_ALLOW_PRIVATE=1`, for local development only, accepts private addresses and plain http.
- **Refused in every case**: cloud metadata endpoints (`169.254.169.254`, `fd00:ec2::254`, `100.100.100.200`,
  `metadata.google.internal`…), link-local, multicast and unspecified addresses, even for an allowed host or with
  the development flag.
- **Redirects**: never followed. The relays and the status check use `allow_redirects=False` and a session with
  `max_redirects = 0`. The arm's API client (`clawbot/api.py`) treats any 3xx as an error.
- **DNS rebinding**: the connections opened by the relays and the status check (`guarded_session()`) check the
  address they actually reached, and close the connection if it is not allowed.
- Error messages never repeat a secret. An address with credentials is refused, and the credentials are not echoed
  back.

## Sandbox status

`check_sandbox()` sends only read-only requests to the sandbox in use (the `robot_url` of the request): `GET
/state/robot`, then `GET /image/top/rgb` if the state cannot be read (the sandbox answers 500 while the arm is at
rest). It never sends a movement or a command, never follows a redirect, and times out after 5 s. Possible results:

- `available`: the sandbox answers and the arm is connected, or the camera answers while the state cannot be read.
- `unavailable`: the arm is disconnected, there is an error code, a timeout, a refused connection or a redirect.
- `unknown`: the address is refused by the policy, so it was not called.

While the check runs, the conversation shows « en cours de vérification ». In `serve --dry-run`, the result says
that the simulator answers and that the real sandbox is not called.

## Frontend / backend synchronisation

There is no second state. Each action goes through the handler that the interface already uses for the same
setting, and the reported state is read from that same source:

| Action | Interface mechanism | State read back |
|---|---|---|
| `docs.open` | the documentation `<dialog>` of the « ? » button (its ref now belongs to `App`) | `dialog.open` |
| `theme.set` | `setTheme` of the header toggle (persisted under `clawbot:theme`) | `document.documentElement.dataset.theme` |
| `selection.set_mode` | `setSelectionMode` of the settings selector | the selector's state |
| `sandbox.set_url` | `setRobotUrl` of the settings field (persisted under `clawbot:robot`) | the address in force |
| `tutorial.restart`, `story.restart` | the existing launchers (`restartTutorial`, `restartStory` of `InterfaceHost`) | the launcher reports that it started from the first step |

`performInterfaceAction()` waits up to 1.5 s for the screen to show the requested state, then reports what it
observed. A state that does not match is reported as a failure (`mismatch`).

When the sandbox is offline, the composer stays usable. The request is sent with `interface_only: true`: ClawBot
still answers interface requests (status, address, theme…), but it refuses to start a mission or load a scenario.

## Tests

- `python -m pytest tests/test_interface_actions.py -q` covers the policy (malformed URLs, schemes, credentials,
  ports, private, internal and metadata addresses, ambiguous IPs, DNS answers, exceptions, redirects and the
  connection-time check against a local 127.0.0.1 server), understanding (phrasings, ambiguity, several actions,
  negation), strict validation, the Oreus agent (mocked) limited to the allow-list, the broker (one-time ids,
  expiry, confirmation) and the HTTP routes end to end. The sandbox and Oreus are mocked, and missions are replaced
  by a fake that fails if called, so the arm can never move.
- `cd ui; npm test` (`tests/interfaceActions.test.ts`) covers the check of what the server sends, execution through
  the handlers, the observed state, the server report and network failures.
- `node ui/qa/interface-actions-qa.mjs` runs in a real browser against
  `IQ_SANDBOX_ALLOWED_HOSTS=sandbox-b.example python -m clawbot serve --dry-run` (simulation: no sandbox, no arm).

## Known limitations

- **Tutorial and story**: their launchers are not on `main` yet (they come with the interactive tutorial and Story
  presentation pull requests). Until then, ClawBot answers that the function is not available in this version and
  nothing is launched. Once they are merged, connect them in `App.tsx` with
  `restartTutorial: () => { startTutorial(); return true; }` and
  `restartStory: () => { replayStory(); return true; }` in `interfaceHost`. The story does not start the tutorial
  afterwards: only the existing first-visit behaviour does.
- Understanding relies mostly on phrasing patterns, which cover the formulations listed above and their common
  variants. The optional Oreus fallback only runs for messages that talk about the interface, and only when a key
  is configured.
- Missions sent to the sandbox validate the address and refuse redirects, but their connections do not check the
  address they reached again. Only the relays and the status check do.
- The pending actions are kept in the server's memory (one server, one arm). They are lost on restart, which only
  makes them expire.
- Nothing is stored server-side: the sandbox address, the theme and the selection mode stay in the browser, as
  before.
