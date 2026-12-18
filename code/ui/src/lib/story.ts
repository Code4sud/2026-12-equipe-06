/**
 * ClawBot story presentation: first-visit rule, forward-only navigation and end of the story.
 *
 * Pure logic, no React: the slides' content lives in storyContent.ts, their rendering in components/story/.
 *
 * - The story opens by itself on the first visit only. Finishing it, skipping it or closing it all count as « seen »
 *   and are remembered in a dedicated first-party cookie (lib/cookies.ts, degraded to localStorage then memory).
 * - Navigation only goes forward: there is no « previous » action at all, so no button, key or gesture can bring
 *   a slide back. A slide is seen again only by replaying the whole story from the settings, from the first slide.
 * - Every end of the story (replays included) is announced on `window` with the `clawbot:story-end` event, so the
 *   next onboarding experience (the interactive tutorial) can follow without importing this code.
 */
import { readFlag, writeFlag } from "./cookies.ts";

/** dedicated cookie, independent from the tutorial's (`clawbot_tutorial_seen`) */
export const STORY_COOKIE = "clawbot_story_seen";
/** dispatched on `window` each time the story closes, whatever the reason */
export const STORY_END_EVENT = "clawbot:story-end";

/** completed: the last slide's call to action; skipped: « Passer la présentation »; closed: the close button or Escape */
export type StoryEnd = "completed" | "skipped" | "closed";

export interface StoryNav {
  /** slide on screen, from 0 */
  index: number;
  total: number;
}

export function startStory(total: number): StoryNav {
  return { index: 0, total: Math.max(1, Math.floor(total)) };
}

export function isLastSlide(nav: StoryNav): boolean {
  return nav.index >= nav.total - 1;
}

/**
 * The only move: one slide forward. Returns null past the last slide (the story is over). The index can never
 * decrease: there is deliberately no way back.
 */
export function nextSlide(nav: StoryNav): StoryNav | null {
  if (isLastSlide(nav)) return null;
  return { ...nav, index: nav.index + 1 };
}

/** Progress of each segment of the bar: 1 for slides already left, `current` for the one on screen, 0 after. */
export function segmentFill(nav: StoryNav, segment: number, current = 1): number {
  if (segment < nav.index) return 1;
  if (segment === nav.index) return current;
  return 0;
}

type FlagReader = (name: string) => boolean;
type FlagWriter = (name: string, on: boolean) => unknown;

/** True when the story must open by itself (first visit: never finished, skipped nor closed). */
export function shouldAutoOpen(read: FlagReader = readFlag): boolean {
  return !read(STORY_COOKIE);
}

/**
 * Ends the story: remembers it as seen (whatever the reason, so it never reopens by itself) and announces it.
 * The user's other settings are never touched.
 */
export function finishStory(
  _reason: StoryEnd,
  write: FlagWriter = writeFlag,
  target: Pick<EventTarget, "dispatchEvent"> | undefined = globalThis.window,
): void {
  write(STORY_COOKIE, true);
  target?.dispatchEvent(new Event(STORY_END_EVENT));
}
