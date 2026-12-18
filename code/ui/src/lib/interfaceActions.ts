/**
 * Interface actions requested from ClawBot (« Passe en mode sombre », « Active le Bypass All »…).
 *
 * The agent server recognises the request, validates it against its allow-list (clawbot/interface_actions.py) and
 * sends one action with a one-time id. The interface checks it again here (known action, exact arguments), runs it
 * with the mechanism it already uses for the same setting (theme toggle, settings selector, documentation dialog,
 * sandbox field, tutorial and story launchers), reads back the state really shown and reports it to the server
 * (POST /interface-actions/{id}/ack). The confirmation shown in the conversation is the server's answer to that
 * report: an action never reads as done before the interface has really done it.
 *
 * Nothing here evaluates code or opens an address: an unknown action or an unexpected argument is refused.
 */
import { checkSandboxUrl } from "./settings.ts";
import type { SelectionMode } from "./selection.ts";

export type Theme = "light" | "dark";

export type InterfaceCall =
  | { id: string; action: "docs.open"; args: Record<string, never> }
  | { id: string; action: "theme.set"; args: { theme: Theme } }
  | { id: string; action: "selection.set_mode"; args: { mode: SelectionMode } }
  | { id: string; action: "sandbox.set_url"; args: { url: string } }
  | { id: string; action: "tutorial.restart"; args: Record<string, never> }
  | { id: string; action: "story.restart"; args: Record<string, never> };

export type InterfaceActionId = InterfaceCall["action"];

/** What the interface really shows, reported to the server (only the key of the action at hand is sent). */
export interface ObservedState {
  docs_open?: boolean;
  theme?: string;
  selection_mode?: string;
  robot_url?: string;
  tutorial?: "started";
  story?: "started";
}

export type AckBody =
  | { ok: true; state: ObservedState }
  | { ok: false; error: "unavailable" | "failed" | "mismatch"; state?: ObservedState };

/** The interface's own handlers: each one is the mechanism the interface already uses for that setting. */
export interface InterfaceHost {
  openDocs: () => void;
  setTheme: (theme: Theme) => void;
  setSelectionMode: (mode: SelectionMode) => void;
  setRobotUrl: (url: string) => void;
  /** existing launchers; absent when this build of the interface has no tutorial / story. They return true once started. */
  restartTutorial?: () => boolean;
  restartStory?: () => boolean;
  /** state on screen right now (read from the DOM and the app state, after the change was rendered) */
  readState: () => ObservedState;
}

const ARG_KEYS: Record<InterfaceActionId, string[]> = {
  "docs.open": [],
  "theme.set": ["theme"],
  "selection.set_mode": ["mode"],
  "sandbox.set_url": ["url"],
  "tutorial.restart": [],
  "story.restart": [],
};

/** Accepts only an action of the allow-list, with exactly its arguments; throws otherwise (nothing is run). */
export function checkInterfaceAction(raw: unknown): InterfaceCall {
  if (typeof raw !== "object" || raw === null) throw new Error("action illisible");
  const r = raw as { id?: unknown; action?: unknown; args?: unknown };
  if (typeof r.id !== "string" || !/^[0-9a-f]{32}$/.test(r.id)) throw new Error("identifiant d'action invalide");
  if (typeof r.action !== "string" || !Object.hasOwn(ARG_KEYS, r.action)) throw new Error("action non autorisée");
  const action = r.action as InterfaceActionId;
  const args = r.args ?? {};
  if (typeof args !== "object" || args === null || Array.isArray(args)) throw new Error("arguments invalides");
  const keys = Object.keys(args);
  const want = ARG_KEYS[action];
  if (keys.length !== want.length || !keys.every((k) => want.includes(k))) throw new Error("arguments inattendus");
  const a = args as Record<string, unknown>;
  if (action === "theme.set" && a.theme !== "light" && a.theme !== "dark") throw new Error("thème inconnu");
  if (action === "selection.set_mode" && a.mode !== "manual" && a.mode !== "bypass") throw new Error("mode inconnu");
  if (action === "sandbox.set_url") {
    const checked = typeof a.url === "string" ? checkSandboxUrl(a.url) : null;
    if (!checked?.ok || checked.value !== a.url) throw new Error("adresse de sandbox invalide");
  }
  return { id: r.id, action, args } as InterfaceCall;
}

/** The state the interface must show once the action is done (same rule as the server's expected_state). */
export function expectedState(call: InterfaceCall): ObservedState {
  switch (call.action) {
    case "docs.open":
      return { docs_open: true };
    case "theme.set":
      return { theme: call.args.theme };
    case "selection.set_mode":
      return { selection_mode: call.args.mode };
    case "sandbox.set_url":
      return { robot_url: call.args.url };
    case "tutorial.restart":
      return { tutorial: "started" };
    case "story.restart":
      return { story: "started" };
  }
}

export function matches(seen: ObservedState, want: ObservedState): boolean {
  return (Object.keys(want) as (keyof ObservedState)[]).every((k) => seen[k] === want[k]);
}

const nextFrame = () =>
  new Promise<void>((resolve) => {
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => setTimeout(resolve, 0));
    else setTimeout(resolve, 16);
  });

/**
 * Runs one checked action with the interface's own handler, then waits (up to `timeoutMs`) until the screen shows the
 * requested state and returns what it really shows. The server compares it with the request.
 */
export async function performInterfaceAction(
  call: InterfaceCall,
  host: InterfaceHost,
  { timeoutMs = 1500, wait = nextFrame }: { timeoutMs?: number; wait?: () => Promise<void> } = {},
): Promise<AckBody> {
  const want = expectedState(call);
  const keys = Object.keys(want) as (keyof ObservedState)[];
  const pick = (s: ObservedState): ObservedState => Object.fromEntries(keys.map((k) => [k, s[k]])) as ObservedState;
  try {
    switch (call.action) {
      case "docs.open":
        host.openDocs();
        break;
      case "theme.set":
        host.setTheme(call.args.theme);
        break;
      case "selection.set_mode":
        host.setSelectionMode(call.args.mode);
        break;
      case "sandbox.set_url":
        host.setRobotUrl(call.args.url);
        break;
      case "tutorial.restart":
      case "story.restart": {
        const launch = call.action === "tutorial.restart" ? host.restartTutorial : host.restartStory;
        if (!launch) return { ok: false, error: "unavailable" };
        // the launcher is the observation: it reports whether it really started (from the first step)
        return launch() ? { ok: true, state: want } : { ok: false, error: "failed" };
      }
    }
  } catch {
    return { ok: false, error: "failed" };
  }
  const deadline = Date.now() + timeoutMs;
  let seen = pick(host.readState());
  while (!matches(seen, want) && Date.now() < deadline) {
    await wait();
    seen = pick(host.readState());
  }
  return matches(seen, want) ? { ok: true, state: seen } : { ok: false, error: "mismatch", state: seen };
}

/** Reports what the interface did; the server answers the text shown in the conversation. */
export async function ackInterfaceAction(id: string, body: AckBody): Promise<{ ok: boolean; text: string }> {
  const res = await fetch(`/interface-actions/${id}/ack`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || typeof data?.text !== "string") throw new Error(data?.detail ?? `HTTP ${res.status}`);
  return { ok: data.ok === true, text: data.text };
}

/** Operator's answer to a sensitive action (sandbox address). Confirmed: the server sends the action to apply. */
export async function confirmInterfaceAction(
  id: string,
  decision: "confirm" | "cancel",
): Promise<{ status: string; text?: string; action?: unknown }> {
  const res = await fetch(`/interface-actions/${id}/confirm`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ decision }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || typeof data?.status !== "string") throw new Error(data?.detail ?? `HTTP ${res.status}`);
  return {
    status: data.status,
    text: typeof data.text === "string" ? data.text : undefined,
    action: data.status === "ready" ? { id: data.id, action: data.action, args: data.args } : undefined,
  };
}

/**
 * Whole client side of an action: check, run, report. Always ends with a text for the conversation, never with a
 * success that the server did not confirm.
 */
export async function runInterfaceAction(raw: unknown, host: InterfaceHost): Promise<{ ok: boolean; text: string }> {
  let call: InterfaceCall;
  try {
    call = checkInterfaceAction(raw);
  } catch (err) {
    const id = (raw as { id?: unknown } | null)?.id;
    if (typeof id === "string" && /^[0-9a-f]{32}$/.test(id)) {
      await ackInterfaceAction(id, { ok: false, error: "failed" }).catch(() => undefined);
    }
    return { ok: false, text: `Action refusée par l'interface (${(err as Error).message}) : rien n'a été changé.` };
  }
  const body = await performInterfaceAction(call, host);
  try {
    return await ackInterfaceAction(call.id, body);
  } catch (err) {
    return {
      ok: false,
      text: body.ok
        ? `L'interface a appliqué la demande, mais le serveur n'a pas pu la confirmer (${(err as Error).message}).`
        : `Je n'ai pas pu appliquer la demande, et le serveur n'a pas pu être prévenu (${(err as Error).message}).`,
    };
  }
}
