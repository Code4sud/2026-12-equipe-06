import assert from "node:assert/strict";
import { test } from "node:test";
import { formatTokens, summarizeCompute, tokenRecap } from "../src/lib/telemetry.ts";

test("summarizeCompute sums the real Oreus tokens carried by log entries", () => {
  const c = summarizeCompute([
    { event: "intent", tokens: 1969 },
    { event: "reasoning" },
    { event: "intent", tokens: 2119 },
    { event: "plan" },
  ]);
  assert.equal(c.totalTokens, 4088);
  assert.equal(c.oreusCalls, 2);
  assert.equal(c.planifications, 3);
});

test("formatTokens groups digits", () => {
  assert.equal(formatTokens(4088).replace(/\s/g, " "), "4 088");
});

test("tokenRecap lists the tokens of each Oreus call of one request", () => {
  const sp = (s: string) => s.replace(/\s/g, " ");
  assert.equal(sp(tokenRecap([{ tokens: 1969 }, {}, { tokens: 2119 }])), "Tokens Oreus : 4 088 (2 appels : 1 969 + 2 119)");
  assert.equal(sp(tokenRecap([{ tokens: 2134 }])), "Tokens Oreus : 2 134 (1 appel)");
  assert.equal(tokenRecap([{}]), "Tokens Oreus : 0 (aucun appel à l'agent Oreus)");
});
