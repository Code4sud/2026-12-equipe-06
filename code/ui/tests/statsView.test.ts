import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clampPercent,
  colorLabel,
  colorVar,
  donutArcs,
  entries,
  percent,
  sameCounts,
  shapeLabel,
  sortingByColor,
  sortingSegments,
  type SceneStatsInput,
} from "../src/lib/statsView.ts";

type Sorting = NonNullable<SceneStatsInput["sorting"]>;
const sorting = (s: Partial<Sorting>): Sorting => ({ eligible: 0, sorted: 0, misplaced: 0, pending: 0, percent: 0, ...s });

test("colour labels agree with the noun and keep unknown colours", () => {
  assert.equal(colorLabel("bleu", "f"), "Bleues");
  assert.equal(colorLabel("vert", "m"), "Verts");
  assert.equal(colorLabel("rouge", "m", false), "Rouge");
  assert.equal(colorLabel("violet"), "Violets");
  assert.equal(colorVar("jaune"), "var(--obj-jaune)");
  assert.equal(colorVar("violet"), "var(--muted)");
});

test("shape labels follow the count", () => {
  assert.equal(shapeLabel("boule", 1), "Balle");
  assert.equal(shapeLabel("boule", 3), "Balles");
  assert.equal(shapeLabel("cube"), "Cubes");
});

test("entries drop empty, negative and invalid counts and keep the colour order", () => {
  assert.deepEqual(entries({ bleu: 3, rouge: 1, vert: 0, jaune: -1, violet: 2, x: Number.NaN }), [
    { key: "rouge", value: 1 },
    { key: "bleu", value: 3 },
    { key: "violet", value: 2 },
  ]);
  assert.deepEqual(entries(undefined), []);
  assert.deepEqual(entries(null), []);
});

test("percent and clampPercent never leave 0..100", () => {
  assert.equal(percent(3, 8), 38);
  assert.equal(percent(0, 0), 0);
  assert.equal(percent(5, 4), 100);
  assert.equal(clampPercent(140), 100);
  assert.equal(clampPercent(-3), 0);
  assert.equal(clampPercent(null), 0);
  assert.equal(clampPercent(Number.NaN), 0);
});

test("donut arcs cover the ring in order, a single entry is a full ring", () => {
  const arcs = donutArcs([{ key: "rouge", value: 1 }, { key: "bleu", value: 3 }], 0);
  assert.deepEqual(arcs.map((a) => [a.key, a.offset, a.length]), [["rouge", 0, 25], ["bleu", 25, 75]]);
  const gapped = donutArcs([{ key: "rouge", value: 1 }, { key: "bleu", value: 1 }], 2);
  assert.equal(gapped[0].length, 48);
  assert.equal(donutArcs([{ key: "vert", value: 4 }])[0].length, 100);
  assert.deepEqual(donutArcs([]), []);
});

test("sorting segments: empty scene, 0 %, mixed and 100 %", () => {
  assert.deepEqual(sortingSegments(null), []);
  assert.deepEqual(sortingSegments(sorting({ eligible: 0 })), []);
  assert.deepEqual(sortingSegments(sorting({ eligible: 4, pending: 4 })), [{ key: "pending", value: 4, width: 100 }]);
  const mixed = sortingSegments(sorting({ eligible: 8, sorted: 4, misplaced: 2, pending: 2, percent: 50 }));
  assert.deepEqual(mixed.map((s) => [s.key, s.width]), [["sorted", 50], ["misplaced", 25], ["pending", 25]]);
  assert.deepEqual(sortingSegments(sorting({ eligible: 3, sorted: 3, percent: 100 })), [{ key: "sorted", value: 3, width: 100 }]);
});

test("sorting by colour keeps colours with eligible objects, in colour order", () => {
  const rows = sortingByColor(sorting({ eligible: 5, byColor: { bleu: { sorted: 1, eligible: 2 }, rouge: { sorted: 3, eligible: 3 }, vert: { sorted: 0, eligible: 0 } } }));
  assert.deepEqual(rows.map((r) => [r.color, r.percent]), [["rouge", 100], ["bleu", 50]]);
  assert.deepEqual(sortingByColor(sorting({ eligible: 1 })), []);
});

test("sameCounts tells when the balls are all the objects", () => {
  assert.equal(sameCounts({ rouge: 2, bleu: 1 }, { bleu: 1, rouge: 2, vert: 0 }), true);
  assert.equal(sameCounts({ rouge: 2, bleu: 1 }, { rouge: 1, bleu: 1 }), false);
});
