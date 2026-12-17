import assert from "node:assert/strict";
import { test } from "node:test";
import { formatTokens, summarizeCompute } from "../src/lib/telemetry.ts";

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
