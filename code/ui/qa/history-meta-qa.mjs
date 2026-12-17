#!/usr/bin/env node
/**
 * Browser checks for the chat command history (↑ / ↓) and the answer details shown on hover, fully offline.
 *
 * Every server route the UI calls (/health, /robot-state, /camera, /run) is answered by a mock inside the
 * browser: no request reaches the agent server, the sandbox or Oreus, and the arm never moves.
 *
 * Usage: npm run build && npx vite preview --port 4173 &
 *        node qa/history-meta-qa.mjs [--url http://localhost:4173/] [--shots DIR]
 * Needs Playwright with its Chromium (not a project dependency: dev tool only).
 */
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const argv = process.argv.slice(2);
const URL = argv.includes("--url") ? argv[argv.indexOf("--url") + 1] : "http://localhost:4173/";
const SHOTS = argv.includes("--shots") ? argv[argv.indexOf("--shots") + 1] : os.tmpdir();

let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  try {
    ({ chromium } = createRequire(import.meta.url)("playwright"));
  } catch {
    console.error("Playwright is required: npm i -g playwright && npx playwright install chromium");
    process.exit(2);
  }
}

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};
const sp = (s) => (s ?? "").replace(/\s/g, " ");

/** /run answer: an instruction containing "local" is answered without calling Oreus (no usage). */
function runAnswer(instruction) {
  const ts = Date.now() / 1000;
  const log = instruction.includes("local")
    ? [{ ts, event: "intent", detail: "commande locale" }]
    : [
        { ts, event: "reasoning", detail: "Je confie la lecture de la consigne à l'agent Oreus." },
        { ts, event: "intent", detail: "agent Oreus : {…}", tokens: 2119, tokens_in: 2084, tokens_out: 35 },
      ];
  return (
    log.map((entry) => JSON.stringify({ type: "log", entry })).join("\n") +
    "\n" +
    JSON.stringify({ type: "result", ok: true, question: null, verification: `Fait : ${instruction}`, steps: [], log: [] }) +
    "\n"
  );
}

async function setup(browser, { viewport = { width: 1280, height: 800 }, theme = "light", touch = false, context } = {}) {
  context ??= await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, deviceScaleFactor: 2 });
  const page = await context.newPage();
  await page.addInitScript((t) => localStorage.setItem("clawbot:theme", t), theme);
  const calls = { run: [] };
  await page.route("**/health", (r) =>
    r.fulfill({ json: { status: "ok", robot_url: "http://sandbox.invalid", busy: false, transcription: false, scenarios: [] } }),
  );
  await page.route("**/robot-state**", (r) => r.fulfill({ json: { so101f: { status: { connected: true, mode: "sim" } } } }));
  await page.route(/\/(camera|depth-preview)/, (r) => r.fulfill({ status: 404, body: "" }));
  await page.route("**/run", async (r) => {
    const body = r.request().postDataJSON();
    calls.run.push(body);
    await r.fulfill({ contentType: "application/x-ndjson", body: runAnswer(body.instruction) });
  });
  await page.goto(URL);
  await page.waitForSelector(".composer textarea:not([disabled])", { timeout: 10000 });
  return { context, page, calls };
}

const box = (page) => page.locator(".composer textarea");
const value = (page) => box(page).inputValue();
async function send(page, text) {
  await box(page).fill(text);
  await page.keyboard.press("Enter");
  await page.waitForFunction((t) => [...document.querySelectorAll(".msg__text")].some((e) => e.textContent?.includes(t)), text);
}

const browser = await chromium.launch();
try {
  // ---------- history, desktop
  {
    const { context, page, calls } = await setup(browser);
    await send(page, "Trie les cubes");
    await send(page, "Range la zone");
    await send(page, "Masque les statistiques");
    await send(page, "Range la zone"); // duplicate: moves to the newest place
    check("commands are sent with Enter", calls.run.length === 4);

    await box(page).fill("brouillon non envoyé");
    const seen = [];
    for (const k of ["ArrowUp", "ArrowUp", "ArrowUp", "ArrowUp", "ArrowDown", "ArrowDown", "ArrowDown"]) {
      await page.keyboard.press(k);
      seen.push(await value(page));
    }
    check(
      "↑ climbs the history without duplicates, ↓ comes back to the unsent draft",
      JSON.stringify(seen) ===
        JSON.stringify(["Range la zone", "Masque les statistiques", "Trie les cubes", "Trie les cubes", "Masque les statistiques", "Range la zone", "brouillon non envoyé"]),
      seen.join(" | "),
    );
    check("browsing the history sends nothing", calls.run.length === 4);

    // edit a recalled command, then Enter
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    const caret = await box(page).evaluate((el) => [el.selectionStart, el.value.length]);
    check("a recalled command is put in the input with the caret at its end", caret[0] === caret[1] && (await value(page)) === "Masque les statistiques");
    await page.keyboard.type(" et la caméra pince");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(200);
    check("an edited command is sent as edited", calls.run.at(-1)?.instruction === "Masque les statistiques et la caméra pince" && (await value(page)) === "");
    await page.keyboard.press("ArrowUp");
    check("the edited command becomes the newest entry", (await value(page)) === "Masque les statistiques et la caméra pince");
    await page.keyboard.press("ArrowDown");

    // multi-line text: Shift+Enter still breaks lines and the arrows move the caret between them first
    await box(page).fill("");
    await page.keyboard.type("ligne 1");
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("ligne 2");
    check("Shift+Enter still inserts a line break", (await value(page)) === "ligne 1\nligne 2" && calls.run.length === 5);
    await page.keyboard.press("ArrowUp");
    const afterUp = await box(page).evaluate((el) => ({ v: el.value, s: el.selectionStart }));
    check("↑ on the second line moves the caret, not the history", afterUp.v === "ligne 1\nligne 2" && afterUp.s <= 7);
    await page.keyboard.press("ArrowUp");
    check("↑ on the first line then opens the history", (await value(page)) === "Masque les statistiques et la caméra pince");
    await page.keyboard.press("ArrowDown");
    check("↓ gives back the multi-line draft", (await value(page)) === "ligne 1\nligne 2");
    await page.keyboard.press("Shift+ArrowUp");
    check("Shift+↑ keeps selecting text", (await value(page)) === "ligne 1\nligne 2");

    // arrows outside the input do not touch it
    await box(page).fill("");
    await page.locator(".chat__scroll").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("ArrowUp");
    check("arrows outside the input leave the history alone", (await value(page)) === "");

    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("clawbot:history:v1") ?? "[]"));
    check(
      "only the operator's commands are stored, never ClawBot's answers",
      JSON.stringify(stored) === JSON.stringify(["Trie les cubes", "Masque les statistiques", "Range la zone", "Masque les statistiques et la caméra pince"]) &&
        !stored.some((s) => s.startsWith("Fait :")),
      JSON.stringify(stored),
    );

    // persistence across a reload
    await page.reload();
    await page.waitForSelector(".composer textarea:not([disabled])");
    await box(page).focus();
    await page.keyboard.press("ArrowUp");
    check("the history survives a page reload", (await value(page)) === "Masque les statistiques et la caméra pince");
    await page.keyboard.press("ArrowDown");

    // ---------- answer details on hover
    await send(page, "Trie les cubes par couleur");
    await send(page, "Commande local");
    const agents = page.locator(".msg--agent");
    const [withUsage, without] = [agents.nth(0), agents.nth(1)];
    const opacity = (loc) => loc.locator(".meta").evaluate((el) => getComputedStyle(el).opacity);
    await page.mouse.move(5, 5);
    await page.waitForTimeout(200);
    check("details are hidden until the answer is hovered", (await opacity(withUsage)) === "0");
    const before = await withUsage.boundingBox();
    await withUsage.hover();
    await page.waitForTimeout(200);
    const after = await withUsage.boundingBox();
    check("hovering an answer reveals its details", (await opacity(withUsage)) === "1" && (await opacity(without)) === "0");
    check("revealing the details moves nothing", before.height === after.height && before.y === after.y);
    const meta = sp(await withUsage.locator(".meta").innerText());
    check("date and time of the answer", /\d{1,2} déc\. 2026.*\d{2}:\d{2}:\d{2}/.test(meta), meta);
    check("measured tokens with the input / output split", meta.includes("2 119 tokens") && meta.includes("2 084 entrée · 35 sortie"));
    check("token cost converted to euros, labelled as an estimate", meta.includes("≈ 0,00031 € estimé"));
    check("energy in Wh and its electricity cost, kept apart and labelled", meta.includes("≈ 0,0062 Wh estimé · électricité ≈ 0,0000011 €"));
    const titles = await withUsage.locator(".meta__item").evaluateAll((els) => els.map((e) => e.getAttribute("title")));
    check("each estimate explains its method", /Mistral Small 4/.test(titles[2]) && /BCE/.test(titles[2]) && /EcoLogits/.test(titles[3]));
    await without.hover();
    const missing = sp(await without.locator(".meta").innerText());
    check(
      "missing usage is shown as unavailable, never a zero",
      missing.includes("Tokens : non disponible") && missing.includes("Coût : non disponible") && missing.includes("Énergie : non disponible") && !/\b0 tokens/.test(missing),
      missing,
    );
    await withUsage.hover();
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(SHOTS, "meta-light-desktop.png") });
    await context.close();
  }

  // ---------- dark theme, desktop
  {
    const { context, page } = await setup(browser, { theme: "dark" });
    await send(page, "Trie les cubes par couleur");
    await send(page, "Commande local");
    const first = page.locator(".msg--agent").first();
    await first.hover();
    await page.waitForTimeout(150);
    const [fg, bg] = await first.locator(".meta").evaluate((el) => [getComputedStyle(el.querySelector(".meta__item")).color, getComputedStyle(document.body).backgroundColor]);
    check("dark theme: details use the dark palette", (await page.evaluate(() => document.documentElement.dataset.theme)) === "dark" && fg !== bg, `${fg} on ${bg}`);
    await page.screenshot({ path: path.join(SHOTS, "meta-dark-desktop.png") });
    await context.close();
  }

  // ---------- touch screen, mobile width, both themes
  for (const theme of ["light", "dark"]) {
    const { context, page } = await setup(browser, { viewport: { width: 390, height: 780 }, touch: true, theme });
    const noHover = await page.evaluate(() => matchMedia("(hover: none)").matches);
    await send(page, "Trie les cubes par couleur");
    await send(page, "Commande local");
    const op = await page.locator(".msg--agent .meta").first().evaluate((el) => getComputedStyle(el).opacity);
    check(`${theme}, touch 390px: details always visible without hover`, noHover && op === "1", `hover:none=${noHover}`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    check(`${theme}, touch 390px: no horizontal overflow`, !overflow);
    await box(page).focus();
    await page.keyboard.press("ArrowUp");
    check(`${theme}, touch 390px: history works`, (await value(page)) === "Commande local");
    await page.keyboard.press("ArrowDown");
    await page.screenshot({ path: path.join(SHOTS, `meta-${theme}-mobile.png`) });
    await context.close();
  }
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
