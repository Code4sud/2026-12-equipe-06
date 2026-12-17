/**
 * Unit tests for the object selection mode sent to the agent server (pure functions, no browser needed).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_SELECTION_MODE, runRequest, SELECTION_MODES } from "../src/lib/selection.ts";

test("Manual Selection is the default mode", () => {
  assert.equal(DEFAULT_SELECTION_MODE, "manual");
  assert.deepEqual(
    SELECTION_MODES.map((m) => m.id),
    ["manual", "bypass"],
  );
});

test("every instruction carries the selection mode in force", () => {
  assert.deepEqual(runRequest("Prends le cube bleu", "http://sandbox", "bypass"), {
    instruction: "Prends le cube bleu",
    robot_url: "http://sandbox",
    selection_mode: "bypass",
  });
  assert.equal(runRequest("x", "", "manual").selection_mode, "manual");
});
