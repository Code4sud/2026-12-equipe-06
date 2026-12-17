#!/usr/bin/env node
/**
 * Browser checks for stopping a running command, end to end against the agent server in SIMULATION:
 * `python -m clawbot serve --dry-run` plays missions on a simulated scene, the sandbox and the arm are never called.
 *
 * For each theme and at desktop and mobile sizes: send a tidy-up mission, wait until two steps of its plan are done,
 * click the stop button, then check that « Annulation en cours » / « Arrêtée » show (never a success), that the plan
 * marks the interrupted step and the steps never run, that the stop button disappears and that the server is idle
 * (GET /health busy: false) with no step ticked after the stop. Screenshots go to qa/out/.
 *
 * Usage (from code/): IQ_RUNS_DIR=/tmp/clawbot-qa python -m clawbot serve --dry-run --port 8100 &
 *                     node ui/qa/stop-qa.mjs [--url http://127.0.0.1:8100/]
 * Needs Playwright with its Chromium (not a project dependency: dev tool only).
 */
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";

const argv = process.argv.slice(2);
const URL = argv.includes("--url") ? argv[argv.indexOf("--url") + 1] : "http://127.0.0.1:8100/";
const OUT = new globalThis.URL("./out/", import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  ({ chromium } = createRequire(import.meta.url)("playwright"));
}

const failures = [];
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures.push(what);
};

const browser = await chromium.launch();
for (const theme of ["light", "dark"]) {
  for (const [name, viewport] of [["desktop", { width: 1440, height: 900 }], ["mobile", { width: 390, height: 844 }]]) {
    const tag = `${theme}/${name}`;
    const page = await browser.newPage({ viewport, deviceScaleFactor: 2 });
    await page.addInitScript((t) => {
      localStorage.setItem("clawbot:theme", t);
      localStorage.setItem("clawbot:layout", "chat");
    }, theme);
    await page.goto(URL);
    const box = page.getByLabel("Consigne pour l'agent");
    await box.waitFor();
    await page.waitForFunction(() => !document.querySelector("textarea")?.disabled, null, { timeout: 15000 });
    check((await page.locator(".stop").count()) === 0, `${tag}: no stop button while nothing runs`);

    await box.fill("Range la zone de travail");
    await box.press("Enter");
    // the simulated scene may hold a cube with no tray: ClawBot asks first, the answer starts the tidy-up
    await page.locator(".stop, .msg__text--ask").first().waitFor({ timeout: 10000 });
    if (await page.locator(".msg__text--ask").count()) {
      await box.fill("Laisse-les en place.");
      await box.press("Enter");
    }
    await page.locator(".stop").waitFor({ timeout: 10000 });
    check(await page.locator(".stop").isEnabled(), `${tag}: stop button shown and enabled while the command runs`);
    await page.waitForFunction(() => document.querySelectorAll(".plan__step--done").length >= 2, null, { timeout: 30000 });
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${OUT}stop-${theme}-${name}-running.png` });

    await page.locator(".stop").click();
    const shown = await page.locator(".exec--cancelling, .exec--cancelled, .stop--pending").first().isVisible().catch(() => false);
    check(shown, `${tag}: immediate feedback after the click (cancelling or stopped)`);
    await page.locator(".msg__text--stopped").waitFor({ timeout: 10000 });
    await page.waitForTimeout(600); // smooth scroll to the end of the thread
    await page.screenshot({ path: `${OUT}stop-${theme}-${name}-stopped.png` });
    await page.locator(".msg").last().screenshot({ path: `${OUT}stop-${theme}-${name}-message.png` });

    const text = await page.locator(".msg__text--stopped").innerText();
    check(/Arrêtée/.test(text) && /arrêtée à votre demande/.test(text), `${tag}: final status « Arrêtée »`);
    check(!/réussi/i.test(text) && (await page.locator(".msg__text--ok").count()) === 0, `${tag}: never shown as a success`);
    check((await page.locator(".msg__text--bad").count()) === 0, `${tag}: a stop is not shown as a failure`);
    check((await page.locator(".plan__step--cancelled").count()) > 0, `${tag}: steps never run are marked « non exécutée »`);
    check((await page.locator(".plan__step--doing, .plan__step--todo").count()) === 0, `${tag}: no step left running or to do`);
    check((await page.locator(".stop").count()) === 0, `${tag}: stop button gone once stopped`);
    const done = await page.locator(".plan__step--done").count();
    await page.waitForTimeout(2500); // a simulated gesture lasts 1.5 s: nothing may tick after the stop
    check((await page.locator(".plan__step--done").count()) === done, `${tag}: no step ticked after the stop`);
    const health = await (await page.request.get(new globalThis.URL("health", URL).toString())).json();
    check(health.busy === false && health.queue === 0, `${tag}: server idle after the stop`);
    await page.close();
  }
}
await browser.close();
console.log(failures.length ? `\n${failures.length} check(s) failed` : "\nall checks passed");
process.exit(failures.length ? 1 : 0);
