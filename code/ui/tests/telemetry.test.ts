import assert from "node:assert/strict";
import { test } from "node:test";
import { formatEur, formatTokens, formatWh, summarizeCompute, tokenRecap } from "../src/lib/telemetry.ts";

const sp = (s: string) => s.replace(/\s/g, " ");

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
  assert.ok(Math.abs(c.totalEur - (4023 * 0.15 + 65 * 0.6) / 1e6) < 1e-12);
  // 65 output tokens × 4 GPUs × 4.42e-5 Wh
  assert.ok(Math.abs(c.totalWh - 65 * 4 * 4.42e-5) < 1e-12);
});

test("formatters group digits and keep two significant digits", () => {
  assert.equal(sp(formatTokens(4088)), "4 088");
  assert.equal(sp(formatEur(0.0003336)), "0,00033 €");
  assert.equal(sp(formatWh(0.006188)), "0,0062 Wh");
});

test("tokenRecap lists the tokens of each Oreus call of one request, with cost and energy", () => {
  assert.equal(
    sp(tokenRecap([{ tokens: 2119, tokens_in: 2084, tokens_out: 35 }])),
    "Tokens Oreus : 2 119 (1 appel) · ≈ 0,00033 € · ≈ 0,0062 Wh",
  );
  assert.match(sp(tokenRecap([{ tokens: 1969 }, {}, { tokens: 2119 }])), /^Tokens Oreus : 4 088 \(2 appels : 1 969 \+ 2 119\)/);
  assert.equal(tokenRecap([{}]), "Tokens Oreus : 0 (aucun appel à l'agent Oreus)");
});
