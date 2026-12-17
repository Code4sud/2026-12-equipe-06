/**
 * Unit tests for the settings window logic: input validation and the agent server contract (fetch mocked).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkAgentId,
  checkEndpoint,
  checkSandboxUrl,
  loadAgentSettings,
  saveAgentSettings,
  type AgentSettings,
} from "../src/lib/settings.ts";

test("a valid sandbox address is normalised (spaces and trailing slash removed)", () => {
  assert.deepEqual(checkSandboxUrl("  http://paiper-sandox.tail21cccc.ts.net:3013/ "), {
    ok: true,
    value: "http://paiper-sandox.tail21cccc.ts.net:3013",
  });
  assert.deepEqual(checkSandboxUrl("https://10.0.0.4:3013"), { ok: true, value: "https://10.0.0.4:3013" });
});

test("invalid sandbox addresses get an explicit message", () => {
  const error = (raw: string) => {
    const r = checkSandboxUrl(raw);
    assert.equal(r.ok, false);
    return r.ok ? "" : r.error;
  };
  assert.match(error(""), /obligatoire/);
  assert.match(error("paiper-sandox:3013"), /http:\/\/ ou https:\/\/|adresse complète/);
  assert.match(error("sandbox"), /adresse complète/);
  assert.match(error("ftp://sandbox:21"), /http:\/\/ ou https:\/\//);
  assert.match(error("http://sand box:3013"), /espace/);
  assert.match(error("http://sandbox:3013/?x=1"), /paramètre/);
});

test("endpoint and agent identifier follow the server rules", () => {
  assert.deepEqual(checkEndpoint("https://app.oreus.ai/api/v1/external/inference/"), {
    ok: true,
    value: "https://app.oreus.ai/api/v1/external/inference",
  });
  assert.equal(checkEndpoint("app.oreus.ai").ok, false);
  assert.deepEqual(checkAgentId(" hackathon-team-6.iqclawbot.1 "), { ok: true, value: "hackathon-team-6.iqclawbot.1" });
  assert.equal(checkAgentId("").ok, false);
  assert.equal(checkAgentId("mon agent").ok, false);
  assert.equal(checkAgentId("x".repeat(201)).ok, false);
});

const SETTINGS: AgentSettings = {
  oreus_url: "https://app.oreus.ai/api/v1/external/inference",
  oreus_agent: "team.agent.1",
  robot_url: "http://sandbox:3013",
  oreus_key: true,
  transcription: false,
  dry_run: true,
};

function mockFetch(status: number, body: unknown, calls: { url: string; init?: RequestInit }[]) {
  return (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
}

test("settings are read from GET /settings", async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  assert.deepEqual(await loadAgentSettings(mockFetch(200, SETTINGS, calls)), SETTINGS);
  assert.equal(calls[0].url, "/settings");
});

test("saving sends only the editable fields with PUT /settings", async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  const saved = await saveAgentSettings(
    { oreus_url: "https://oreus.example/v1", oreus_agent: "team.agent.2" },
    mockFetch(200, { ...SETTINGS, oreus_agent: "team.agent.2", persisted: true, warning: null }, calls),
  );
  assert.equal(saved.persisted, true);
  assert.equal(calls[0].init?.method, "PUT");
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), {
    oreus_url: "https://oreus.example/v1",
    oreus_agent: "team.agent.2",
  });
});

test("a refused save surfaces the server message", async () => {
  await assert.rejects(
    saveAgentSettings({ oreus_url: "x", oreus_agent: "y" }, mockFetch(422, { detail: "L'endpoint doit être…" }, [])),
    /L'endpoint doit être…/,
  );
  await assert.rejects(loadAgentSettings(mockFetch(500, null, [])), /erreur HTTP 500/);
});
