/**
 * Interface actions asked from ClawBot (lib/interfaceActions.ts): strict check of what the server sends, execution
 * through the interface's own handlers, and a report built from the state really shown. Offline: fetch and the
 * interface are fakes.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  checkInterfaceAction,
  confirmInterfaceAction,
  expectedState,
  performInterfaceAction,
  runInterfaceAction,
  type InterfaceHost,
  type ObservedState,
} from "../src/lib/interfaceActions.ts";

const ID = "0123456789abcdef0123456789abcdef";
const noWait = () => Promise.resolve();

/** A fake interface: each handler changes the state the way the real one does (or not, when `broken`). */
function fakeHost(broken: Partial<Record<keyof ObservedState, boolean>> = {}) {
  const state: ObservedState = { docs_open: false, theme: "light", selection_mode: "manual", robot_url: "http://a" };
  const calls: string[] = [];
  const host: InterfaceHost = {
    openDocs: () => {
      calls.push("docs");
      if (!broken.docs_open) state.docs_open = true;
    },
    setTheme: (t) => {
      calls.push(`theme:${t}`);
      if (!broken.theme) state.theme = t;
    },
    setSelectionMode: (m) => {
      calls.push(`mode:${m}`);
      if (!broken.selection_mode) state.selection_mode = m;
    },
    setRobotUrl: (u) => {
      calls.push(`url:${u}`);
      if (!broken.robot_url) state.robot_url = u;
    },
    readState: () => ({ ...state }),
  };
  return { host, state, calls };
}

test("only allow-listed actions with their exact arguments are accepted", () => {
  assert.deepEqual(checkInterfaceAction({ id: ID, action: "theme.set", args: { theme: "dark" } }), {
    id: ID,
    action: "theme.set",
    args: { theme: "dark" },
  });
  assert.equal(checkInterfaceAction({ id: ID, action: "docs.open", args: {} }).action, "docs.open");
  assert.equal(checkInterfaceAction({ id: ID, action: "story.restart" }).action, "story.restart");
  const refused: unknown[] = [
    null,
    "theme.set",
    { id: ID, action: "eval", args: { code: "alert(1)" } },
    { id: ID, action: "toString", args: {} },
    { id: ID, action: "__proto__", args: {} },
    { id: "../../x", action: "docs.open", args: {} },
    { id: ID, action: "theme.set", args: { theme: "blue" } },
    { id: ID, action: "theme.set", args: { theme: "dark", onload: "x" } },
    { id: ID, action: "theme.set", args: ["dark"] },
    { id: ID, action: "selection.set_mode", args: { mode: "auto" } },
    { id: ID, action: "docs.open", args: { url: "https://x" } },
    { id: ID, action: "sandbox.set_url", args: { url: "javascript:alert(1)" } },
    { id: ID, action: "sandbox.set_url", args: { url: "https://x.example/?a=1" } },
    { id: ID, action: "sandbox.set_url", args: { url: "https://x.example/" } }, // not the normalised value
  ];
  for (const raw of refused) assert.throws(() => checkInterfaceAction(raw), Error, JSON.stringify(raw));
});

test("each action runs through the interface's own handler and reports the state really shown", async () => {
  const cases = [
    [{ id: ID, action: "docs.open", args: {} }, "docs", { docs_open: true }],
    [{ id: ID, action: "theme.set", args: { theme: "dark" } }, "theme:dark", { theme: "dark" }],
    [{ id: ID, action: "selection.set_mode", args: { mode: "bypass" } }, "mode:bypass", { selection_mode: "bypass" }],
    [{ id: ID, action: "sandbox.set_url", args: { url: "https://b.example" } }, "url:https://b.example", { robot_url: "https://b.example" }],
  ] as const;
  for (const [raw, call, state] of cases) {
    const { host, calls } = fakeHost();
    const body = await performInterfaceAction(checkInterfaceAction(raw), host, { wait: noWait });
    assert.deepEqual(calls, [call]);
    assert.deepEqual(body, { ok: true, state }); // only the key of this action is reported
  }
});

test("a state that does not follow is reported as a mismatch, never as a success", async () => {
  const { host } = fakeHost({ theme: true });
  const body = await performInterfaceAction(checkInterfaceAction({ id: ID, action: "theme.set", args: { theme: "dark" } }), host, {
    wait: noWait,
    timeoutMs: 5,
  });
  assert.deepEqual(body, { ok: false, error: "mismatch", state: { theme: "light" } });
});

test("tutorial and story: unavailable without a launcher, failed when it does not start, started otherwise", async () => {
  const tutorial = checkInterfaceAction({ id: ID, action: "tutorial.restart", args: {} });
  const story = checkInterfaceAction({ id: ID, action: "story.restart", args: {} });
  const { host } = fakeHost();
  assert.deepEqual(await performInterfaceAction(tutorial, host), { ok: false, error: "unavailable" });
  assert.deepEqual(await performInterfaceAction(story, host), { ok: false, error: "unavailable" });
  let starts = 0;
  const withLaunchers: InterfaceHost = {
    ...host,
    restartTutorial: () => {
      starts += 1;
      return true;
    },
    restartStory: () => false,
  };
  assert.deepEqual(await performInterfaceAction(tutorial, withLaunchers), { ok: true, state: expectedState(tutorial) });
  assert.equal(starts, 1);
  assert.deepEqual(await performInterfaceAction(story, withLaunchers), { ok: false, error: "failed" });
  const throwing: InterfaceHost = {
    ...host,
    openDocs: () => {
      throw new Error("boom");
    },
  };
  assert.deepEqual(await performInterfaceAction(checkInterfaceAction({ id: ID, action: "docs.open" }), throwing), {
    ok: false,
    error: "failed",
  });
});

/* ---------- with the server (fetch mocked) ---------- */

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function mockFetch(answer: (url: string, body: unknown) => { status?: number; json: unknown } | Error) {
  const sent: { url: string; body: unknown }[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    sent.push({ url, body });
    const a = answer(url, body);
    if (a instanceof Error) throw a;
    return new Response(JSON.stringify(a.json), { status: a.status ?? 200 });
  }) as typeof fetch;
  return sent;
}

test("the confirmation shown is the server's answer to the interface's report", async () => {
  const sent = mockFetch(() => ({ json: { ok: true, text: "Thème sombre activé." } }));
  const { host } = fakeHost();
  const out = await runInterfaceAction({ id: ID, action: "theme.set", args: { theme: "dark" } }, host);
  assert.deepEqual(out, { ok: true, text: "Thème sombre activé." });
  assert.deepEqual(sent, [{ url: `/interface-actions/${ID}/ack`, body: { ok: true, state: { theme: "dark" } } }]);
});

test("a refused action is reported as failed and nothing runs", async () => {
  const sent = mockFetch(() => ({ json: { ok: false, text: "x" } }));
  const { host, calls } = fakeHost();
  const out = await runInterfaceAction({ id: ID, action: "shell.exec", args: { cmd: "id" } }, host);
  assert.equal(out.ok, false);
  assert.match(out.text, /refusée/);
  assert.deepEqual(calls, []);
  assert.deepEqual(sent, [{ url: `/interface-actions/${ID}/ack`, body: { ok: false, error: "failed" } }]);
});

test("when the server cannot be told, the text says so instead of claiming success", async () => {
  mockFetch(() => new Error("réseau coupé"));
  const { host, state } = fakeHost();
  const out = await runInterfaceAction({ id: ID, action: "selection.set_mode", args: { mode: "bypass" } }, host);
  assert.equal(out.ok, false);
  assert.match(out.text, /n'a pas pu la confirmer/);
  assert.equal(state.selection_mode, "bypass"); // applied on screen, and said as such
});

test("confirmation answers: ready carries the action to apply, cancel carries the server text", async () => {
  mockFetch((_url, body) =>
    (body as { decision: string }).decision === "confirm"
      ? { json: { status: "ready", id: ID, action: "sandbox.set_url", args: { url: "https://b.example" } } }
      : { json: { status: "cancelled", text: "Changement annulé." } },
  );
  assert.deepEqual(await confirmInterfaceAction(ID, "confirm"), {
    status: "ready",
    text: undefined,
    action: { id: ID, action: "sandbox.set_url", args: { url: "https://b.example" } },
  });
  assert.deepEqual(await confirmInterfaceAction(ID, "cancel"), { status: "cancelled", text: "Changement annulé.", action: undefined });
  mockFetch(() => ({ status: 404, json: { detail: "action inconnue" } }));
  await assert.rejects(confirmInterfaceAction(ID, "confirm"), /action inconnue/);
});
