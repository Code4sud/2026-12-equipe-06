import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatDateTime,
  formatEnergy,
  formatEur,
  formatTokens,
  formatWh,
  responseMetadata,
  summarizeCompute,
} from "../src/lib/telemetry.ts";

const sp = (s: string) => s.replace(/\s/g, " ");
const close = (a: number | null, b: number) => assert.ok(a !== null && Math.abs(a - b) < 1e-12, `${a} ≠ ${b}`);

test("summarizeCompute sums the real Oreus tokens carried by log entries, with cost and energy", () => {
  const c = summarizeCompute([
    { event: "intent", tokens: 1969, tokens_in: 1939, tokens_out: 30 },
    { event: "reasoning" },
    { event: "intent", tokens: 2119, tokens_in: 2084, tokens_out: 35 },
    { event: "plan" },
  ]);
  assert.equal(c.totalTokens, 4088);
  assert.equal(c.oreusCalls, 2);
  assert.equal(c.planifications, 3);
  // 4023 input × 0.15 €/M + 65 output × 0.60 €/M
  close(c.totalEur, (4023 * 0.15 + 65 * 0.6) / 1e6);
  // 65 output tokens × 4 GPUs × 4.42e-5 Wh
  close(c.totalWh, 65 * 4 * 4.42e-5);
});

test("formatters group digits and keep two significant digits", () => {
  assert.equal(sp(formatTokens(4088)), "4 088");
  assert.equal(sp(formatEur(0.0003336)), "0,00033 €");
  assert.equal(sp(formatWh(0.006188)), "0,0062 Wh");
});

test("formatEnergy switches to kWh at the relevant scale", () => {
  assert.equal(sp(formatEnergy(0.006188)), "0,0062 Wh");
  assert.equal(sp(formatEnergy(12.4)), "12 Wh");
  assert.equal(sp(formatEnergy(1234)), "1,2 kWh");
});

test("formatDateTime gives the French date and the time to the second", () => {
  const ms = new Date(2026, 11, 17, 20, 41, 7).getTime(); // local time
  assert.match(sp(formatDateTime(ms)), /^17 déc\. 2026,? (à )?20:41:07$/);
});

test("responseMetadata gives the same cost and energy as the statistics panel", () => {
  const log = [{ tokens: 1969, tokens_in: 1939, tokens_out: 30 }, { tokens: 2119, tokens_in: 2084, tokens_out: 35 }];
  const m = responseMetadata(log, 1);
  const c = summarizeCompute(log.map((e) => ({ event: "intent", ...e })));
  assert.equal(m.costEur, c.totalEur);
  assert.equal(m.energyWh, c.totalWh);
  assert.equal(m.tokens, c.totalTokens);
});

test("responseMetadata: one answer with real usage, measured tokens and labelled estimates", () => {
  const at = Date.UTC(2026, 11, 17, 19, 41, 7);
  const m = responseMetadata(
    [{}, { tokens: 1969, tokens_in: 1939, tokens_out: 30 }, {}, { tokens: 2119, tokens_in: 2084, tokens_out: 35 }],
    at,
  );
  assert.equal(m.at, at);
  assert.equal(m.calls, 2);
  assert.equal(m.tokens, 4088);
  assert.equal(m.tokensIn, 4023);
  assert.equal(m.tokensOut, 65);
  close(m.costEur, (4023 * 0.15 + 65 * 0.6) / 1e6);
  close(m.energyWh, 65 * 4 * 4.42e-5);
});

test("responseMetadata: different answers keep their own figures", () => {
  const a = responseMetadata([{ tokens: 100, tokens_in: 90, tokens_out: 10 }], 1);
  const b = responseMetadata([{ tokens: 2000, tokens_in: 1000, tokens_out: 1000 }], 2);
  assert.equal(a.tokens, 100);
  assert.equal(b.tokens, 2000);
  close(a.costEur, (90 * 0.15 + 10 * 0.6) / 1e6);
  close(b.costEur, (1000 * 0.15 + 1000 * 0.6) / 1e6);
});

test("responseMetadata: no usage means unavailable, never a made-up zero", () => {
  const m = responseMetadata([{}, {}]);
  assert.equal(m.at, null);
  assert.equal(m.calls, 0);
  assert.equal(m.tokens, null);
  assert.equal(m.tokensIn, null);
  assert.equal(m.costEur, null);
  assert.equal(m.energyWh, null);
});

test("responseMetadata: a total without the input/output split gives the tokens but no cost or energy", () => {
  const m = responseMetadata([{ tokens: 500 }, { tokens: 300, tokens_in: 250, tokens_out: 50 }], 5);
  assert.equal(m.tokens, 800);
  assert.equal(m.tokensIn, null);
  assert.equal(m.tokensOut, null);
  assert.equal(m.costEur, null);
  assert.equal(m.energyWh, null);
});
