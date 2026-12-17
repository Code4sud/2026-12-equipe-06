import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyStatsCommand,
  dashboardLayout,
  DEFAULT_LAYOUT_PRESET,
  hasStatistics,
  isLayoutPreset,
  LAYOUT_PRESETS,
  presetAfterCommand,
  presetAllowsStats,
  presetLayout,
  statsVisible,
} from "../src/lib/layout.ts";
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

test("layout presets: chat only by default, each preset shows only what it includes", () => {
  assert.equal(DEFAULT_LAYOUT_PRESET, "chat");
  assert.deepEqual(LAYOUT_PRESETS.map((p) => p.id), ["chat", "cameras", "full"]);
  // chat only: never a side area, whatever is available
  assert.equal(presetLayout("chat", true, true), "chat");
  // chatbot + cameras: cameras when one delivers images, never the statistics, no empty camera area
  assert.equal(presetLayout("cameras", true, true), "cameras");
  assert.equal(presetLayout("cameras", false, true), "chat");
  assert.equal(presetAllowsStats("cameras"), false);
  // full: the availability rules of the dashboard
  assert.equal(presetLayout("full", true, true), "cameras");
  assert.equal(presetLayout("full", false, true), "statistics");
  assert.equal(presetLayout("full", false, false), "chat");
  assert.equal(presetAllowsStats("full"), true);
  assert.equal(isLayoutPreset("full"), true);
  assert.equal(isLayoutPreset("grid"), false);
});

test("agent show commands bring hidden elements on screen, hide commands keep the preset", () => {
  assert.equal(presetAfterCommand("chat", { stats: true }), "full");
  assert.equal(presetAfterCommand("cameras", { stats: true }), "full");
  assert.equal(presetAfterCommand("chat", { cameras: ["gripper"], show: true }), "cameras");
  assert.equal(presetAfterCommand("full", { cameras: ["gripper"], show: true }), "full");
  assert.equal(presetAfterCommand("full", { stats: false }), "full");
  assert.equal(presetAfterCommand("chat", { cameras: ["all"], show: false }), "chat");
  assert.equal(presetAfterCommand("cameras", undefined), "cameras");
});
