/**
 * Unit tests for the interactive tutorial logic (lib/tutorial.ts) and its preference cookie (lib/cookies.ts):
 * step resolution and fallbacks, forward-only navigation, bubble placement, first-visit scheduling, persistence
 * with and without cookies. No browser: a minimal fake document and storage.
 */
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  availableSteps,
  markTutorialSeen,
  nextState,
  openScene,
  placeBubble,
  resolveStep,
  scheduleFirstVisit,
  sceneChange,
  spotlightRect,
  stepReachable,
  STORY_END_EVENT,
  TOUR_START,
  TUTORIAL_COOKIE,
  tutorialSeen,
  type Rect,
  type StepDefinition,
  type TourScene,
} from "../src/lib/tutorial.ts";
import { readFlag, writeFlag } from "../src/lib/cookies.ts";

/* ---------- fake browser ---------- */

const jar = new Map<string, string>();
let cookiesBlocked = false;
let storyOnScreen = false;
const store = new Map<string, string>();
const listeners = new Map<string, Set<() => void>>();

const fakeDocument = {
  get cookie() {
    if (cookiesBlocked) return "";
    return [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
  },
  set cookie(raw: string) {
    if (cookiesBlocked) return;
    const [pair, ...attrs] = raw.split(";").map((p) => p.trim());
    const [name, value] = pair.split("=");
    if (attrs.includes("Max-Age=0")) jar.delete(name);
    else jar.set(name, value);
  },
  querySelector: (sel: string) => (sel === "[data-clawbot-story]" && storyOnScreen ? {} : null),
};

const g = globalThis as Record<string, unknown>;
g.document = fakeDocument;
g.location = { protocol: "http:" };
g.window = {
  localStorage: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  },
  setTimeout: (fn: () => void) => {
    fn();
    return 1;
  },
  clearTimeout: () => undefined,
  addEventListener: (type: string, fn: () => void) => {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type)!.add(fn);
  },
  removeEventListener: (type: string, fn: () => void) => listeners.get(type)?.delete(fn),
};
const fire = (type: string) => [...(listeners.get(type) ?? [])].forEach((fn) => fn());

beforeEach(() => {
  jar.clear();
  store.clear();
  listeners.clear();
  cookiesBlocked = false;
  storyOnScreen = false;
  writeFlag(TUTORIAL_COOKIE, false);
  writeFlag("clawbot_story_seen", false);
});

/* ---------- persistence ---------- */

test("the tutorial cookie is a dedicated first-party flag, kept apart from the story's", () => {
  assert.equal(tutorialSeen(), false);
  assert.equal(markTutorialSeen(), "cookie");
  assert.equal(jar.get(TUTORIAL_COOKIE), "1");
  assert.equal(tutorialSeen(), true);
  // the story presentation keeps its own state
  assert.equal(readFlag("clawbot_story_seen"), false);
  writeFlag("clawbot_story_seen", true);
  writeFlag(TUTORIAL_COOKIE, false);
  assert.equal(readFlag("clawbot_story_seen"), true);
  assert.equal(tutorialSeen(), false);
});

test("without cookies the choice falls back to local storage, and never throws", () => {
  cookiesBlocked = true;
  assert.equal(markTutorialSeen(), "storage");
  assert.equal(store.get(TUTORIAL_COOKIE), "1");
  assert.equal(tutorialSeen(), true);
});

test("with neither cookies nor storage the choice holds for the page only", () => {
  cookiesBlocked = true;
  const win = g.window as Record<string, unknown>;
  const saved = win.localStorage;
  Object.defineProperty(win, "localStorage", { get: () => { throw new Error("blocked"); }, configurable: true });
  try {
    assert.equal(markTutorialSeen(), "memory");
    assert.equal(tutorialSeen(), true);
  } finally {
    Object.defineProperty(win, "localStorage", { value: saved, configurable: true, writable: true });
  }
});

/* ---------- first visit ---------- */

test("first visit: offered at once when there is no story presentation", () => {
  let started = 0;
  scheduleFirstVisit(() => started++);
  assert.equal(started, 1);
});

test("first visit: offered after the story presentation ends, not before", () => {
  storyOnScreen = true;
  let started = 0;
  scheduleFirstVisit(() => started++);
  assert.equal(started, 0);
  fire(STORY_END_EVENT);
  assert.equal(started, 1);
});

test("later visits: never offered again once finished, skipped or closed", () => {
  markTutorialSeen();
  let started = 0;
  scheduleFirstVisit(() => started++);
  fire(STORY_END_EVENT);
  assert.equal(started, 0);
});

test("a tutorial dismissed while the story was on screen is not offered when the story ends", () => {
  storyOnScreen = true;
  let started = 0;
  scheduleFirstVisit(() => started++);
  markTutorialSeen();
  fire(STORY_END_EVENT);
  assert.equal(started, 0);
});

/* ---------- step resolution ---------- */

const el = (shown: boolean) => ({ shown }) as unknown as Element;
const shownCheck = (e: Element | null): e is Element => Boolean(e && (e as unknown as { shown: boolean }).shown);

const STEPS: StepDefinition<string>[] = [
  { id: "chat", variants: [{ targets: ["composer"], content: "chat" }] },
  {
    id: "stats",
    variants: [
      { targets: ["statistics"], content: "open" },
      { targets: ["statistics-toggle"], content: "tab" },
      { targets: ["settings"], content: "explain" },
    ],
  },
  { id: "cameras", variants: [{ targets: ["cameras"], content: "cams" }] },
];

function finder(present: Record<string, boolean>) {
  return (sel: string) => {
    const id = /data-tour="([^"]+)"/.exec(sel)?.[1] ?? "";
    return id in present ? el(present[id]) : null;
  };
}

test("a step uses its first variant on screen, then its fallbacks", () => {
  assert.equal(resolveStep(STEPS[1], finder({ statistics: true, settings: true }), shownCheck)?.content, "open");
  assert.equal(resolveStep(STEPS[1], finder({ statistics: false, "statistics-toggle": true, settings: true }), shownCheck)?.content, "tab");
  assert.equal(resolveStep(STEPS[1], finder({ settings: true }), shownCheck)?.content, "explain");
});

test("a step with nothing on screen is unavailable, never pointed at", () => {
  assert.equal(resolveStep(STEPS[2], finder({ cameras: false }), shownCheck), null);
  assert.deepEqual(availableSteps(STEPS, finder({ composer: true, settings: true }), shownCheck), ["chat", "stats"]);
});

/* ---------- navigation ---------- */

test("navigation only moves forward and skips unavailable steps", () => {
  const avail = (i: number) => i !== 1;
  let s = nextState(TOUR_START, 3, avail);
  assert.deepEqual(s, { phase: "step", index: 0 });
  s = nextState(s, 3, avail);
  assert.deepEqual(s, { phase: "step", index: 2 });
  s = nextState(s, 3, avail);
  assert.equal(s.phase, "outro");
  assert.equal(nextState(s, 3, avail).phase, "closed");
});

test("with no step available the intro leads straight to the conclusion, nobody is stuck", () => {
  assert.equal(nextState(TOUR_START, 3, () => false).phase, "outro");
});

/* ---------- windows: documentation and settings ---------- */

const DOCS: TourScene = { id: "docs", opener: "docs", dialog: "docs-dialog" };
const SETTINGS: TourScene = { id: "settings", opener: "settings", dialog: "settings-dialog" };
const TOUR: StepDefinition<string>[] = [
  { id: "chat", variants: [{ targets: ["composer"], content: "chat" }] },
  { id: "docs-open", opens: DOCS, variants: [{ targets: ["docs"], content: "?" }] },
  { id: "docs-tabs", scene: DOCS, variants: [{ targets: ["docs-tabs"], content: "tabs" }] },
  { id: "settings-open", opens: SETTINGS, variants: [{ targets: ["settings"], content: "button" }] },
  { id: "settings-layout", scene: SETTINGS, variants: [{ targets: ["settings-layout"], content: "layout" }] },
];

/** A page where each anchor is shown or not, and each dialog open or not. */
function page(present: Record<string, boolean>, open: Record<string, boolean> = {}) {
  return (sel: string) => {
    const id = /data-tour="([^"]+)"/.exec(sel)?.[1] ?? "";
    if (id in open) return { open: open[id], shown: open[id] } as unknown as Element;
    return id in present ? el(present[id]) : null;
  };
}

test("a step of a closed window counts when the window's button is on screen: the tour will open it", () => {
  const find = page({ composer: true, docs: true, settings: true, "docs-tabs": false }, { "docs-dialog": false });
  assert.equal(stepReachable(TOUR[2], { find, shown: shownCheck }), true);
  // no ? button on screen (or not rendered): the window cannot be opened, its steps are skipped
  const noButton = page({ composer: true, settings: true });
  assert.equal(stepReachable(TOUR[1], { find: noButton, shown: shownCheck }), false);
  assert.equal(stepReachable(TOUR[2], { find: noButton, shown: shownCheck }), false);
});

test("once its window is open, a step needs its own element", () => {
  const open = page({ docs: true, "docs-tabs": true }, { "docs-dialog": true });
  assert.equal(stepReachable(TOUR[2], { find: open, shown: shownCheck, open: "docs" }), true);
  const empty = page({ docs: true, "docs-tabs": false }, { "docs-dialog": true });
  assert.equal(stepReachable(TOUR[2], { find: empty, shown: shownCheck, open: "docs" }), false);
});

test("a window closed by the user skips the rest of its part, the tour goes on after it", () => {
  const find = page({ composer: true, docs: true, settings: true, "settings-layout": true });
  const dismissed = new Set(["docs"]);
  const available = (i: number) => stepReachable(TOUR[i], { find, shown: shownCheck, dismissed });
  // from the ? step, the documentation steps are skipped: next is the settings button
  assert.deepEqual(nextState({ phase: "step", index: 1 }, TOUR.length, available), { phase: "step", index: 3 });
});

test("windows between two steps: the one left behind closes, the one needed opens, the same one stays", () => {
  assert.deepEqual(sceneChange(null, DOCS), { open: DOCS });
  assert.deepEqual(sceneChange(DOCS, DOCS), {});
  assert.deepEqual(sceneChange(DOCS, SETTINGS), { close: DOCS, open: SETTINGS });
  assert.deepEqual(sceneChange(SETTINGS, undefined), { close: SETTINGS });
  assert.deepEqual(sceneChange(null, undefined), {});
});

test("the open window is found among the ones the tour uses", () => {
  assert.equal(openScene(TOUR, page({}, { "docs-dialog": false, "settings-dialog": true }))?.id, "settings");
  assert.equal(openScene(TOUR, page({}, { "docs-dialog": false, "settings-dialog": false })), null);
});

/* ---------- placement ---------- */

const VIEW = { w: 1280, h: 800 };
const BUBBLE = { w: 340, h: 260 };
const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test("the bubble goes below a small element near the top (settings button)", () => {
  const target = { x: 1150, y: 10, w: 40, h: 40 };
  const p = placeBubble(target, BUBBLE, VIEW);
  assert.equal(p.side, "bottom");
  assert.ok(p.x + BUBBLE.w <= VIEW.w - 12, "stays inside the viewport");
  assert.ok(!overlaps({ x: p.x, y: p.y, ...BUBBLE }, target));
});

test("the bubble goes above an element at the bottom (composer)", () => {
  const target = { x: 100, y: 700, w: 700, h: 80 };
  const p = placeBubble(target, BUBBLE, VIEW);
  assert.equal(p.side, "top");
  assert.ok(!overlaps({ x: p.x, y: p.y, ...BUBBLE }, target));
});

test("the bubble goes beside a full-height column (conversation)", () => {
  const target = { x: 0, y: 52, w: 800, h: 748 };
  const p = placeBubble(target, BUBBLE, VIEW);
  assert.equal(p.side, "right");
  assert.ok(!overlaps({ x: p.x, y: p.y, ...BUBBLE }, target));
});

test("an element as large as the screen: the bubble stays inside the viewport", () => {
  const target = { x: 4, y: 4, w: 1272, h: 792 };
  const p = placeBubble(target, BUBBLE, VIEW);
  assert.equal(p.side, "over");
  assert.ok(p.x >= 12 && p.y >= 12 && p.x + BUBBLE.w <= VIEW.w - 12 && p.y + BUBBLE.h <= VIEW.h - 12);
});

test("mobile: the bubble never leaves the screen", () => {
  const phone = { w: 390, h: 844 };
  const bubble = { w: 366, h: 300 };
  for (const target of [
    { x: 340, y: 8, w: 36, h: 36 },
    { x: 0, y: 700, w: 390, h: 140 },
    { x: 0, y: 52, w: 390, h: 500 },
  ]) {
    const p = placeBubble(target, bubble, phone);
    assert.ok(p.x >= 12 - 0.5 && p.x + bubble.w <= phone.w - 12 + 0.5, `x inside for ${JSON.stringify(target)}`);
    assert.ok(p.y >= 12 - 0.5 && p.y + (p.maxH ?? bubble.h) <= phone.h - 12 + 0.5, `y inside for ${JSON.stringify(target)}`);
  }
});

test("mobile: an element in the middle gets a shortened bubble that does not cover it", () => {
  const phone = { w: 390, h: 844 };
  const target = { x: 4, y: 380, w: 382, h: 150 };
  const p = placeBubble(target, { w: 366, h: 480 }, phone);
  assert.equal(p.side, "top");
  assert.ok(p.maxH !== undefined && p.maxH >= 200);
  assert.ok(p.y + (p.maxH ?? 0) <= target.y, "ends above the element");
});

test("the spotlight pads the element and is clamped to the viewport", () => {
  assert.deepEqual(spotlightRect({ x: 100, y: 100, w: 50, h: 20 }, VIEW), { x: 94, y: 94, w: 62, h: 32 });
  assert.deepEqual(spotlightRect({ x: -20, y: 0, w: 1400, h: 900 }, VIEW), { x: 4, y: 4, w: 1272, h: 792 });
});
