import assert from "node:assert/strict";
import { test } from "node:test";
import {
  finishStory,
  isLastSlide,
  nextSlide,
  segmentFill,
  shouldAutoOpen,
  startStory,
  STORY_COOKIE,
  STORY_END_EVENT,
  type StoryNav,
} from "../src/lib/story.ts";
import { HOW_STEPS, STORY_SLIDES } from "../src/lib/storyContent.ts";
import { TEAM_MEMBERS, fullName } from "../src/lib/storyCredits.ts";

test("the story starts on the first slide", () => {
  assert.deepEqual(startStory(7), { index: 0, total: 7 });
  assert.equal(startStory(0).total, 1, "never an empty story");
});

test("navigation only goes forward, one slide at a time, then ends", () => {
  let nav: StoryNav | null = startStory(STORY_SLIDES.length);
  const seen: number[] = [];
  while (nav) {
    seen.push(nav.index);
    nav = nextSlide(nav);
  }
  assert.deepEqual(seen, STORY_SLIDES.map((_, i) => i), "every slide, in order, each once");
});

test("there is no way back: the index never decreases", () => {
  let nav = startStory(5);
  for (let i = 0; i < 4; i++) {
    const following = nextSlide(nav)!;
    assert.ok(following.index > nav.index);
    nav = following;
  }
  assert.ok(isLastSlide(nav));
  assert.equal(nextSlide(nav), null, "past the last slide the story is over");
});

test("progress bar: slides left are full, the current one fills, the next ones are empty", () => {
  const nav = { index: 2, total: 5 };
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => segmentFill(nav, i, 0.5)), [1, 1, 0.5, 0, 0]);
});

test("first visit: the story opens by itself only while its cookie is unset", () => {
  const flags = new Map<string, boolean>();
  const read = (name: string) => flags.get(name) === true;
  assert.equal(shouldAutoOpen(read), true);
  flags.set(STORY_COOKIE, true);
  assert.equal(shouldAutoOpen(read), false);
  flags.set("clawbot_tutorial_seen", false);
  assert.equal(shouldAutoOpen(read), false, "independent from the tutorial's cookie");
});

for (const reason of ["completed", "skipped", "closed"] as const) {
  test(`ending the story (${reason}) remembers it and announces it`, () => {
    const written: [string, boolean][] = [];
    const events: string[] = [];
    finishStory(reason, (name, on) => written.push([name, on]), { dispatchEvent: (e: Event) => (events.push(e.type), true) });
    assert.deepEqual(written, [[STORY_COOKIE, true]], "only the story's own flag, no other setting");
    assert.deepEqual(events, [STORY_END_EVENT]);
  });
}

test("content: seven slides, the real team, the six steps of the loop", () => {
  assert.equal(STORY_SLIDES.length, 7);
  assert.equal(new Set(STORY_SLIDES.map((s) => s.id)).size, STORY_SLIDES.length, "one visual per slide");
  assert.deepEqual(TEAM_MEMBERS.map(fullName), ["Nicolas Audibert", "Maxime Coustabeau", "Imane El Halimi", "Jules Liegeois"]);
  assert.equal(HOW_STEPS.length, 6);
});
