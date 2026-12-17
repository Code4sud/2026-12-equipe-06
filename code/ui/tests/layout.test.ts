import { test } from "node:test";
import assert from "node:assert/strict";
import { applyStatsCommand, dashboardLayout, hasStatistics, statsVisible } from "../src/lib/layout.ts";
import { summarizeCompute } from "../src/lib/telemetry.ts";
import type { RobotState } from "../src/lib/types.ts";

const robot: RobotState = {
  connected: true, mode: "sim", moving: false, state: "", x: 0.2, y: 0, z: 0.1,
  roll: null, pitch: null, yaw: null, gripper: null,
};
const none = summarizeCompute([]);

test("the four camera / statistics combinations give the expected layout", () => {
  assert.equal(dashboardLayout(true, true), "cameras");
  assert.equal(dashboardLayout(true, false), "cameras");
  assert.equal(dashboardLayout(false, true), "statistics");
  assert.equal(dashboardLayout(false, false), "chat");
});

test("statistics exist from the sandbox state or from agent work only", () => {
  assert.equal(hasStatistics(null, none), false);
  assert.equal(hasStatistics(robot, none), true);
  assert.equal(hasStatistics(null, summarizeCompute([{ event: "plan" }])), true);
  assert.equal(hasStatistics(null, summarizeCompute([{ event: "status" }])), false);
});

test("statistics visibility follows the layout, the tab only matters with cameras", () => {
  assert.equal(statsVisible("cameras", true, true), true);
  assert.equal(statsVisible("cameras", true, false), false);
  assert.equal(statsVisible("cameras", false, true), false); // no empty panel
  assert.equal(statsVisible("statistics", true, false), true); // shown directly, preference ignored
  assert.equal(statsVisible("chat", false, true), false);
});

test("agent display commands set the statistics preference, other results keep it", () => {
  assert.equal(applyStatsCommand(true, { stats: false }), false);
  assert.equal(applyStatsCommand(false, { stats: true }), true);
  assert.equal(applyStatsCommand(true, undefined), true);
  assert.equal(applyStatsCommand(false, {}), false);
});
