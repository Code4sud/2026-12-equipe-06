#!/usr/bin/env node
/**
 * Browser checks for the dynamic dashboard layout, fully offline.
 *
 * Every server route the UI calls (/health, /robot-state, /camera, /run) is answered by a mock inside the browser:
 * no request reaches the agent server, the sandbox or the robot (no arm movement, no command sent).
 *
 * Checks, at desktop, laptop, tablet and mobile sizes:
 *   - the four camera / statistics combinations and their layout (cameras + panel, cameras only,
 *     statistics shown directly, chat only), with no empty container or placeholder;
 *   - the statistics tab (open by default, closes and reopens);
 *   - agent display commands ("Masque / Affiche les statistiques"): the UI state really changes, and every
 *     instruction carries the layout the operator sees ({display: {cameras, stats}});
 *   - cameras and statistics appearing and disappearing without a reload, the chat never remounted, the
 *     statistics preference kept across transitions;
 *   - no overflow, no overlap, the composer stays on screen.
 *
 * Usage: npm run build && npx vite preview --port 4173 &
 *        node qa/layout-qa.mjs [--url http://localhost:4173/]
 * Needs Playwright with its Chromium (not a project dependency: dev tool only).
 */
import { createRequire } from "node:module";

const argv = process.argv.slice(2);
const URL = argv.includes("--url") ? argv[argv.indexOf("--url") + 1] : "http://localhost:4173/";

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

const VIEWPORTS = [
  { width: 1440, height: 900, name: "desktop 1440" },
  { width: 1024, height: 768, name: "laptop 1024" },
  { width: 768, height: 1024, name: "tablet 768" },
  { width: 390, height: 844, name: "mobile 390" },
];

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

/**
 * Mocked server whose availability can change during a test.
 * cameras: frames served or 404; robot: sandbox state readable or 500 (then no statistics until the agent works).
 */
async function setup(browser, viewport, { cameras = true, robot = true, visible = null } = {}) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const state = { cameras, robot, runs: [] };
  if (visible) await page.addInitScript((v) => localStorage.setItem("clawbot:cameras:v2", JSON.stringify(v)), visible);
  await page.route("**/health", (r) => r.fulfill({
    json: { status: "ok", robot_url: "http://sandbox.invalid", busy: false, transcription: false, scenarios: [] },
  }));
  await page.route("**/robot-state**", (r) => (state.robot
    ? r.fulfill({ json: { so101f: { status: { connected: true, mode: "sim" }, pose: { data: { x: 0.2, y: 0, z: 0.1 } } } } })
    : r.fulfill({ status: 500, json: { error: "indisponible" } })));
  await page.route(/\/(camera|depth-preview)/, (r) => (state.cameras
    ? r.fulfill({ contentType: "image/png", body: PNG })
    : r.fulfill({ status: 404, body: "" })));
  // the agent server's display commands (clawbot/commands.py), the rest is a mission that did some work
  await page.route("**/run", async (r) => {
    const req = r.request().postDataJSON();
    state.runs.push(req);
    const t = req.instruction.toLowerCase();
    const stats = /stat/.test(t) ? !/masque|hide|ferme/.test(t) : undefined;
    const lines = stats === undefined
      ? [
          { type: "log", entry: { ts: 1, event: "perception", detail: "2 objets vus", tokens: 120 } },
          { type: "result", ok: true, question: null, verification: "ok", steps: [], log: [] },
        ]
      : [{ type: "result", ok: true, question: null, verification: "ok", steps: [], log: [], ui: { stats } }];
    await r.fulfill({ contentType: "application/x-ndjson", body: lines.map((l) => JSON.stringify(l)).join("\n") + "\n" });
  });
  await page.goto(URL);
  await page.waitForSelector(".composer textarea");
  return { context, page, state };
}

/** What is on screen, read in the page. */
const read = (page) =>
  page.evaluate(() => {
    const box = (el) => {
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { x: b.x, y: b.y, w: b.width, h: b.height, right: b.right, bottom: b.bottom };
    };
    const main = document.querySelector(".layout");
    const toggle = document.querySelector(".drawer-toggle");
    return {
      layout: ["cameras", "statistics", "chat"].find((l) => main.classList.contains(`layout--${l}`)) ?? null,
      side: box(document.querySelector(".side")),
      chat: box(document.querySelector(".chatcol")),
      composer: box(document.querySelector(".composer__box")),
      stats: box(document.querySelector(".side__stats")),
      camsArea: !!document.querySelector(".side__cams"),
      cams: document.querySelectorAll(".cams .cam").length,
      camImgs: [...document.querySelectorAll(".cams .cam img")].filter((i) => i.complete && i.naturalWidth > 0).length,
      placeholders: document.querySelectorAll(".cam__empty, .cam--offline, .cams__empty").length,
      toggle: toggle ? toggle.getAttribute("aria-expanded") : null,
      vw: innerWidth,
      vh: innerHeight,
      overflowX: document.documentElement.scrollWidth > innerWidth + 1,
      overflowY: document.documentElement.scrollHeight > innerHeight + 2,
      textareaId: document.querySelector(".composer textarea")?.dataset.qaId ?? null,
      messages: document.querySelectorAll(".msg").length,
    };
  });

/** Waits until the layout class shows, returns the screen state (null layout on timeout). */
async function waitLayout(page, layout, timeout = 15000) {
  try {
    await page.waitForSelector(`.layout--${layout}`, { timeout });
  } catch {
    /* reported by the caller's check */
  }
  await page.waitForTimeout(350);
  return read(page);
}

const inView = (st, b) => !!b && b.x >= -1 && b.y >= -1 && b.right <= st.vw + 1 && b.bottom <= st.vh + 1;
const noOverlap = (st) => !st.side || !st.chat || st.chat.right <= st.side.x + 1 || st.chat.bottom <= st.side.y + 1;
const common = (tag, st) => {
  check(`${tag}: no page overflow`, !st.overflowX && !st.overflowY);
  check(`${tag}: chat and side area do not overlap`, noOverlap(st));
  check(`${tag}: composer on screen`, inView(st, st.composer), JSON.stringify(st.composer));
  check(`${tag}: no camera placeholder or empty container`, st.placeholders === 0, String(st.placeholders));
};

async function send(page, text) {
  await page.fill(".composer textarea", text);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);
}

const browser = await chromium.launch();

for (const vp of VIEWPORTS) {
  const wide = vp.width > 1040;
  const size = { width: vp.width, height: vp.height };

  // 1. cameras + statistics: cameras, tab open by default
  {
    const { context, page, state } = await setup(browser, size);
    const tag = `${vp.name} cameras+stats`;
    const st = await waitLayout(page, "cameras");
    check(`${tag}: cameras layout`, st.layout === "cameras", String(st.layout));
    check(`${tag}: camera shown with a decoded frame`, st.cams >= 1 && st.camImgs === st.cams, `${st.camImgs}/${st.cams}`);
    check(`${tag}: statistics tab present, open by default`, st.toggle === "true");
    check(`${tag}: statistics panel shown`, inView(st, st.stats));
    common(tag, st);

    // UI button
    await page.click(".drawer-toggle");
    await page.waitForTimeout(400);
    const closed = await read(page);
    check(`${tag}: tab closes the panel`, closed.toggle === "false" && !closed.stats && closed.cams >= 1);
    common(`${tag} closed`, closed);
    await page.click(".drawer-toggle");
    await page.waitForTimeout(400);
    const reopened = await read(page);
    check(`${tag}: tab reopens the panel`, reopened.toggle === "true" && !!reopened.stats);

    // agent commands
    await send(page, "Masque les statistiques");
    const hidden = await read(page);
    check(`${tag}: agent "Masque les statistiques" closes the panel`, hidden.toggle === "false" && !hidden.stats);
    await send(page, "Show the stats panel");
    const shown = await read(page);
    check(`${tag}: agent "Show the stats panel" opens the panel`, shown.toggle === "true" && !!shown.stats);
    check(`${tag}: instructions carry the layout`, state.runs.every((r) => r.display?.cameras === true && r.display?.stats === true), JSON.stringify(state.runs.map((r) => r.display)));
    await context.close();
  }

  // 2. cameras, no statistics: cameras only, no tab, no empty panel
  {
    const { context, page } = await setup(browser, size, { robot: false });
    const tag = `${vp.name} cameras only`;
    const st = await waitLayout(page, "cameras");
    check(`${tag}: cameras layout`, st.layout === "cameras" && st.cams >= 1 && st.camImgs === st.cams);
    check(`${tag}: no statistics tab, no statistics panel`, st.toggle === null && !st.stats);
    common(tag, st);
    await context.close();
  }

  // 3. no camera, statistics: shown directly in the camera area, no tab
  {
    const { context, page, state } = await setup(browser, size, { cameras: false });
    const tag = `${vp.name} statistics only`;
    const st = await waitLayout(page, "statistics");
    check(`${tag}: statistics layout`, st.layout === "statistics", String(st.layout));
    check(`${tag}: no camera section`, !st.camsArea && st.cams === 0);
    check(`${tag}: no statistics tab`, st.toggle === null);
    check(`${tag}: statistics shown directly`, inView(st, st.stats));
    if (wide) check(`${tag}: statistics take the camera column (right)`, !!st.side && Math.abs(st.side.right - st.vw) <= 1);
    else check(`${tag}: statistics take the camera area (bottom)`, !!st.side && Math.abs(st.side.bottom - st.vh) <= 1);
    common(tag, st);

    await send(page, "Masque les statistiques");
    const afterHide = await read(page);
    check(`${tag}: "Masque les statistiques" keeps them shown (no empty area)`, afterHide.layout === "statistics" && !!afterHide.stats);
    await send(page, "Affiche les statistiques");
    check(`${tag}: instructions carry the layout (no camera, statistics)`, state.runs.every((r) => r.display?.cameras === false && r.display?.stats === true), JSON.stringify(state.runs.map((r) => r.display)));
    await context.close();
  }

  // 4. no camera, no statistics: the chat takes the whole dashboard
  {
    // sandbox state unreadable and every camera hidden: the agent stays reachable, there is nothing to show
    const { context, page, state } = await setup(browser, size, { robot: false, visible: [] });
    const tag = `${vp.name} chat only`;
    const st = await waitLayout(page, "chat");
    check(`${tag}: chat layout`, st.layout === "chat", String(st.layout));
    check(`${tag}: no side area, no tab, no statistics`, !st.side && st.toggle === null && !st.stats && st.cams === 0);
    check(`${tag}: chat takes the full width`, !!st.chat && Math.abs(st.chat.w - st.vw) <= 1, `${st.chat?.w} / ${st.vw}`);
    check(`${tag}: chat takes the full height below the header`, !!st.chat && Math.abs(st.chat.bottom - st.vh) <= 1);
    if (wide) check(`${tag}: composer widened`, st.composer.w > 720, String(st.composer.w));
    common(tag, st);
    await page.waitForFunction(() => !document.querySelector(".composer textarea")?.disabled, null, { timeout: 15000 }).catch(() => undefined);
    await send(page, "Display the stats");
    check(`${tag}: "Display the stats" sent with no camera and no statistics`, state.runs.at(-1)?.display?.cameras === false && state.runs.at(-1)?.display?.stats === false, JSON.stringify(state.runs.at(-1)?.display));
    await context.close();
  }
}

// dynamic transitions, without reload, at desktop and mobile sizes
for (const vp of [VIEWPORTS[0], VIEWPORTS[3]]) {
  const tag = `${vp.name} dynamic`;
  const { context, page, state } = await setup(browser, { width: vp.width, height: vp.height }, { cameras: false });
  await waitLayout(page, "statistics");
  await page.evaluate(() => { document.querySelector(".composer textarea").dataset.qaId = "kept"; });
  await send(page, "Range les cubes"); // a mission: a message in the conversation that must survive the transitions
  const before = await read(page);

  state.cameras = true;
  const withCams = await waitLayout(page, "cameras");
  check(`${tag}: camera coming back switches to the cameras layout`, withCams.layout === "cameras" && withCams.camImgs >= 1);
  check(`${tag}: panel open by default when cameras appear`, withCams.toggle === "true" && !!withCams.stats);
  await page.click(".drawer-toggle");
  await page.waitForTimeout(300);

  state.cameras = false;
  const lostCams = await waitLayout(page, "statistics");
  check(`${tag}: camera lost switches back to statistics shown directly`, lostCams.layout === "statistics" && lostCams.cams === 0 && !!lostCams.stats);
  check(`${tag}: no placeholder while the camera is gone`, lostCams.placeholders === 0);

  state.cameras = true;
  const back = await waitLayout(page, "cameras");
  check(`${tag}: closed panel preference kept across transitions`, back.layout === "cameras" && back.toggle === "false" && !back.stats);
  check(`${tag}: chat never remounted (same composer, messages kept)`, back.textareaId === "kept" && back.messages === before.messages && before.messages > 0, `${back.textareaId} ${before.messages}->${back.messages}`);
  common(tag, back);
  await context.close();
}

// statistics appearing: chat only, then the sandbox state becomes readable
{
  const tag = "desktop 1440 statistics appear";
  const { context, page, state } = await setup(browser, { width: 1440, height: 900 }, { robot: false, visible: [] });
  const chat = await waitLayout(page, "chat");
  check(`${tag}: starts chat only`, chat.layout === "chat");
  state.robot = true;
  const st = await waitLayout(page, "statistics");
  check(`${tag}: statistics appear in the camera area without reload`, st.layout === "statistics" && !!st.stats);
  state.robot = false;
  await context.close();
}

await browser.close();
const failedCount = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failedCount}/${results.length} checks passed`);
process.exit(failedCount ? 1 : 0);
