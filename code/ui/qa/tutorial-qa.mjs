#!/usr/bin/env node
/**
 * Interactive tutorial QA, driven through Playwright (not a project dependency: use a global install, or
 * NODE_PATH pointing at one).
 *
 * Usage: node qa/tutorial-qa.mjs [--url http://127.0.0.1:8100/] [--out /tmp/tutorial-qa]
 * Needs the agent server in simulation: `python -m clawbot serve --dry-run` (the arm is never called). Camera frames
 * and the robot state are mocked from the repository captures, so no sandbox is reached either.
 *
 * Covers: first visit, intro, every spotlight and its bubble (inside the viewport, never over the element),
 * forward-only navigation, closing at any time, finishing, the dedicated cookie, no automatic reappearance,
 * replay from the settings, the chain after the story presentation, cookies blocked, hidden sections,
 * light and dark themes, desktop, tablet and mobile, layout changes during a step.
 */
import fs from "node:fs";
import { createRequire } from "node:module";

// require() honours NODE_PATH, so a global Playwright works without adding it to package.json
const { chromium } = createRequire(import.meta.url)("playwright");
const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};
const URL = arg("url", "http://127.0.0.1:8100/");
const OUT = arg("out", "/tmp/tutorial-qa");
const CAPTURES = new globalThis.URL("../../../captures/", import.meta.url).pathname;
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const check = (name, ok, detail = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  (" + detail + ")" : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch();

async function page(opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport ?? { width: 1440, height: 900 }, colorScheme: opts.dark ? "dark" : "light", deviceScaleFactor: opts.dsf ?? 1 });
  if (opts.init) await ctx.addInitScript(opts.init);
  if (opts.mock) {
    const img = (f) => fs.readFileSync(`${CAPTURES}${f}`);
    await ctx.route(/\/camera\/top/, (r) => r.fulfill({ contentType: "image/jpeg", body: img("s1-avant.jpg") }));
    await ctx.route(/\/camera\/gripper/, (r) => r.fulfill({ contentType: "image/jpeg", body: img("s2-camera-pince.jpg") }));
    await ctx.route(/\/depth-preview/, (r) => r.fulfill({ contentType: "image/jpeg", body: img("s8-avant.jpg") }));
    await ctx.route(/\/robot-state/, (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ so101f: { status: { connected: true, mode: "simulation" }, pose: { data: { x: 0.21, y: 0.02, z: 0.12, roll: 0, pitch: 85, yaw: 3 } }, joints: { data: { gripper: 12 } }, move: { data: { moving: false, state: "idle" } } } }) }));
  }
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(String(e)));
  p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  return { ctx, p, errors };
}
const cookie = async (ctx) => (await ctx.cookies()).find((c) => c.name === "clawbot_tutorial_seen");

// bubble never covers the spotlight, stays in viewport
async function geometry(p) {
  return p.evaluate(() => {
    const spot = document.querySelector(".tour__spot")?.getBoundingClientRect();
    const b = document.querySelector(".tour__bubble")?.getBoundingClientRect();
    if (!spot || !b) return null;
    const ov = !(b.right <= spot.left || spot.right <= b.left || b.bottom <= spot.top || spot.bottom <= b.top);
    const inside = b.left >= 0 && b.top >= 0 && b.right <= innerWidth && b.bottom <= innerHeight;
    return { ov, inside, side: [...document.querySelector(".tour__bubble").classList].find((c) => c.startsWith("tour__bubble--")), title: document.querySelector(".tour__bubble .tour__title").textContent, count: document.querySelector(".tour__count").textContent, big: spot.width * spot.height > innerWidth * innerHeight * 0.6 };
  });
}

async function walk(p, tag, shots = true) {
  const seen = [];
  for (let i = 0; i < 10; i++) {
    await sleep(700);
    if (await p.locator(".tour__card--outro").count()) break;
    const g = await geometry(p);
    if (!g) break;
    seen.push(g.title);
    check(`${tag}: « ${g.title} » ${g.count}, bubble inside viewport`, g.inside);
    if (!g.big) check(`${tag}: « ${g.title} » bubble does not cover the element (${g.side})`, !g.ov);
    if (shots) await p.screenshot({ path: `${OUT}/${tag}-${i + 1}.png` });
    // no way back: no previous button, ArrowLeft / Backspace do nothing
    check(`${tag}: no back control`, (await p.locator(".tour button", { hasText: /Précédent|Retour/ }).count()) === 0);
    await p.keyboard.press("ArrowLeft");
    await p.locator(".tour__bubble .tour__btn--primary").click();
  }
  return seen;
}

// 1. first visit desktop light: intro, full walk, outro, cookie, no reappearance
{
  const { ctx, p, errors } = await page({ dsf: 2 });
  await p.goto(URL); await sleep(1500);
  check("first visit: intro shown", await p.getByRole("heading", { name: "Découvrez comment piloter ClawBot" }).isVisible());
  check("intro: start + skip buttons", (await p.getByRole("button", { name: "Commencer le tutoriel" }).isVisible()) && (await p.getByRole("button", { name: "Passer le tutoriel" }).isVisible()));
  await p.screenshot({ path: `${OUT}/intro-light.png` });
  check("no cookie before any choice", !(await cookie(ctx)));
  await p.getByRole("button", { name: "Commencer le tutoriel" }).click();
  const seen = await walk(p, "desktop-light");
  console.log("steps:", seen.join(" | "));
  check("outro shown", await p.getByRole("heading", { name: "Vous êtes prêt à piloter ClawBot !" }).isVisible());
  await sleep(700); await p.screenshot({ path: `${OUT}/outro-light.png` });
  await p.getByRole("button", { name: "Terminer", exact: true }).click(); await sleep(300);
  check("finish: overlay removed", (await p.locator(".tour").count()) === 0);
  const c = await cookie(ctx);
  check("finish: cookie set", c?.value === "1", c ? `SameSite=${c.sameSite}, expires in ${Math.round((c.expires - Date.now() / 1000) / 86400)} days` : "");
  await p.reload(); await sleep(1500);
  check("next visit: not offered again", (await p.locator(".tour").count()) === 0);
  // replay from settings
  await p.getByRole("button", { name: "Ouvrir les paramètres de ClawBot" }).click(); await sleep(300);
  await p.locator("#settings-tutorial").scrollIntoViewIfNeeded();
  await p.screenshot({ path: `${OUT}/settings-entry-light.png` });
  const themeBefore = await p.evaluate(() => JSON.stringify({ ...localStorage }));
  await p.getByRole("button", { name: "Recommencer le tutoriel" }).click(); await sleep(600);
  check("replay: settings closed, intro shown", (await p.locator("dialog.settings[open]").count()) === 0 && (await p.getByRole("heading", { name: "Découvrez comment piloter ClawBot" }).isVisible()));
  await p.getByRole("button", { name: "Commencer le tutoriel" }).click(); await sleep(700);
  check("replay: starts at step 1", (await geometry(p))?.count === "Étape 1 sur 6");
  await p.keyboard.press("Escape"); await sleep(300);
  check("Escape closes at once", (await p.locator(".tour").count()) === 0);
  check("replay: user settings untouched", themeBefore === (await p.evaluate(() => JSON.stringify({ ...localStorage }))));
  // app usable after closing
  await p.locator("textarea").fill("bonjour"); check("app usable after close (composer accepts text)", (await p.locator("textarea").inputValue()) === "bonjour");
  check("no console error", errors.length === 0, errors.join(" / "));
  await ctx.close();
}

// 2. skip at intro, close mid-way
{
  const { ctx, p } = await page();
  await p.goto(URL); await sleep(1300);
  await p.getByRole("button", { name: "Passer le tutoriel" }).click(); await sleep(200);
  check("skip: overlay removed and cookie set", (await p.locator(".tour").count()) === 0 && (await cookie(ctx))?.value === "1");
  await ctx.close();
  const b = await page();
  await b.p.goto(URL); await sleep(1300);
  await b.p.getByRole("button", { name: "Commencer le tutoriel" }).click(); await sleep(600);
  await b.p.locator(".tour__bubble .tour__btn--primary").click(); await sleep(600);
  await b.p.getByRole("button", { name: "Fermer le tutoriel" }).click(); await sleep(200);
  check("close mid-way: overlay removed and cookie set", (await b.p.locator(".tour").count()) === 0 && (await cookie(b.ctx))?.value === "1");
  await b.p.reload(); await sleep(1300);
  check("close mid-way: not offered on next visit", (await b.p.locator(".tour").count()) === 0);
  await b.ctx.close();
}

// 3. story presentation on screen first (simulated by its contract)
{
  const { ctx, p } = await page({ init: () => { document.addEventListener("DOMContentLoaded", () => { const d = document.createElement("div"); d.setAttribute("data-clawbot-story", ""); d.id = "fake-story"; document.body.append(d); }); } });
  await p.goto(URL); await sleep(1500);
  check("story on screen: tutorial waits", (await p.locator(".tour").count()) === 0);
  await p.evaluate(() => { document.getElementById("fake-story").remove(); window.dispatchEvent(new Event("clawbot:story-end")); }); await sleep(900);
  check("story ended: tutorial intro follows", await p.getByRole("heading", { name: "Découvrez comment piloter ClawBot" }).isVisible());
  await ctx.close();
}

// 4. cookies blocked: degraded mode
{
  const { ctx, p, errors } = await page({ init: () => { Object.defineProperty(Document.prototype, "cookie", { get: () => "", set: () => {}, configurable: true }); } });
  await p.goto(URL); await sleep(1300);
  check("no cookies: intro still shown", await p.getByRole("heading", { name: "Découvrez comment piloter ClawBot" }).isVisible());
  await p.getByRole("button", { name: "Passer le tutoriel" }).click(); await sleep(200);
  check("no cookies: choice kept in localStorage", (await p.evaluate(() => localStorage.getItem("clawbot_tutorial_seen"))) === "1");
  await p.reload(); await sleep(1300);
  check("no cookies: not offered again", (await p.locator(".tour").count()) === 0);
  check("no cookies: no error", errors.length === 0, errors.join(" / "));
  await ctx.close();
}

// 5. dark theme, after a dry-run instruction (execution step on the real answer), screenshots
{
  const { ctx, p } = await page({ dark: true, dsf: 2 });
  await ctx.addCookies([{ name: "clawbot_tutorial_seen", value: "1", url: URL }]);
  await p.goto(URL); await sleep(2500);
  await p.locator("textarea").fill("Range les cubes selon leur couleur."); await p.keyboard.press("Enter");
  await p.waitForFunction(() => document.querySelector("[data-tour=execution]") && !document.querySelector(".msg__note--live"), null, { timeout: 90000 }).catch(() => {});
  await sleep(1500);
  await p.getByRole("button", { name: "Ouvrir les paramètres de ClawBot" }).click(); await sleep(300);
  await p.getByRole("button", { name: "Recommencer le tutoriel" }).click(); await sleep(600);
  await p.screenshot({ path: `${OUT}/intro-dark.png` });
  await p.getByRole("button", { name: "Commencer le tutoriel" }).click();
  await walk(p, "desktop-dark");
  await ctx.close();
}

// 6. chat-only layout: cameras/statistics steps fall back on the settings button, layout not changed
{
  const { ctx, p } = await page({ init: () => localStorage.setItem("clawbot:layout", "chat") });
  await p.goto(URL); await sleep(1500);
  await p.getByRole("button", { name: "Commencer le tutoriel" }).click();
  const seen = await walk(p, "chat-only", false);
  check("chat-only: adapted camera and statistics steps", seen.includes("Les caméras") && seen.includes("Les statistiques"), seen.join(" | "));
  check("chat-only: layout left unchanged", (await p.evaluate(() => localStorage.getItem("clawbot:layout"))) === "chat" && (await p.locator("main.layout--chat").count()) === 1);
  await ctx.close();
}

// 6b. full layout with mocked cameras and robot state (no arm call): real camera and statistics spotlights
for (const vp of [{ width: 1440, height: 900, name: "full-light" }, { width: 1440, height: 900, name: "full-dark", dark: true }, { width: 390, height: 844, name: "full-mobile" }, { width: 820, height: 1180, name: "full-tablet" }]) {
  const { ctx, p } = await page({ viewport: vp, dark: vp.dark, dsf: 2, mock: true, init: () => localStorage.setItem("clawbot:layout", "full") });
  await ctx.addCookies([{ name: "clawbot_tutorial_seen", value: "1", url: URL }]);
  await p.goto(URL); await sleep(3000);
  await p.locator("textarea").fill("Range les cubes selon leur couleur."); await p.keyboard.press("Enter");
  await p.waitForFunction(() => document.querySelector("[data-tour=execution]") && !document.querySelector(".msg__note--live"), null, { timeout: 90000 }).catch(() => {});
  await sleep(1500);
  await p.getByRole("button", { name: "Ouvrir les paramètres de ClawBot" }).click(); await sleep(300);
  await p.getByRole("button", { name: "Recommencer le tutoriel" }).click(); await sleep(600);
  await p.getByRole("button", { name: "Commencer le tutoriel" }).click();
  const seen = await walk(p, vp.name);
  check(`${vp.name}: real camera and statistics steps`, seen.includes("Ses yeux sur la scène") && seen.includes("La scène en un coup d'œil"), seen.join(" | "));
  await ctx.close();
}

// 7. tablet and mobile
for (const vp of [{ width: 820, height: 1180, name: "tablet" }, { width: 390, height: 844, name: "mobile" }]) {
  const { ctx, p } = await page({ viewport: vp, dsf: 2, dark: vp.name === "mobile" });
  await p.goto(URL); await sleep(2000);
  await p.screenshot({ path: `${OUT}/intro-${vp.name}.png` });
  await p.getByRole("button", { name: "Commencer le tutoriel" }).click();
  await walk(p, vp.name);
  await ctx.close();
}

// 8. layout change during a step: the spotlight follows the element
{
  const { ctx, p } = await page();
  await p.goto(URL); await sleep(1500);
  await p.getByRole("button", { name: "Commencer le tutoriel" }).click(); await sleep(400);
  await p.locator(".tour__bubble .tour__btn--primary").click(); await sleep(800); // composer step
  const before = await p.evaluate(() => document.querySelector(".tour__spot").getBoundingClientRect().width);
  await p.setViewportSize({ width: 900, height: 800 }); await sleep(900);
  const after = await p.evaluate(() => ({ spot: document.querySelector(".tour__spot").getBoundingClientRect(), el: document.querySelector("[data-tour=composer]").getBoundingClientRect() }));
  const ex = Math.max(4, after.el.left - 6), er = Math.min(900 - 4, after.el.right + 6);
  check("resize: spotlight follows the element", Math.abs(after.spot.left - ex) < 2 && Math.abs(after.spot.width - (er - ex)) < 2 && after.spot.width !== before, `${before} -> ${after.spot.width}`);
  await ctx.close();
}

await browser.close();
console.log(`\n${results.filter(Boolean).length}/${results.length} checks passed`);
process.exit(results.every(Boolean) ? 0 : 1);
