import assert from "node:assert/strict";
import { test } from "node:test";
import {
  caretOnFirstLine,
  caretOnLastLine,
  HISTORY_KEY,
  HISTORY_LIMIT,
  historyDown,
  historyUp,
  IDLE_NAV,
  loadHistory,
  looksSensitive,
  pushHistory,
  saveHistory,
  type HistoryNav,
} from "../src/lib/history.ts";

/** Replays keys like the input does: returns the successive texts shown. */
function press(history: string[], draft: string, keys: ("up" | "down")[]): string[] {
  let nav: HistoryNav = IDLE_NAV;
  let text = draft;
  const shown: string[] = [];
  for (const k of keys) {
    const move = k === "up" ? historyUp(history, nav, text) : historyDown(history, nav);
    if (move) {
      nav = move.nav;
      text = move.text;
    }
    shown.push(text);
  }
  return shown;
}

const H = ["Trie les cubes", "Range la zone", "Masque les statistiques"];

test("↑ goes back one command at a time, and stays on the oldest", () => {
  assert.deepEqual(press(H, "", ["up", "up", "up", "up"]), [
    "Masque les statistiques",
    "Range la zone",
    "Trie les cubes",
    "Trie les cubes",
  ]);
});

test("↓ comes back towards the newest, then restores the unsent draft", () => {
  assert.deepEqual(press(H, "prends le cube ro", ["up", "up", "down", "down", "down"]), [
    "Masque les statistiques",
    "Range la zone",
    "Masque les statistiques",
    "prends le cube ro",
    "prends le cube ro",
  ]);
});

test("↓ outside the history does nothing; ↑ on an empty history does nothing", () => {
  assert.equal(historyDown(H, IDLE_NAV), null);
  assert.equal(historyUp([], IDLE_NAV, "texte"), null);
});

test("an empty draft comes back empty after browsing", () => {
  assert.deepEqual(press(H, "", ["up", "down"]), ["Masque les statistiques", ""]);
});

test("pushHistory keeps chronological order, skips blanks and moves a repeated command to the newest place", () => {
  let h: string[] = [];
  for (const c of ["A", "  ", "B", "A", "C", "C"]) h = pushHistory(h, c);
  assert.deepEqual(h, ["B", "A", "C"]);
  assert.deepEqual(pushHistory(["x"], "  trimmed  "), ["x", "trimmed"]);
});

test("pushHistory is capped, the oldest commands go first", () => {
  let h: string[] = [];
  for (let i = 0; i < HISTORY_LIMIT + 7; i++) h = pushHistory(h, `ordre ${i}`);
  assert.equal(h.length, HISTORY_LIMIT);
  assert.equal(h[0], "ordre 7");
  assert.equal(h.at(-1), `ordre ${HISTORY_LIMIT + 6}`);
});

test("commands that look like secrets are never stored", () => {
  for (const s of [
    "ma clé sk-proj-abcdefghijklmnop1234",
    "Authorization: Bearer abcdefghijklmnopqrstuvwx",
    "api_key=12345",
    "token: abc",
    "http://admin:hunter2@robot.local:3013",
    "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8",
  ]) {
    assert.ok(looksSensitive(s), s);
    assert.deepEqual(pushHistory([], s), []);
  }
  for (const s of [
    "Trie les cubes par couleur",
    "Prends le petit cube rouge et pose-le dans la zone B",
    "Charge le scénario s2",
    "Passe la sandbox sur http://paiper-sandox.tail21cccc.ts.net:3013",
  ]) {
    assert.ok(!looksSensitive(s), s);
  }
});

test("the history survives a reload through localStorage, and a broken value gives an empty one", () => {
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  saveHistory(["Trie les cubes", "Range la zone"], storage);
  assert.equal(store.get(HISTORY_KEY), JSON.stringify(["Trie les cubes", "Range la zone"]));
  assert.deepEqual(loadHistory(storage), ["Trie les cubes", "Range la zone"]);

  store.set(HISTORY_KEY, "{pas du json");
  assert.deepEqual(loadHistory(storage), []);
  store.set(HISTORY_KEY, JSON.stringify({ a: 1 }));
  assert.deepEqual(loadHistory(storage), []);
  store.set(HISTORY_KEY, JSON.stringify(["ok", 3, null, "ok", "token=abc"]));
  assert.deepEqual(loadHistory(storage), ["ok"]);
  assert.deepEqual(loadHistory(undefined), []);
  saveHistory(["x"], { setItem: () => { throw new Error("quota"); } }); // never throws
});

test("in multi-line text the arrows move the caret until the first / last line", () => {
  const v = "ligne 1\nligne 2\nligne 3";
  assert.ok(caretOnFirstLine(v, 3, 3));
  assert.ok(!caretOnFirstLine(v, 10, 10));
  assert.ok(caretOnLastLine(v, v.length, v.length));
  assert.ok(caretOnLastLine(v, 17, 17));
  assert.ok(!caretOnLastLine(v, 10, 10));
  // a selection keeps the arrows for the text
  assert.ok(!caretOnFirstLine(v, 0, 3));
  assert.ok(!caretOnLastLine(v, 17, 20));
  assert.ok(caretOnFirstLine("", 0, 0) && caretOnLastLine("", 0, 0));
});
