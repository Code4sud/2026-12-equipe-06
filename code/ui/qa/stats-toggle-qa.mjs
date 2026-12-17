#!/usr/bin/env node
/**
 * Browser checks for the statistics panel toggle (the tab on the divider),
 * fully offline.
 *
 * Every server route the UI calls (/health, /robot-state, /camera, /run) is
 * answered by a mock inside the browser: no request reaches the agent server,
 * the sandbox or the robot.
 *
 * Checks, at desktop, laptop, tablet and mobile sizes and in both themes:
 * open/closed states that do not look like hover, the same hover / press /
 * focus / disabled feedback in both states, no chevron path swap (no flicker),
 * the tab stays centred on the divider and fully clickable, no overflow.
 *
 * Usage: npm run build && npx vite preview --port 4173 &
 *        node qa/stats-toggle-qa.mjs [--url http://localhost:4173/]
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

const VIEWPORTS = [
  { width: 1440, height: 900, name: "desktop 1440" },
  { width: 1280, height: 800, name: "desktop 1280" },
  { width: 1024, height: 768, name: "laptop 1024" },
  { width: 768, height: 1024, name: "tablet 768" },
  { width: 390, height: 844, name: "mobile 390" },
];

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

async function setup(browser, viewport, theme) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  await page.addInitScript((t) => localStorage.setItem("clawbot:theme", t), theme);
  await page.route("**/health", (r) => r.fulfill({
    json: { status: "ok", robot_url: "http://sandbox.invalid", busy: false, transcription: false, scenarios: [] },
  }));
  await page.route("**/robot-state**", (r) => r.fulfill({
    json: { so101f: { status: { connected: true, mode: "sim" }, position: { x: 0.2, y: 0, z: 0.1 } } },
  }));
  // a real (tiny) frame: the statistics tab only exists next to an available camera
  await page.route(/\/(camera|depth-preview)/, (r) => r.fulfill({ contentType: "image/png", body: PNG }));
  await page.route("**/run", (r) => r.fulfill({
    contentType: "application/x-ndjson",
    body: [
      { type: "log", entry: { event: "perception", detail: "2 objets vus" } },
      { type: "log", entry: { event: "plan", detail: "saisir puis déposer" } },
      { type: "result", ok: true, question: null, verification: "ok", steps: [], log: [] },
    ].map((l) => JSON.stringify(l)).join("\n") + "\n",
  }));
  await page.goto(URL);
  await page.waitForSelector(".drawer-toggle", { timeout: 10000 });
  // the panel is open by default next to the cameras: these checks start from the closed state
  await page.click(".drawer-toggle");
  await page.waitForSelector('.drawer-toggle[aria-expanded="false"]');
  return { context, page };
}

/** Computed state of the toggle and its surroundings, read in the page. */
const readState = (page) =>
  page.evaluate(() => {
    const t = document.querySelector(".drawer-toggle");
    const s = getComputedStyle(t);
    const svg = getComputedStyle(t.querySelector("svg"));
    const m = svg.transform === "none" ? [1, 0] : svg.transform.match(/matrix\(([^)]+)\)/)[1].split(",").map(Number);
    const angle = Math.round((Math.atan2(m[1], m[0]) * 180) / Math.PI + 360) % 360;
    const b = t.getBoundingClientRect();
    const side = document.querySelector(".side").getBoundingClientRect();
    const chat = document.querySelector(".chatcol")?.getBoundingClientRect();
    const stats = document.querySelector(".side__stats")?.getBoundingClientRect() ?? null;
    const hits = [[b.x + 2, b.y + b.height / 2], [b.right - 2, b.y + b.height / 2], [b.x + b.width / 2, b.y + 2], [b.x + b.width / 2, b.bottom - 2]]
      .map(([x, y]) => !!document.elementFromPoint(x, y)?.closest(".drawer-toggle"));
    const v = (n) => { const d = document.createElement("i"); d.style.color = `var(${n})`; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; };
    return {
      expanded: t.getAttribute("aria-expanded"),
      bg: s.backgroundColor, color: s.color, border: s.borderTopColor,
      borders: [s.borderTopColor, s.borderRightColor, s.borderBottomColor, s.borderLeftColor],
      shadow: s.boxShadow, radius: s.borderTopLeftRadius, cursor: s.cursor,
      outline: `${s.outlineStyle} ${s.outlineWidth}`,
      transition: s.transitionDuration, svgTransition: svg.transitionDuration,
      angle, path: t.querySelector("path").getAttribute("d"),
      w: Math.round(b.width), h: Math.round(b.height), cx: b.x + b.width / 2, cy: b.y + b.height / 2,
      inViewport: b.x >= 0 && b.y >= 0 && b.right <= innerWidth && b.bottom <= innerHeight,
      side: { x: side.x, y: side.y, w: side.width, h: side.height },
      chat: chat ? { right: chat.right, bottom: chat.bottom } : null,
      stats: stats ? { x: stats.x, y: stats.y, right: stats.right, bottom: stats.bottom } : null,
      vw: innerWidth, vh: innerHeight,
      overflowX: document.documentElement.scrollWidth > innerWidth + 1,
      overflowY: document.documentElement.scrollHeight > innerHeight + 2,
      hits,
      tokens: { surface: v("--surface"), surface2: v("--surface-2"), surface3: v("--surface-3"), muted: v("--muted"), text: v("--text"), accent: v("--accent"), faint: v("--faint") },
    };
  });

const settle = (page, ms = 450) => page.waitForTimeout(ms);
const away = async (page) => { await page.mouse.move(1, 1); await settle(page); };

const browser = await chromium.launch();

for (const theme of ["light", "dark"]) {
  for (const vp of VIEWPORTS) {
    const tag = `${vp.name} ${theme}`;
    const { context, page } = await setup(browser, { width: vp.width, height: vp.height }, theme);
    const toggle = page.locator(".drawer-toggle");
    const wide = vp.width > 1040;

    await away(page);
    const closed = await readState(page);
    await toggle.hover(); await settle(page);
    const closedHover = await readState(page);
    await page.mouse.down(); await settle(page, 250);
    const closedActive = await readState(page);
    await page.mouse.up(); await away(page);
    const open = await readState(page);
    await toggle.hover(); await settle(page);
    const openHover = await readState(page);
    await page.mouse.down(); await settle(page, 250);
    const openActive = await readState(page);
    await page.mouse.up(); await away(page);
    const closedAgain = await readState(page);
    const T = closed.tokens;

    // states
    check(`${tag}: closed is aria-expanded=false, open is true`, closed.expanded === "false" && open.expanded === "true" && closedAgain.expanded === "false");
    check(`${tag}: closed look (surface, muted icon)`, closed.bg === T.surface && closed.color === T.muted, `${closed.bg} ${closed.color}`);
    check(`${tag}: open look (same surface, accent icon)`, open.bg === T.surface && open.color === T.accent, `${open.bg} ${open.color}`);
    check(`${tag}: same shape, size, border and shadow in both states`,
      open.w === closed.w && open.h === closed.h && open.radius === closed.radius && open.shadow === closed.shadow,
      `${closed.w}x${closed.h} / ${open.w}x${open.h}`);
    check(`${tag}: uniform border on all four edges in both states`, new Set(closed.borders).size === 1 && new Set(open.borders).size === 1);
    check(`${tag}: open state does not look like hover`, open.color !== closedHover.color || open.bg !== closedHover.bg, `open ${open.bg}/${open.color} vs hover ${closedHover.bg}/${closedHover.color}`);
    check(`${tag}: hover feedback when closed`, closedHover.bg === T.surface2 && closedHover.color === T.text, `${closedHover.bg} ${closedHover.color}`);
    check(`${tag}: same hover feedback when open (accent kept)`, openHover.bg === T.surface2 && openHover.color === T.accent && openHover.border === closedHover.border, `${openHover.bg} ${openHover.color}`);
    check(`${tag}: pressed state in both states`, closedActive.bg === T.surface3 && openActive.bg === T.surface3, `${closedActive.bg} / ${openActive.bg}`);
    check(`${tag}: closing restores the closed look`, closedAgain.bg === closed.bg && closedAgain.color === closed.color && closedAgain.angle === closed.angle);

    // chevron: one path, turned by a transition (no swap, no flicker)
    check(`${tag}: chevron path never swapped`, open.path === closed.path, `${closed.path} | ${open.path}`);
    check(`${tag}: chevron and colours are transitioned`, parseFloat(closed.svgTransition) > 0 && closed.transition.split(",").every((d) => parseFloat(d) > 0), `${closed.svgTransition} / ${closed.transition}`);
    const expected = wide ? [0, 180] : [90, 270];
    check(`${tag}: chevron points ${wide ? "left/right" : "up/down"} (closed/open)`, closed.angle === expected[0] && open.angle === expected[1], `${closed.angle} / ${open.angle}`);

    // layout
    for (const [name, st] of [["closed", closed], ["open", open]]) {
      const centred = wide ? Math.abs(st.cx - st.side.x) <= 1 : Math.abs(st.cy - st.side.y) <= 1;
      check(`${tag}: ${name} tab centred on the divider`, centred, wide ? `cx=${st.cx} side.x=${st.side.x}` : `cy=${st.cy} side.y=${st.side.y}`);
      check(`${tag}: ${name} tab inside the viewport and clickable on all edges`, st.inViewport && st.hits.every(Boolean), JSON.stringify(st.hits));
      check(`${tag}: ${name} no page overflow`, !st.overflowX && !st.overflowY);
    }
    check(`${tag}: stats panel shown when open, inside the viewport`, !!open.stats && open.stats.x >= 0 && open.stats.right <= open.vw + 1 && open.stats.bottom <= open.vh + 1 && !closed.stats);
    check(`${tag}: chat and panel do not overlap when open`, !open.chat || (wide ? open.chat.right <= open.side.x + 1 : open.chat.bottom <= open.side.y + 1));

    // keyboard and focus
    // a key press first: programmatic focus is only :focus-visible after keyboard use
    await page.keyboard.press("Shift");
    await toggle.focus();
    const focused = await readState(page);
    check(`${tag}: keyboard focus ring`, focused.outline === "solid 2px" && (await toggle.evaluate((e) => e.matches(":focus-visible"))), focused.outline);
    await page.keyboard.press("Enter"); await settle(page);
    const byEnter = await readState(page);
    await page.keyboard.press("Space"); await settle(page);
    const bySpace = await readState(page);
    check(`${tag}: Enter opens, Space closes`, byEnter.expanded === "true" && bySpace.expanded === "false");

    // disabled (not used by the app today, but the state is defined)
    await toggle.evaluate((e) => { e.disabled = true; });
    await toggle.hover({ force: true }); await settle(page);
    const disabled = await readState(page);
    await toggle.click({ force: true }); await settle(page, 200);
    const afterDisabledClick = await readState(page);
    check(`${tag}: disabled look, no hover, not clickable`,
      disabled.color === T.faint && disabled.cursor === "default" && disabled.bg === T.surface && afterDisabledClick.expanded === "false",
      `${disabled.color} ${disabled.cursor} ${disabled.bg}`);

    await context.close();
  }
}

// shared pill controls: journal toggle has an expanded state that is not hover, the
// theme button has a pressed state
{
  const { context, page } = await setup(browser, { width: 1280, height: 800 }, "light");
  await page.fill(".composer textarea", "Prends le cube bleu");
  await page.keyboard.press("Enter");
  const journal = page.locator(".reasoning__toggle").first();
  await journal.waitFor({ timeout: 5000 });
  const read = () => journal.evaluate((e) => { const s = getComputedStyle(e); return { color: s.color, border: s.borderTopColor, expanded: e.getAttribute("aria-expanded"), transition: s.transitionDuration }; });
  await page.mouse.move(1, 1); await settle(page);
  const collapsed = await read();
  await journal.click(); await page.mouse.move(1, 1); await settle(page);
  const expanded = await read();
  const accent = await page.evaluate(() => { const d = document.createElement("i"); d.style.color = "var(--accent)"; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; });
  check("journal toggle: expanded state in accent, distinct from collapsed", expanded.expanded === "true" && expanded.color === accent && collapsed.color !== accent, `${collapsed.color} -> ${expanded.color}`);
  check("journal toggle: transitioned", collapsed.transition.split(",").every((d) => parseFloat(d) > 0), collapsed.transition);
  const surface2 = await page.evaluate(() => { const d = document.createElement("i"); d.style.color = "var(--surface-2)"; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; });
  const themeBtn = page.locator('button[aria-label^="Passer au thème"]');
  await themeBtn.hover(); await page.mouse.down(); await settle(page, 250);
  const pressed = await themeBtn.evaluate((e) => getComputedStyle(e).backgroundColor);
  await page.mouse.up();
  check("theme button: pressed state", pressed === surface2, pressed);
  await context.close();
}

await browser.close();
const failedCount = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failedCount}/${results.length} checks passed`);
process.exit(failedCount ? 1 : 0);
