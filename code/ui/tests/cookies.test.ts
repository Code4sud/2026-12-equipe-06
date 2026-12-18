import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { readFlag, writeFlag } from "../src/lib/cookies.ts";

/** A browser-like cookie jar: `document.cookie` returns « a=1; b=2 », a Max-Age=0 write deletes. */
function cookieJar(enabled = true) {
  const jar = new Map<string, string>();
  const writes: string[] = [];
  return {
    writes,
    get cookie() {
      return [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    },
    set cookie(line: string) {
      writes.push(line);
      if (!enabled) return;
      const [pair, ...attrs] = line.split(";").map((p) => p.trim());
      const [name, value] = pair.split("=");
      if (attrs.some((a) => a === "Max-Age=0")) jar.delete(name);
      else jar.set(name, value);
    },
  };
}

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

const g = globalThis as Record<string, unknown>;
let n = 0;
/** a fresh flag name per test: the module keeps its memory fallback between tests */
const fresh = () => `clawbot_test_${++n}`;

beforeEach(() => {
  g.location = { protocol: "http:" };
  g.window = { localStorage: memoryStorage() };
});

test("a flag is a dedicated first-party cookie: value 1, 13 months, SameSite=Lax, root path", () => {
  const doc = cookieJar();
  g.document = doc;
  const name = fresh();
  assert.equal(readFlag(name), false);
  assert.equal(writeFlag(name, true), "cookie");
  assert.equal(readFlag(name), true);
  const line = doc.writes.at(-1)!;
  assert.match(line, new RegExp(`^${name}=1; Max-Age=34128000; Path=/; SameSite=Lax$`));
});

test("Secure is added over https", () => {
  const doc = cookieJar();
  g.document = doc;
  g.location = { protocol: "https:" };
  writeFlag(fresh(), true);
  assert.match(doc.writes.at(-1)!, /; Secure$/);
});

test("clearing a flag deletes the cookie", () => {
  g.document = cookieJar();
  const name = fresh();
  writeFlag(name, true);
  writeFlag(name, false);
  assert.equal(readFlag(name), false);
});

test("cookies blocked: the flag falls back to localStorage", () => {
  g.document = cookieJar(false);
  const name = fresh();
  assert.equal(writeFlag(name, true), "storage");
  assert.equal(readFlag(name), true);
});

test("cookies and storage blocked: the flag still holds for the page (memory), never throws", () => {
  g.document = {
    get cookie(): string {
      throw new Error("blocked");
    },
    set cookie(_v: string) {
      throw new Error("blocked");
    },
  };
  g.window = {
    get localStorage(): Storage {
      throw new Error("blocked");
    },
  };
  const name = fresh();
  assert.equal(writeFlag(name, true), "memory");
  assert.equal(readFlag(name), true);
});

test("the story and the tutorial flags are independent", () => {
  g.document = cookieJar();
  writeFlag("clawbot_story_seen", true);
  assert.equal(readFlag("clawbot_story_seen"), true);
  assert.equal(readFlag("clawbot_tutorial_seen"), false);
});
