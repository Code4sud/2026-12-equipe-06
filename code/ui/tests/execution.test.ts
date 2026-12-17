/**
 * Unit tests for the execution status and the stop request (pure functions, mocked fetch, no browser, no arm).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isTerminal,
  nextStatus,
  requestCancel,
  STATUS_LABEL,
  stoppableRuns,
  stopPending,
} from "../src/lib/execution.ts";
import type { ChatMessage } from "../src/lib/types.ts";

const msg = (id: number, runId: string | undefined, status: ChatMessage["status"]): ChatMessage => ({
  id,
  role: "agent",
  text: "",
  runId,
  status,
});

test("the six statuses have a French label and three of them are final", () => {
  assert.deepEqual(Object.keys(STATUS_LABEL), ["pending", "running", "cancelling", "cancelled", "completed", "failed"]);
  assert.equal(STATUS_LABEL.cancelled, "Arrêtée");
  assert.equal(STATUS_LABEL.cancelling, "Annulation en cours…");
  assert.ok(isTerminal("cancelled") && isTerminal("completed") && isTerminal("failed"));
  assert.ok(!isTerminal("pending") && !isTerminal("running") && !isTerminal("cancelling") && !isTerminal(undefined));
});

test("a stopped command never comes back, whatever arrives late", () => {
  assert.equal(nextStatus("cancelled", "running"), "cancelled");
  assert.equal(nextStatus("cancelled", "completed"), "cancelled"); // never shown as a success
  assert.equal(nextStatus("cancelling", "running"), "cancelling"); // a stale status line does not undo the stop
  assert.equal(nextStatus("cancelling", "cancelled"), "cancelled");
  // the command ended just before the stop: its real result stands
  assert.equal(nextStatus("cancelling", "completed"), "completed");
  assert.equal(nextStatus(undefined, "pending"), "pending");
  assert.equal(nextStatus("pending", "running"), "running");
});

test("the stop button targets only this window's queued or running commands", () => {
  const messages = [
    msg(1, "a", "completed"),
    msg(2, "b", "running"),
    msg(3, "c", "pending"),
    msg(4, "d", "cancelling"),
    msg(5, undefined, undefined), // an immediate answer (display command): nothing to stop
    msg(6, "e", "cancelled"),
  ];
  assert.deepEqual(stoppableRuns(messages), ["b", "c"]);
  assert.ok(stopPending(messages));
  assert.deepEqual(stoppableRuns([msg(1, "a", "completed")]), []);
  assert.ok(!stopPending([msg(1, "a", "completed")]));
});

test("the stop request names the execution and returns the server's status", async () => {
  const calls: { url: string; method?: string }[] = [];
  const fake = (async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method });
    return new Response(JSON.stringify({ run_id: "ab12", status: "cancelled" }), { status: 200 });
  }) as typeof fetch;
  const answer = await requestCancel("ab12", fake);
  assert.deepEqual(calls, [{ url: "/runs/ab12/cancel", method: "POST" }]);
  assert.equal(answer.status, "cancelled");
});

test("a refused or malformed stop answer is an error, never a silent success", async () => {
  const notFound = (async () =>
    new Response(JSON.stringify({ detail: "exécution inconnue" }), { status: 404 })) as typeof fetch;
  await assert.rejects(requestCancel("zz", notFound), /exécution inconnue/);
  const garbage = (async () => new Response(JSON.stringify({ status: "ok" }), { status: 200 })) as typeof fetch;
  await assert.rejects(requestCancel("zz", garbage), /invalide/);
});
