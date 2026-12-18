/**
 * Interactive tutorial: navigation logic, independent of the step content (components/tutorial/steps.tsx) and of
 * the rendering (components/tutorial/Tutorial.tsx).
 *
 * - A step points at real interface elements through stable `data-tour` attributes, never fixed coordinates.
 * - A step has ordered variants: the first one whose element is on screen is used (statistics open, then their
 *   tab, then the settings button with an explanation). A step with no variant on screen is skipped.
 * - A step may live in a window of the dashboard (documentation, settings): its scene. The tutorial opens that
 *   window for real through its own button when the step is entered, and closes it when the tour leaves it. A
 *   window closed by the user ends its part of the tour: the next steps outside it follow, nothing is lost.
 * - Navigation only moves forward; the run can be closed at any time.
 * - Persistence: a dedicated cookie, independent of the story presentation (lib/cookies.ts).
 */
import { readFlag, writeFlag } from "./cookies.ts";

/** Dedicated cookie of the tutorial (the story presentation has its own: clawbot_story_seen). */
export const TUTORIAL_COOKIE = "clawbot_tutorial_seen";
/** Attribute carried by the story presentation while it is on screen, and the event it sends when it closes. */
export const STORY_ATTRIBUTE = "data-clawbot-story";
export const STORY_END_EVENT = "clawbot:story-end";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Size {
  w: number;
  h: number;
}

/** Selector of a stable tutorial anchor: `[data-tour="composer"]`. */
export const tourTarget = (id: string) => `[data-tour="${id}"]`;

/* ---------- step resolution ---------- */

export interface StepVariant<C> {
  /** anchor ids tried in order (`data-tour` values) */
  targets: string[];
  content: C;
}

/** A window of the dashboard that some steps take place in (a native `<dialog>`). */
export interface TourScene {
  id: string;
  /** anchor of the dashboard button that opens it: the tutorial clicks it, the existing mechanism does the rest */
  opener: string;
  /** anchor of the `<dialog>` element itself */
  dialog: string;
}

export interface StepDefinition<C> {
  id: string;
  /** the window this step takes place in, opened by the tutorial when the step is entered */
  scene?: TourScene;
  /** the step presents the button of this window: clicking that button yourself moves on, like « Suivant » */
  opens?: TourScene;
  variants: StepVariant<C>[];
}

export interface ResolvedStep<C> {
  id: string;
  element: Element;
  content: C;
}

/** An element counts only if it is rendered with a size (a hidden section, `display: none` or detached: no). */
export function isShown(el: Element | null): el is Element {
  if (!el || !el.isConnected) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

type Finder = (selector: string) => Element | null;

const defaultFinder: Finder = (selector) => document.querySelector(selector);

/** First variant whose element is on screen, or null: the step is unavailable in the current layout. */
export function resolveStep<C>(step: StepDefinition<C>, find: Finder = defaultFinder, shown = isShown): ResolvedStep<C> | null {
  for (const variant of step.variants) {
    for (const target of variant.targets) {
      const element = find(tourTarget(target));
      if (shown(element)) return { id: step.id, element, content: variant.content };
    }
  }
  return null;
}

/** Steps available now, in order (used for the progress indicator). */
export function availableSteps<C>(steps: StepDefinition<C>[], find: Finder = defaultFinder, shown = isShown): string[] {
  return steps.filter((s) => resolveStep(s, find, shown)).map((s) => s.id);
}

/* ---------- windows (scenes) ---------- */

/** The dialog of a scene, if it is in the page. */
export function sceneDialog(scene: TourScene, find: Finder = defaultFinder): HTMLDialogElement | null {
  return find(tourTarget(scene.dialog)) as HTMLDialogElement | null;
}

export const sceneIsOpen = (scene: TourScene, find: Finder = defaultFinder) => Boolean(sceneDialog(scene, find)?.open);

/** The scene whose window is open now, among the ones the steps use. */
export function openScene<C>(steps: StepDefinition<C>[], find: Finder = defaultFinder): TourScene | null {
  for (const step of steps) if (step.scene && sceneIsOpen(step.scene, find)) return step.scene;
  return null;
}

/** What to do with the windows between two steps: close the one left behind, open the one the next step needs. */
export function sceneChange(current: TourScene | null, wanted: TourScene | undefined): { close?: TourScene; open?: TourScene } {
  if (current?.id === wanted?.id) return {};
  return { ...(current ? { close: current } : {}), ...(wanted ? { open: wanted } : {}) };
}

export interface Reach {
  find?: Finder;
  shown?: (el: Element | null) => el is Element;
  /** scenes whose window the user closed during the run: their remaining steps are skipped */
  dismissed?: ReadonlySet<string>;
  /** scene whose window is open now */
  open?: string | null;
}

/**
 * Whether a step can be shown. A step of a closed window counts when the window's button is on screen (the tutorial
 * will open it); once the window is open, its element must be there. A step of a window the user closed: no.
 */
export function stepReachable<C>(step: StepDefinition<C>, { find = defaultFinder, shown = isShown, dismissed, open = null }: Reach = {}): boolean {
  if (step.scene) {
    if (dismissed?.has(step.scene.id)) return false;
    if (open === step.scene.id) return resolveStep(step, find, shown) !== null;
    return shown(find(tourTarget(step.scene.opener)));
  }
  if (step.opens && dismissed?.has(step.opens.id)) return false;
  return resolveStep(step, find, shown) !== null;
}

/* ---------- forward-only navigation ---------- */

export type TourPhase = "intro" | "step" | "outro" | "closed";

export interface TourState {
  phase: TourPhase;
  /** index in the step definitions of the step on screen (phase "step") */
  index: number;
}

export const TOUR_START: TourState = { phase: "intro", index: -1 };

/**
 * Next state from the current one: the next step that is available, or the conclusion.
 * Never goes back: the index only grows, the intro and the conclusion are entered once.
 */
export function nextState(state: TourState, total: number, isAvailable: (index: number) => boolean): TourState {
  if (state.phase === "closed" || state.phase === "outro") return { phase: "closed", index: state.index };
  for (let i = state.index + 1; i < total; i++) {
    if (isAvailable(i)) return { phase: "step", index: i };
  }
  return { phase: "outro", index: total };
}

/* ---------- bubble placement ---------- */

export type Side = "bottom" | "top" | "right" | "left" | "over";

export interface Placement {
  x: number;
  y: number;
  side: Side;
  /** set when the bubble only fits shortened: its content then scrolls inside it */
  maxH?: number;
}

function overlap(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), Math.max(min, max));

/**
 * Where to put the explanation bubble next to the highlighted area: below, above, right or left, the first side
 * where it fits whole inside the viewport without touching the area. Otherwise, above or below with its height
 * capped to the room left (small screens). When even that is too tight (an area as large as the screen), the
 * position that hides the least of it, still inside the viewport.
 */
export function placeBubble(target: Rect, bubble: Size, viewport: Size, gap = 14, margin = 12, minH = 200): Placement {
  const maxX = viewport.w - margin - bubble.w;
  const maxY = viewport.h - margin - bubble.h;
  const centerX = clamp(target.x + target.w / 2 - bubble.w / 2, margin, maxX);
  const centerY = clamp(target.y + target.h / 2 - bubble.h / 2, margin, maxY);
  const candidates: Placement[] = [
    { side: "bottom", x: centerX, y: target.y + target.h + gap },
    { side: "top", x: centerX, y: target.y - gap - bubble.h },
    { side: "right", x: target.x + target.w + gap, y: centerY },
    { side: "left", x: target.x - gap - bubble.w, y: centerY },
  ];
  const fits = (p: Placement) => p.x >= margin - 0.5 && p.y >= margin - 0.5 && p.x <= maxX + 0.5 && p.y <= maxY + 0.5;
  const found = candidates.find(fits);
  if (found) return found;

  // shortened above or below, where there is the most room, if the bubble stays readable there
  const below = viewport.h - margin - (target.y + target.h + gap);
  const above = target.y - gap - margin;
  if (Math.max(above, below) >= minH && bubble.w <= viewport.w - 2 * margin) {
    return below >= above
      ? { side: "bottom", x: centerX, y: target.y + target.h + gap, maxH: Math.floor(below) }
      : { side: "top", x: centerX, y: margin, maxH: Math.floor(above) };
  }

  // nothing fits whole: keep every candidate inside the viewport and take the one covering the least of the area
  let best: Placement = { side: "over", x: clamp(viewport.w / 2 - bubble.w / 2, margin, maxX), y: maxY };
  let bestCover = Infinity;
  for (const c of candidates) {
    const p = { side: c.side, x: clamp(c.x, margin, maxX), y: clamp(c.y, margin, maxY) };
    const cover = overlap({ x: p.x, y: p.y, w: bubble.w, h: bubble.h }, target);
    if (cover < bestCover - 0.5) {
      best = cover > 0 ? { ...p, side: "over" } : p;
      bestCover = cover;
    }
  }
  return best;
}

/** Highlighted area: the element's box with some breathing room, kept inside the viewport. */
export function spotlightRect(el: Rect, viewport: Size, pad = 6, inset = 4): Rect {
  const x = Math.max(inset, el.x - pad);
  const y = Math.max(inset, el.y - pad);
  const right = Math.min(viewport.w - inset, el.x + el.w + pad);
  const bottom = Math.min(viewport.h - inset, el.y + el.h + pad);
  return { x, y, w: Math.max(0, right - x), h: Math.max(0, bottom - y) };
}

export const sameRect = (a: Rect | null, b: Rect | null) =>
  a === b ||
  (a !== null && b !== null && Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.w - b.w) < 0.5 && Math.abs(a.h - b.h) < 0.5);

/* ---------- persistence and first visit ---------- */

export const tutorialSeen = () => readFlag(TUTORIAL_COOKIE);

/** Finished, skipped or closed: the tutorial is no longer offered automatically. */
export const markTutorialSeen = () => writeFlag(TUTORIAL_COOKIE, true);

/**
 * Offers the tutorial once on the first visit: right away on its own, or after the story presentation when it is
 * on screen (it announces its end with an event). Returns the cleanup function.
 */
export function scheduleFirstVisit(start: () => void, delay = 450): () => void {
  if (tutorialSeen()) return () => undefined;
  let timer: number | undefined;
  const later = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!tutorialSeen()) start();
    }, delay);
  };
  const storyOpen = document.querySelector(`[${STORY_ATTRIBUTE}]`) !== null;
  if (storyOpen) window.addEventListener(STORY_END_EVENT, later, { once: true });
  else later();
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener(STORY_END_EVENT, later);
  };
}
