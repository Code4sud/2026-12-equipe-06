#!/usr/bin/env node
/**
 * Browser checks for the execution UI (action plan states), the clarification cards and the independent
 * cameras / statistics layout, against the agent server in SIMULATION:
 *
 *   cd code && python -m clawbot serve --dry-run --port 8111      # simulated scene: the sandbox is never called
 *   node ui/qa/execution-qa.mjs [--url http://127.0.0.1:8111/] [--shots /tmp/shots]
 *
 * The real agent runs (understanding, perception of the simulated scene, plan, steps, checks); only gestures and
 * cameras are simulated, so no arm ever moves. One part replays a crafted NDJSON stream (mocked /run) to show every
 * step state at once, in light and dark themes.
 * Needs Playwright with its Chromium (not a project dependency: dev tool only).
 */
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";

const argv = process.argv.slice(2);
const opt = (name, def) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : def);
const URL = opt("--url", "http://127.0.0.1:8111/");
const SHOTS = opt("--shots", "");
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  ({ chromium } = createRequire(import.meta.url)("playwright"));
}

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};

const browser = await chromium.launch();
const shot = async (page, name, opts = {}) => SHOTS && page.screenshot({ path: `${SHOTS}/${name}.png`, ...opts });

async function open(theme = "light", viewport = { width: 1440, height: 900 }, layout = "chat") {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  await ctx.addInitScript(([t, l]) => {
    localStorage.setItem("clawbot:theme", t);
    localStorage.setItem("clawbot:layout", l);
    localStorage.setItem("clawbot:robot", "http://sandbox.test");
  }, [theme, layout]);
  const page = await ctx.newPage();
  await page.goto(URL);
  await page.waitForSelector(".composer textarea:not([disabled])", { timeout: 15000 });
  return page;
}

async function say(page, text) {
  const n = await page.locator(".msg__agent").count();
  await page.fill(".composer textarea", text);
  await page.keyboard.press("Enter");
  await page.waitForFunction((k) => document.querySelectorAll(".msg__agent").length > k, n);
}
/** waits for the latest agent message to end (no live line, no running step) */
async function settled(page, timeout = 60000) {
  await page.waitForFunction(
    () => {
      const last = [...document.querySelectorAll(".msg__agent")].pop();
      return last && last.querySelector(".msg__text") && !last.querySelector(".plan__step--running");
    },
    null,
    { timeout },
  );
  return page.locator(".msg__agent").last();
}
const layoutOf = (page) => page.evaluate(() => document.querySelector("main.layout").className);

/* ---------- 1. Chatbot + statistiques without cameras (the bug), from « Chatbot uniquement » ---------- */
{
  const page = await open("light", { width: 1440, height: 900 }, "chat");
  await page.waitForTimeout(2500); // robot state polled once: statistics exist
  check("layout: starts in Chatbot uniquement", /layout--chat/.test(await layoutOf(page)));
  await say(page, "Affiche uniquement les statistiques");
  await settled(page);
  let cls = await layoutOf(page);
  check("bug: « Affiche uniquement les statistiques » shows chatbot + statistics", /layout--statistics/.test(cls), cls);
  check("bug: the cameras stay hidden", (await page.locator(".side__cams").count()) === 0);
  await shot(page, "layout-stats-only-light");
  await page.click('button[aria-label="Ouvrir les paramètres de ClawBot"]');
  const checked = await page.locator('.layouts [role="radio"][aria-checked="true"]').count();
  const hint = await page.locator("#settings-layout-state").innerText();
  check("settings: no predefined card checked for the custom layout", checked === 0);
  check("settings: discreet custom state names it", /personnalisé : Chatbot \+ statistiques/.test(hint), hint);
  await shot(page, "settings-custom-layout");
  await page.keyboard.press("Escape");

  await say(page, "Affiche les caméras");
  await settled(page);
  await page.waitForTimeout(1500);
  cls = await layoutOf(page);
  check("« Affiche les caméras »: cameras + statistics", /layout--cameras/.test(cls) && /layout--stats/.test(cls), cls);
  await page.click('button[aria-label="Ouvrir les paramètres de ClawBot"]');
  const full = await page.locator('.layouts [role="radio"][aria-checked="true"]').innerText();
  check("settings: the full card is selected again", /caméras \+ statistiques/.test(full), full);
  await page.keyboard.press("Escape");

  await say(page, "Masque les caméras");
  await settled(page);
  cls = await layoutOf(page);
  check("« Masque les caméras »: statistics stay", /layout--statistics/.test(cls), cls);

  await say(page, "Masque les statistiques");
  await settled(page);
  cls = await layoutOf(page);
  check("« Masque les statistiques »: the chat takes the whole space", /layout--chat/.test(cls) && !(await page.locator("aside.side").count()), cls);
  await page.context().close();
}

/* ---------- 2. Live action plan, single selection, resume with the real identifier ---------- */
{
  const page = await open("light");
  await say(page, "Dépose le cube vert sur le plateau jaune.");
  await page.waitForSelector(".choice", { timeout: 30000 });
  const cards = page.locator(".choice");
  const n = await cards.count();
  const roles = await cards.evaluateAll((els) => els.map((e) => e.getAttribute("role")));
  check("clarification: one card per green cube (3)", n === 3, String(n));
  check("clarification: single choice uses radios", roles.every((r) => r === "radio"));
  const ids = await page.locator(".choice__id").allInnerTexts();
  check("clarification: cards show real identifiers", ids.every((t) => /^cube-vert-\d+$/.test(t)), ids.join(", "));
  const confirm = page.locator(".choices__confirm");
  check("clarification: confirmation disabled before any choice", await confirm.isDisabled());
  const interrupted = await page.locator(".plan__step--cancelled").count();
  check("plan: the step waiting for the answer reads as interrupted, not failed", interrupted >= 1 && !(await page.locator(".plan__step--failed").count()));
  await cards.nth(0).click();
  await cards.nth(2).click();
  const on = await cards.evaluateAll((els) => els.map((e) => e.getAttribute("aria-checked")));
  check("clarification: a new card replaces the previous one", JSON.stringify(on) === '["false","false","true"]', on.join());
  await shot(page, "choices-single-light");
  const chosenId = ids[2];
  const reqs = [];
  page.on("request", (r) => r.url().endsWith("/run") && reqs.push(r.postDataJSON()));
  await confirm.click();
  await page.waitForTimeout(300);
  check("clarification: the real identifier is sent", reqs[0]?.selection?.[0] === chosenId, JSON.stringify(reqs[0]));
  // the resumed mission moves the simulated arm at a visible pace: the running step is the backend's current one
  await page.waitForSelector(".msg__agent:last-of-type .plan__step--running, .msg:last-child .plan__step--running", { timeout: 20000 });
  const running = await page.locator(".plan__step--running").count();
  const spin = await page.locator(".plan__step--running .plan__mark").evaluate((el) => getComputedStyle(el).animationName);
  const sub = await page.locator(".plan__step--running .plan__subtext").innerText();
  check("plan: exactly one running step while the agent works", running === 1);
  check("plan: the running step spins (real backend state)", spin === "spin", spin);
  check("plan: the running step says what the agent is doing", sub.length > 3, sub.slice(0, 80));
  check("plan: pending steps shown neutral", (await page.locator(".plan__step--pending").count()) >= 1);
  await shot(page, "plan-running-light");
  const last = await settled(page, 90000);
  const text = await last.locator(".msg__text").innerText();
  check("resume: mission done with the chosen cube", /Mission réussie/.test(text), text);
  const first = await last.locator(".plan__step").first().innerText();
  check("resume: the instruction is not read again", /Reprendre la consigne avec votre choix/.test(first), first);
  const states = await last.locator(".plan__step").evaluateAll((els) => els.map((e) => e.className.split("--")[1]));
  check("plan: every step ends done or skipped", states.every((s) => s === "done" || s === "skipped"), states.join());
  check("clarification: the answered question keeps its choice, read-only", (await page.locator(".choices--closed .choice--on").count()) === 1);
  await shot(page, "plan-done-light");

  /* ---------- 3. Multiple selection, bounded by the quantity in the instruction ---------- */
  await say(page, "Dépose deux cubes verts sur le plateau bleu.");
  await page.waitForSelector(".choices:not(.choices--closed) .choice", { timeout: 30000 });
  const open2 = page.locator(".choices:not(.choices--closed) .choice");
  const roles2 = await open2.evaluateAll((els) => els.map((e) => e.getAttribute("role")));
  check("multiple: checkboxes for « deux cubes »", roles2.length >= 3 && roles2.every((r) => r === "checkbox"), roles2.join());
  await open2.nth(0).click();
  await open2.nth(1).click();
  await open2.nth(2).click({ force: true }); // above the max: refused
  const on2 = await open2.evaluateAll((els) => els.map((e) => e.getAttribute("aria-checked")));
  check("multiple: selection bounded by the quantity (2)", on2.filter((x) => x === "true").length === 2, on2.join());
  await shot(page, "choices-multiple-light");
  await page.locator(".choices:not(.choices--closed) .choices__confirm").click();
  const last2 = await settled(page, 120000);
  const text2 = await last2.locator(".msg__text").innerText();
  check("multiple: mission done with the chosen cubes", /Mission réussie/.test(text2), text2);

  /* ---------- 4. Object that does not exist ---------- */
  await say(page, "Dépose le cube bleu sur le plateau rouge.");
  const last3 = await settled(page, 60000);
  const q = await last3.locator(".msg__text").innerText();
  check("missing object: explained", /Je ne vois pas le cube bleu/.test(q), q);

  /* ---------- 5. Conversational commands still answer ---------- */
  await say(page, "Quelles sont les règles ?");
  const last4 = await settled(page);
  check("conversation: rules question still answered", (await last4.locator(".msg__text").innerText()).length > 5);
  await page.context().close();
}

/* ---------- 6. Every step state at once (crafted stream), light / dark / mobile ---------- */
const STEPS = [
  { label: "Comprendre la consigne", state: "done" },
  { label: "Observer la scène", state: "done" },
  { label: "Saisir le cube vert", state: "failed", detail: "Le cube a glissé de la pince" },
  { label: "Retrouver l'objet tombé", state: "doing" },
  { label: "Attendre la réponse", state: "interrupted", detail: "En attente de votre réponse" },
  { label: "Déposer dans le plateau jaune", state: "todo" },
  { label: "Vérifier le résultat", state: "cancelled" },
];
for (const [theme, vp, name] of [["light", { width: 1440, height: 900 }, "light"], ["dark", { width: 1440, height: 900 }, "dark"], ["dark", { width: 390, height: 844 }, "mobile-dark"]]) {
  const page = await open(theme, vp);
  await page.route("**/run", async (route) => {
    const lines = [
      { type: "log", entry: { ts: 1, event: "steps", detail: "plan", steps: STEPS } },
      { type: "log", entry: { ts: 2, event: "reasoning", detail: "Je cherche le cube tombé près du plateau." } },
      { type: "log", entry: { ts: 3, event: "perception", detail: "après la chute : 5 objets, 3 plateaux" } },
      { type: "result", ok: false, question: null, verification: "Mission échouée : le cube a glissé de la pince.", steps: [], log: [] },
    ];
    // the stream ends with the running step still open: the UI settles it as interrupted, never as running or done
    await route.fulfill({ status: 200, contentType: "application/x-ndjson", body: lines.map((l) => JSON.stringify(l)).join("\n") + "\n" });
  });
  await page.fill(".composer textarea", "Démonstration des états");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".plan__step--failed");
  const vis = await page.locator(".plan__step").evaluateAll((els) => els.map((e) => e.className.split("--")[1]));
  check(`states (${name}): five visual states rendered`, ["done", "failed", "cancelled"].every((s) => vis.includes(s)), vis.join());
  const reasons = await page.locator(".plan__step--failed .plan__subtext").innerText();
  check(`states (${name}): failure explained`, /glissé/.test(reasons));
  await page.waitForTimeout(800); // smooth scroll and arrival transitions done
  await page.locator(".plan").last().scrollIntoViewIfNeeded();
  await shot(page, `plan-states-${name}`);
  await page.context().close();
}

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
