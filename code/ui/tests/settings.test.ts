/**
 * Unit tests for the settings window logic: sandbox address validation (pure functions, no browser needed).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { checkSandboxUrl } from "../src/lib/settings.ts";

test("a valid sandbox address is normalised (spaces and trailing slash removed)", () => {
  assert.deepEqual(checkSandboxUrl("  http://paiper-sandox.tail21cccc.ts.net:3013/ "), {
    ok: true,
    value: "http://paiper-sandox.tail21cccc.ts.net:3013",
  });
  assert.deepEqual(checkSandboxUrl("https://10.0.0.4:3013"), { ok: true, value: "https://10.0.0.4:3013" });
});

test("invalid sandbox addresses get an explicit message", () => {
  const error = (raw: string) => {
    const r = checkSandboxUrl(raw);
    assert.equal(r.ok, false);
    return r.ok ? "" : r.error;
  };
  assert.match(error(""), /obligatoire/);
  assert.match(error("sandbox"), /adresse complète/);
  assert.match(error("ftp://sandbox:21"), /http:\/\/ ou https:\/\//);
  assert.match(error("http://sand box:3013"), /espace/);
  assert.match(error("http://sandbox:3013/?x=1"), /paramètre/);
});
