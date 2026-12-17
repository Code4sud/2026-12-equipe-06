import assert from "node:assert/strict";
import { test } from "node:test";
import {
  colorPlural,
  latestSnapshot,
  orderedEntries,
  parseSnapshot,
  sceneStats,
  type SceneObject,
  type SceneSnapshot,
} from "../src/lib/scene.ts";
import type { LogEntry } from "../src/lib/types.ts";

function obj(color: string, status: SceneObject["status"], tray: string | null = null, shape = "cube", size = "petit"): SceneObject {
  return { id: `${shape}-${color}-${Math.random()}`, shape, color, size, tray, status };
}

const TRAYS = [
  { id: "plateau-rouge-0", color: "rouge" },
  { id: "plateau-bleu-1", color: "bleu" },
];

test("empty scene: zero objects, trays still counted, no sorting progress", () => {
  const s = sceneStats({ objects: [], trays: TRAYS });
  assert.equal(s.objects.total, 0);
  assert.deepEqual(s.objects.byColor, {});
  assert.equal(s.trays.total, 2);
  assert.deepEqual(s.trays.byColor, { rouge: 1, bleu: 1 });
  assert.equal(s.trays.occupied, 0);
  assert.equal(s.onTray, 0);
  assert.equal(s.sorting, null);
  assert.equal(sceneStats({ objects: [], trays: [] }).sorting, null);
});

test("several colours and shapes: counts by shape, colour, size and balls", () => {
  const s = sceneStats({
    objects: [
      obj("bleu", "pending", null, "boule"),
      obj("bleu", "pending", null, "boule"),
      obj("rouge", "pending", null, "boule", "grand"),
      obj("rouge", "pending"),
      obj("jaune", "excluded"),
    ],
    trays: TRAYS,
  });
  assert.equal(s.objects.total, 5);
  assert.deepEqual(s.objects.byShape, { boule: 3, cube: 2 });
  assert.deepEqual(s.objects.byColor, { bleu: 2, rouge: 2, jaune: 1 });
  assert.deepEqual(s.objects.bySize, { petit: 4, grand: 1 });
  assert.deepEqual(s.balls, { total: 3, byColor: { bleu: 2, rouge: 1 } });
});

test("sorted, misplaced and pending objects; excluded ones do not weigh on the percentage", () => {
  const s = sceneStats({
    objects: [
      obj("bleu", "sorted", "plateau-bleu-1"), // blue ball on blue tray
      obj("rouge", "sorted", "plateau-rouge-0"), // red on red
      obj("bleu", "misplaced", "plateau-rouge-0"), // blue on red
      obj("rouge", "pending"), // not placed
      obj("vert", "excluded"), // no green tray
      obj("vert", "excluded", "plateau-rouge-0"),
    ],
    trays: TRAYS,
  });
  assert.ok(s.sorting);
  assert.equal(s.sorting.eligible, 4);
  assert.equal(s.sorting.sorted, 2);
  assert.equal(s.sorting.misplaced, 1);
  assert.equal(s.sorting.pending, 1);
  assert.equal(s.sorting.excluded, 2);
  assert.equal(s.sorting.percent, 50);
  assert.deepEqual(s.sorting.byColor, { bleu: { sorted: 1, eligible: 2 }, rouge: { sorted: 1, eligible: 2 } });
  assert.equal(s.onTray, 4);
  assert.equal(s.trays.occupied, 2);
});

test("progress limits: 0 % with nothing sorted, 100 % only when everything is, never rounded up", () => {
  const none = sceneStats({ objects: [obj("bleu", "pending"), obj("rouge", "misplaced", "plateau-bleu-1")], trays: TRAYS });
  assert.equal(none.sorting?.percent, 0);
  const all = sceneStats({ objects: [obj("bleu", "sorted", "plateau-bleu-1"), obj("rouge", "sorted", "plateau-rouge-0")], trays: TRAYS });
  assert.equal(all.sorting?.percent, 100);
  const almost = Array.from({ length: 199 }, () => obj("bleu", "sorted", "plateau-bleu-1"));
  const s = sceneStats({ objects: [...almost, obj("rouge", "pending")], trays: TRAYS });
  assert.equal(s.sorting?.percent, 99); // 99.5 % is not shown as done
  const onlyExcluded = sceneStats({ objects: [obj("vert", "excluded")], trays: TRAYS });
  assert.equal(onlyExcluded.sorting, null);
});

test("missing values are not counted under made-up names", () => {
  const s = sceneStats({
    objects: [{ id: null, shape: null, color: null, size: null, tray: null, status: "pending" }],
    trays: [{ id: null, color: null }],
  });
  assert.equal(s.objects.total, 1);
  assert.deepEqual(s.objects.byColor, {});
  assert.deepEqual(s.objects.byShape, {});
  assert.deepEqual(s.trays.byColor, {});
  assert.equal(s.trays.total, 1);
  assert.equal(s.sorting?.pending, 1);
});

test("parseSnapshot rejects malformed data instead of showing wrong figures", () => {
  assert.equal(parseSnapshot(null), null);
  assert.equal(parseSnapshot({ objects: "x", trays: [] }), null);
  assert.equal(parseSnapshot({ objects: [] }), null);
  const snap = parseSnapshot({
    objects: [{ id: "a", color: "bleu", status: "sorted", tray: "t" }, { color: "rouge", status: "weird" }, null, 3],
    trays: [{ id: "t", color: "bleu" }, null],
  });
  assert.deepEqual(snap, {
    objects: [{ id: "a", shape: null, color: "bleu", size: null, tray: "t", status: "sorted" }],
    trays: [{ id: "t", color: "bleu" }],
  });
});

function entry(event: string, scene?: unknown): LogEntry {
  return { ts: 0, event, detail: "", ...(scene === undefined ? {} : { scene: scene as SceneSnapshot }) };
}

test("the latest perception wins: an object moved onto its tray updates the progress", () => {
  const before: SceneSnapshot = { objects: [obj("bleu", "pending")], trays: TRAYS };
  const after: SceneSnapshot = { objects: [obj("bleu", "sorted", "plateau-bleu-1")], trays: TRAYS };
  assert.equal(latestSnapshot([]), null);
  assert.equal(latestSnapshot([entry("plan"), entry("perception")]), null); // perception without snapshot
  const logs = [entry("perception", before), entry("command"), entry("perception", after), entry("verification")];
  assert.equal(sceneStats(latestSnapshot(logs)!).sorting?.percent, 100);
  assert.equal(sceneStats(latestSnapshot(logs.slice(0, 2))!).sorting?.percent, 0);
  // a malformed latest snapshot falls back to the previous valid one
  assert.equal(latestSnapshot([...logs, entry("perception", { broken: true })])?.objects[0].status, "sorted");
});

test("figures match the source snapshot (same JSON as the server sends)", () => {
  const json = JSON.parse(
    '{"objects":[{"id":"boule-bleu-0","shape":"boule","color":"bleu","size":"petit","tray":"plateau-bleu-1","status":"sorted"},' +
      '{"id":"cube-rouge-1","shape":"cube","color":"rouge","size":"grand","tray":null,"status":"pending"}],' +
      '"trays":[{"id":"plateau-rouge-0","color":"rouge"},{"id":"plateau-bleu-1","color":"bleu"}]}',
  );
  const s = sceneStats(parseSnapshot(json)!);
  assert.equal(s.objects.total, json.objects.length);
  assert.equal(s.trays.total, json.trays.length);
  assert.equal(s.onTray, json.objects.filter((o: { tray: string | null }) => o.tray).length);
  assert.equal(s.sorting?.percent, 50);
});

test("labels: French plural adjectives and colour ordering", () => {
  assert.equal(colorPlural("bleu"), "bleus");
  assert.equal(colorPlural("bleu", true), "bleues");
  assert.equal(colorPlural("rouge", true), "rouges");
  assert.equal(colorPlural("vert", true), "vertes");
  assert.deepEqual(orderedEntries({ bleu: 1, autre: 2, rouge: 3 }).map(([k]) => k), ["rouge", "bleu", "autre"]);
});
