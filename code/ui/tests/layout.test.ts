import { test } from "node:test";
import assert from "node:assert/strict";
import {
  activePreset,
  checkCommand,
  dashboardLayout,
  DEFAULT_LAYOUT_PRESET,
  describeDisplayChange,
  displayReducer,
  hasStatistics,
  initialDisplay,
  isLayoutPreset,
  LAYOUT_PRESETS,
  layoutLabel,
  visibleLayout,
  type DisplayCommand,
  type DisplayState,
  type LayoutPreset,
} from "../src/lib/layout.ts";
import { summarizeCompute } from "../src/lib/telemetry.ts";
import type { RobotState } from "../src/lib/types.ts";

const robot: RobotState = {
  connected: true, mode: "sim", moving: false, state: "", x: 0.2, y: 0, z: 0.1,
  roll: null, pitch: null, yaw: null, gripper: null,
};
const none = summarizeCompute([]);
const both = { cameras: true, stats: true };

const start = (preset: LayoutPreset = "chat"): DisplayState => initialDisplay(preset, ["top"]);
const card = (s: DisplayState, preset: LayoutPreset) => displayReducer(s, { type: "preset", preset });
const say = (s: DisplayState, command: DisplayCommand) => displayReducer(s, { type: "command", command, source: "agent" });
const pair = (s: DisplayState) => [s.cameras, s.stats];
/** applies a command and returns the new state with ClawBot's confirmation */
function talk(s: DisplayState, command: DisplayCommand) {
  const after = say(s, command);
  return { after, text: describeDisplayChange(s, after, both) };
}

/* ---------- availability (unchanged rules) ---------- */

test("the four camera / statistics combinations give the expected layout", () => {
  assert.equal(dashboardLayout(true, true), "cameras");
  assert.equal(dashboardLayout(true, false), "cameras");
  assert.equal(dashboardLayout(false, true), "statistics");
  assert.equal(dashboardLayout(false, false), "chat");
});

test("statistics exist from the sandbox state or from agent work only", () => {
  assert.equal(hasStatistics(null, none), false);
  assert.equal(hasStatistics(robot, none), true);
  assert.equal(hasStatistics(null, { ...none, perceptions: 1 }), true);
});

test("a wanted section with nothing to show leaves no empty area", () => {
  const full = start("full");
  assert.equal(visibleLayout(full, true, true), "cameras");
  assert.equal(visibleLayout(full, false, true), "statistics");
  assert.equal(visibleLayout(full, false, false), "chat");
  assert.equal(visibleLayout(start("chat"), true, true), "chat");
});

/* ---------- presets and persistence ---------- */

test("three presets only, chat only by default", () => {
  assert.deepEqual(LAYOUT_PRESETS.map((p) => p.id), ["chat", "cameras", "full"]);
  assert.equal(DEFAULT_LAYOUT_PRESET, "chat");
  assert.equal(isLayoutPreset("full"), true);
  assert.equal(isLayoutPreset("statistics"), false);
  assert.equal(isLayoutPreset(null), false);
});

test("at load only the saved default applies, temporary changes are not restored", () => {
  for (const p of LAYOUT_PRESETS) {
    const s = initialDisplay(p.id, []);
    assert.equal(s.preset, p.id);
    assert.equal(activePreset(s), p.id);
    assert.deepEqual(s.feeds, ["top"]);
    assert.equal(s.source, "init");
  }
});

test("a card click is applied at once and becomes the new default", () => {
  const s = card(say(start("chat"), { stats: true }), "cameras");
  assert.equal(s.preset, "cameras");
  assert.equal(activePreset(s), "cameras");
  assert.equal(s.source, "settings");
});

test("agent changes select the matching card but never change the saved default", () => {
  const s = say(start("chat"), { cameras: true });
  assert.equal(activePreset(s), "cameras");
  assert.equal(s.preset, "chat");
  assert.equal(s.source, "agent");
});

/* ---------- scenarios A to H ---------- */

test("A: cameras from chat only -> Chatbot + caméras", () => {
  const { after, text } = talk(start("chat"), { cameras: true });
  assert.equal(activePreset(after), "cameras");
  assert.equal(text, "Les caméras sont maintenant affichées. L'affichage est passé en mode Chatbot + caméras.");
});

test("B: statistics from chat only -> Chatbot + statistiques, cameras stay hidden", () => {
  const { after, text } = talk(start("chat"), { stats: true });
  assert.equal(after.cameras, false);
  assert.equal(after.stats, true);
  assert.equal(activePreset(after), null); // custom: no predefined card represents it
  assert.equal(visibleLayout(after, true, true), "statistics");
  assert.equal(layoutLabel(after), "Chatbot + statistiques");
  assert.match(text, /^Les statistiques sont maintenant affichées\. .*configuration personnalisée/);
});

test("bug: « Chatbot uniquement » then the spec's sequence keeps cameras and statistics independent", () => {
  // 1-4: chat only, « Affiche uniquement les statistiques » ({cameras: false, stats: true} from the server)
  let s = say(start("chat"), { cameras: false, stats: true });
  assert.deepEqual([s.cameras, s.stats], [false, true]);
  assert.equal(visibleLayout(s, true, true), "statistics");
  assert.equal(activePreset(s), null);
  // 5-6: « Affiche les caméras »: the three elements, the full card is selected again
  s = say(s, { cameras: true });
  assert.deepEqual([s.cameras, s.stats], [true, true]);
  assert.equal(activePreset(s), "full");
  assert.equal(visibleLayout(s, true, true), "cameras");
  // 7-8: « Masque les caméras »: the statistics stay
  s = say(s, { cameras: false });
  assert.deepEqual([s.cameras, s.stats], [false, true]);
  assert.equal(visibleLayout(s, true, true), "statistics");
  // 9-10: « Masque les statistiques »: the chat takes the whole space, the « Chatbot » card again
  s = say(s, { stats: false });
  assert.equal(visibleLayout(s, true, true), "chat");
  assert.equal(activePreset(s), "chat");
  assert.equal(s.preset, "chat"); // the saved default never changed
});

test("custom layouts from the spec table", () => {
  assert.deepEqual(pair(say(start("full"), { cameras: false, stats: false })), [false, false]); // chatbot only
  assert.deepEqual(pair(say(start("full"), { cameras: true, stats: false })), [true, false]); // only the cameras
  assert.deepEqual(pair(say(start("chat"), { cameras: false, stats: true })), [false, true]); // only the statistics
  assert.deepEqual(pair(say(start("chat"), { cameras: true, stats: true })), [true, true]); // cameras and statistics
  assert.deepEqual(pair(say(start("cameras"), { cameras: false })), [false, false]); // hide cameras, no stats before
  assert.deepEqual(pair(say(start("full"), { stats: false })), [true, false]); // hide statistics, cameras stay
});

test("C: cameras and statistics -> full layout", () => {
  const { after, text } = talk(start("chat"), { cameras: true, stats: true });
  assert.equal(activePreset(after), "full");
  assert.match(text, /^Les caméras et les statistiques sont maintenant affichées\./);
});

test("D: hiding the cameras keeps the statistics alone, without empty area", () => {
  const { after, text } = talk(start("full"), { cameras: false });
  assert.equal(after.cameras, false);
  assert.equal(after.stats, true);
  assert.equal(activePreset(after), null); // custom: no card checked
  assert.equal(visibleLayout(after, true, true), "statistics");
  assert.match(text, /^Les caméras sont masquées\. .*configuration personnalisée/);
  // stats already hidden: back to chat only
  const fromCams = talk(start("cameras"), { cameras: false });
  assert.equal(activePreset(fromCams.after), "chat");
  assert.equal(fromCams.text, "Les caméras sont masquées. Tu affiches maintenant uniquement ClawBot.");
});

test("E: hiding the statistics -> cameras layout, or chat only without cameras", () => {
  const { after, text } = talk(start("full"), { stats: false });
  assert.equal(activePreset(after), "cameras");
  assert.equal(text, "Les statistiques sont masquées. L'affichage est passé en mode Chatbot + caméras.");
  const custom = say(start("full"), { cameras: false });
  assert.equal(activePreset(say(custom, { stats: false })), "chat");
});

test("F and G: chatbot only / everything but the chatbot hidden", () => {
  const { after, text } = talk(start("full"), { cameras: false, stats: false });
  assert.equal(activePreset(after), "chat");
  assert.equal(text, "Les caméras et les statistiques sont masquées. Tu affiches maintenant uniquement ClawBot.");
});

test("H: showing again what was hidden", () => {
  const hidden = say(start("full"), { cameras: false, stats: false });
  assert.equal(activePreset(say(hidden, { cameras: true })), "cameras");
  assert.equal(activePreset(say(hidden, { cameras: true, stats: true })), "full");
  assert.equal(activePreset(say(say(start("full"), { cameras: false }), { cameras: true })), "full");
});

test("essential scenario: chat only, show both, hide cameras, hide statistics too", () => {
  let s = card(start("full"), "chat");
  assert.equal(activePreset(s), "chat");
  s = say(s, { cameras: true, stats: true });
  assert.equal(activePreset(s), "full");
  s = say(s, { cameras: false });
  assert.equal(s.stats, true);
  assert.equal(activePreset(s), null);
  assert.equal(visibleLayout(s, true, true), "statistics");
  const last = talk(s, { stats: false });
  assert.equal(activePreset(last.after), "chat");
  assert.match(last.text, /Tu affiches maintenant uniquement ClawBot\./);
  assert.equal(last.after.preset, "chat"); // the saved default never moved
});

/* ---------- successive, contradictory and invalid commands ---------- */

test("successive and contradictory commands always land on the last request", () => {
  let s = start("chat");
  for (const c of [{ cameras: true }, { cameras: false }, { stats: true }, { stats: false }, { cameras: true }] as DisplayCommand[]) {
    s = say(s, c);
  }
  assert.deepEqual([s.cameras, s.stats], [true, false]);
  const twice = say(say(start("chat"), { cameras: true }), { cameras: true });
  assert.equal(describeDisplayChange(say(start("chat"), { cameras: true }), twice, both),
    "L'affichage est déjà en mode Chatbot + caméras : rien à changer.");
});

test("camera feeds: showing one shows the section, hiding the last one hides it", () => {
  let s = say(start("chat"), { feeds: { names: ["gripper"], show: true } });
  assert.equal(s.cameras, true);
  assert.deepEqual(s.feeds, ["top", "gripper"]);
  s = say(s, { feeds: { names: ["top", "gripper"], show: false } });
  assert.equal(s.cameras, false);
  assert.deepEqual(s.feeds, ["top"]); // back with the default feed next time
  assert.deepEqual(say(start("cameras"), { feeds: { names: ["all"], show: true } }).feeds, ["top", "gripper", "depth"]);
});

test("an invalid command is refused and changes nothing", () => {
  assert.throws(() => checkCommand(null));
  assert.throws(() => checkCommand({}));
  assert.throws(() => checkCommand({ cameras: "yes" }));
  assert.throws(() => checkCommand({ feeds: { names: ["roof"], show: true } }));
  assert.deepEqual(checkCommand({ stats: false }), { stats: false });
});

test("the confirmation says when a wanted section has nothing to show yet", () => {
  const s = start("chat");
  const after = say(s, { cameras: true });
  assert.match(describeDisplayChange(s, after, { cameras: false, stats: false }), /Aucune caméra ne transmet d'image/);
});
