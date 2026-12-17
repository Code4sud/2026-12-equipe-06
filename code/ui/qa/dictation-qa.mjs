#!/usr/bin/env node
/**
 * Browser checks for chat dictation (microphone button), fully offline.
 *
 * Every server route the UI calls (/health, /robot-state, /camera, /run,
 * /transcribe) is answered by a mock inside the browser: no request reaches
 * the agent server, the sandbox or Oreus. The microphone is Chromium's fake
 * capture device (a test tone), or a stub that fails / stays silent.
 *
 * Usage: npm run build && npx vite preview --port 4173 &
 *        node qa/dictation-qa.mjs [--url http://localhost:4173/]
 * Needs Playwright with its Chromium (not a project dependency: dev tool only).
 */
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const argv = process.argv.slice(2);
const URL = argv.includes("--url") ? argv[argv.indexOf("--url") + 1] : "http://localhost:4173/";

let chromium;
try {
  ({ chromium } = await import("playwright"));
} catch {
  try {
    // a global install is found through NODE_PATH by require, not by import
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

/** Wraps getUserMedia to keep the tracks (cleanup checks), or replaces it (denied / silent microphone). */
const micStub = (mode) => {
  window.__tracks = [];
  const md = navigator.mediaDevices;
  const real = md.getUserMedia.bind(md);
  md.getUserMedia = async (c) => {
    if (mode === "denied") throw new DOMException("Permission denied", "NotAllowedError");
    if (mode === "missing") throw new DOMException("Requested device not found", "NotFoundError");
    let stream;
    if (mode === "silent") {
      const ctx = new AudioContext();
      await ctx.resume();
      const osc = ctx.createOscillator();
      const mute = ctx.createGain();
      mute.gain.value = 0; // a running graph that outputs digital silence
      const dest = ctx.createMediaStreamDestination();
      osc.connect(mute).connect(dest);
      osc.start();
      stream = dest.stream;
    } else stream = await real(c);
    window.__tracks.push(...stream.getTracks());
    return stream;
  };
};

async function setup(browser, { transcription = true, mic = "fake", viewport = { width: 1280, height: 800 }, transcribe } = {}) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  await page.addInitScript(micStub, mic);
  const calls = { transcribe: [], run: [] };
  await page.route("**/health", (r) => r.fulfill({
    json: { status: "ok", robot_url: "http://sandbox.invalid", busy: false, transcription, scenarios: [] },
  }));
  await page.route("**/robot-state**", (r) => r.fulfill({ json: { so101f: { status: { connected: true, mode: "sim" } } } }));
  await page.route(/\/(camera|depth-preview)/, (r) => r.fulfill({ status: 404, body: "" }));
  await page.route("**/run", async (r) => {
    calls.run.push(r.request().postDataJSON());
    await r.fulfill({
      contentType: "application/x-ndjson",
      body: JSON.stringify({ type: "result", ok: true, question: null, verification: "ok", steps: [], log: [] }) + "\n",
    });
  });
  await page.route("**/transcribe", async (r) => {
    const req = r.request();
    calls.transcribe.push({ type: req.headers()["content-type"], body: req.postDataBuffer() });
    if (transcribe) return transcribe(r);
    await new Promise((res) => setTimeout(res, 600));
    await r.fulfill({ json: { text: "Dépose le cube bleu sur le plateau bleu." } });
  });
  await page.goto(URL);
  await page.waitForSelector(".composer textarea:not([disabled])", { timeout: 10000 });
  return { context, page, calls };
}

const tracksEnded = (page) => page.evaluate(() => window.__tracks.length > 0 && window.__tracks.every((t) => t.readyState === "ended"));
const mic = (page) => page.locator("button.mic");
const textarea = (page) => page.locator(".composer textarea");

const browser = await chromium.launch({
  args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
});

try {
  // 1. hidden when the server has no ASR key
  {
    const { context, page } = await setup(browser, { transcription: false });
    check("microphone hidden when transcription is not configured", (await mic(page).count()) === 0);
    await context.close();
  }

  // 2. record, stop, transcribe, insert, edit, send
  {
    const { context, page, calls } = await setup(browser);
    check("microphone button shown next to send", (await mic(page).count()) === 1 &&
      (await mic(page).getAttribute("aria-label")) === "Dicter un message");
    await mic(page).click();
    await page.waitForSelector("button.mic.mic--recording", { timeout: 5000 });
    check("recording state: pressed, red, timer, hint",
      (await mic(page).getAttribute("aria-pressed")) === "true" &&
      (await page.locator(".mic__timer").isVisible()) &&
      (await page.locator(".hint").innerText()).includes("Enregistrement"));
    await page.waitForTimeout(1300);
    check("timer advances", (await page.locator(".mic__timer").innerText()) === "0:01");
    await mic(page).click();
    await page.waitForSelector("button.mic.mic--transcribing", { timeout: 5000 });
    check("transcribing state: spinner, button disabled",
      (await mic(page).isDisabled()) && (await page.locator(".mic__spinner").count()) === 1 &&
      (await mic(page).getAttribute("aria-busy")) === "true");
    check("microphone released as soon as recording stops", await tracksEnded(page));
    await page.waitForSelector("button.mic.mic--idle", { timeout: 10000 });
    const sent = calls.transcribe[0];
    const wav = sent?.body;
    check("audio sent as 16 kHz mono 16-bit WAV",
      sent?.type === "audio/wav" && wav?.subarray(0, 4).toString() === "RIFF" &&
      wav.readUInt16LE(22) === 1 && wav.readUInt32LE(24) === 16000 && wav.readUInt16LE(34) === 16,
      wav ? `${wav.length} bytes, ${((wav.length - 44) / 32000).toFixed(2)} s` : "no request");
    check("transcript inserted in the input, not sent",
      (await textarea(page).inputValue()) === "Dépose le cube bleu sur le plateau bleu." && calls.run.length === 0);
    check("input focused after insertion", await textarea(page).evaluate((el) => el === document.activeElement));
    await textarea(page).press("End");
    await page.keyboard.press("Backspace");
    await page.keyboard.type(", puis vérifie.");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
    check("edited transcript is what gets sent",
      calls.run[0]?.instruction === "Dépose le cube bleu sur le plateau bleu, puis vérifie.", calls.run[0]?.instruction);

    // dictation appends to an existing draft
    await textarea(page).fill("Prends le cube jaune");
    await mic(page).click();
    await page.waitForSelector("button.mic.mic--recording");
    await page.waitForTimeout(700);
    await mic(page).click();
    await page.waitForSelector("button.mic.mic--idle", { timeout: 10000 });
    check("dictation appended to the typed draft",
      (await textarea(page).inputValue()) === "Prends le cube jaune Dépose le cube bleu sur le plateau bleu.");
    await context.close();
  }

  // 3. Escape cancels without transcribing
  {
    const { context, page, calls } = await setup(browser);
    await mic(page).click();
    await page.waitForSelector("button.mic.mic--recording");
    await page.waitForTimeout(600);
    await page.keyboard.press("Escape");
    await page.waitForSelector("button.mic.mic--idle", { timeout: 5000 });
    await page.waitForTimeout(300);
    check("Escape cancels: no upload, microphone released, input untouched",
      calls.transcribe.length === 0 && (await tracksEnded(page)) && (await textarea(page).inputValue()) === "");
    await context.close();
  }

  // 4. permission denied / no device
  for (const [modeName, expected] of [["denied", "refusé"], ["missing", "Aucun micro"]]) {
    const { context, page, calls } = await setup(browser, { mic: modeName });
    await mic(page).click();
    const alert = page.locator(".hint--error");
    await alert.waitFor({ timeout: 5000 });
    check(`microphone ${modeName}: clear message, back to idle`,
      (await alert.innerText()).includes(expected) && (await alert.getAttribute("role")) === "alert" &&
      (await mic(page).getAttribute("class")).includes("mic--idle") && calls.transcribe.length === 0,
      await alert.innerText());
    await textarea(page).fill("x");
    check("typing clears the error", (await alert.count()) === 0);
    await context.close();
  }

  // 5. silent microphone: rejected locally, nothing uploaded
  {
    const { context, page, calls } = await setup(browser, { mic: "silent" });
    await mic(page).click();
    await page.waitForSelector("button.mic.mic--recording");
    await page.waitForTimeout(800);
    await mic(page).click();
    const alert = page.locator(".hint--error");
    await alert.waitFor({ timeout: 8000 });
    check("silent recording reported, not uploaded",
      (await alert.innerText()).includes("Aucun son") && calls.transcribe.length === 0, await alert.innerText());
    await context.close();
  }

  // 6. server and network errors
  const failures = [
    ["server 503 detail shown", (r) => r.fulfill({ status: 503, json: { detail: "Dictée non configurée sur le serveur (IQ_OREUS_ASR_KEY)." } }), "non configurée"],
    ["server 502 detail shown", (r) => r.fulfill({ status: 502, json: { detail: "Service de transcription injoignable." } }), "injoignable"],
    ["network failure handled", (r) => r.abort("connectionrefused"), "Serveur de dictée injoignable"],
    ["empty transcript handled", (r) => r.fulfill({ json: { text: "" } }), "Aucune parole"],
  ];
  for (const [name, transcribe, expected] of failures) {
    const { context, page } = await setup(browser, { transcribe });
    await textarea(page).fill("brouillon");
    await mic(page).click();
    await page.waitForSelector("button.mic.mic--recording");
    await page.waitForTimeout(700);
    await mic(page).click();
    const alert = page.locator(".hint--error");
    await alert.waitFor({ timeout: 8000 });
    check(name + ", draft kept",
      (await alert.innerText()).includes(expected) && (await textarea(page).inputValue()) === "brouillon" &&
      (await mic(page).getAttribute("class")).includes("mic--idle"), await alert.innerText());
    await context.close();
  }

  // 7. existing messaging unchanged, and the composer on small screens
  for (const viewport of [{ width: 390, height: 844 }, { width: 768, height: 1024 }, { width: 1440, height: 900 }]) {
    const { context, page, calls } = await setup(browser, { viewport });
    const box = await page.locator(".composer__inner").boundingBox();
    const micBox = await mic(page).boundingBox();
    const sendBox = await page.locator("button.send").boundingBox();
    const inside = (b) => b && b.x >= box.x && b.x + b.width <= box.x + box.width + 0.5;
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    check(`${viewport.width}px: mic and send fit the composer, no horizontal overflow`,
      inside(micBox) && inside(sendBox) && micBox.x + micBox.width <= sendBox.x && !overflow && micBox.width >= 32);
    await textarea(page).fill("Dépose le cube rouge sur le plateau bleu.");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
    check(`${viewport.width}px: typed messages still sent with Enter`,
      calls.run[0]?.instruction === "Dépose le cube rouge sur le plateau bleu." && calls.transcribe.length === 0);
    if (viewport.width === 390) await page.screenshot({ path: path.join(os.tmpdir(), "dictation-mobile.png") });
    await context.close();
  }
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
