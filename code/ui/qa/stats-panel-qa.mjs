#!/usr/bin/env node
/**
 * Browser checks for the statistics panel redesign, fully offline: the QA page qa/stats-panel/ renders
 * StatsPanel with simulated scenes (qa/stats-panel/fixtures.ts). No request reaches the agent server,
 * the sandbox or the robot.
 *
 * Checks, for every scene, at the panel widths the app uses (column beside the cameras, statistics
 * column, phone sheet, tablet sheet) and in both themes:
 * - no horizontal overflow and no clipped value;
 * - marker, label and value of every line on one row, the value never wrapped;
 * - the sorting progress bar announces the real percentage, its segments add up to the eligible objects;
 * - one donut arc per colour, legend counts equal to the source figures;
 * - empty scene and missing data show a message, never a made-up figure;
 * - a new snapshot updates the figures in place (0 → 57 → 100 %).
 *
 * Usage: npx vite --port 5179 &
 *        node qa/stats-panel-qa.mjs [--url http://localhost:5179/qa/stats-panel/] [--shots dir]
 * Needs Playwright with its Chromium (not a project dependency: dev tool only).
 */
import { createRequire } from "node:module";

const argv = process.argv.slice(2);
const URL = argv.includes("--url") ? argv[argv.indexOf("--url") + 1] : "http://localhost:5179/qa/stats-panel/";
const SHOTS = argv.includes("--shots") ? argv[argv.indexOf("--shots") + 1] : null;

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

/** Same figures as fixtures.ts, to compare what is drawn with the source. */
const EXPECT = {
  start: { percent: 0, segments: { pending: 6 }, colors: 3, total: "6" },
  mixed: { percent: 57, segments: { sorted: 4, misplaced: 1, pending: 2 }, colors: 3, total: "9" },
  done: { percent: 100, segments: { sorted: 4 }, colors: 2, total: "4" },
  crowded: { percent: null, colors: 4, total: "48" },
};
const WIDTHS = [256, 352, 358, 960];
const THEMES = ["light", "dark"];

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1000, height: 2200 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("request", (r) => {
  const u = new globalThis.URL(r.url());
  if (!["localhost", "127.0.0.1"].includes(u.hostname)) errors.push(`external request: ${r.url()}`);
});

for (const theme of THEMES) {
  for (const width of WIDTHS) {
    for (const scene of ["none", "empty", "start", "mixed", "done", "crowded"]) {
      const tag = `${scene} · ${theme} · ${width}px`;
      await page.goto(`${URL}?scene=${scene}&theme=${theme}&width=${width}`);
      await page.waitForSelector(".stats");
      const r = await page.evaluate(() => {
        const panel = document.querySelector("#stats-panel");
        const overflow = [...panel.querySelectorAll("*")].filter(
          (e) => e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === "visible",
        ).map((e) => e.className);
        const outside = panel.getBoundingClientRect().right < [...panel.querySelectorAll("*")].reduce((m, e) => Math.max(m, e.getBoundingClientRect().right), 0) - 1;
        // one row per line: marker, label and value share a vertical centre, the value is on one line
        const misaligned = [...panel.querySelectorAll(".stat-line, .stat-tile")].filter((line) => {
          const parts = [...line.children].filter((c) => c.getBoundingClientRect().height > 0);
          const v = line.querySelector(".stat-line__value, .stat-tile__value");
          const lh = parseFloat(getComputedStyle(v).lineHeight) || 16;
          const wrapped = v.getBoundingClientRect().height > lh * 1.6;
          if (getComputedStyle(line).gridTemplateAreas.includes("label label")) return wrapped; // stacked tile
          const mids = parts.map((c) => { const b = c.getBoundingClientRect(); return b.top + b.height / 2; });
          return wrapped || Math.max(...mids) - Math.min(...mids) > 3;
        }).map((l) => l.textContent);
        const bar = panel.querySelector('[aria-labelledby="stats-sorting-title"] [role="progressbar"]');
        const segs = bar ? [...bar.children].map((s) => [s.getAttribute("title"), s.getBoundingClientRect().width]) : [];
        const donuts = [...panel.querySelectorAll(".stat-donut")].map((d) => ({
          arcs: d.querySelectorAll(".stat-donut__arc").length,
          total: d.querySelector(".stat-donut__total").textContent,
          legendSum: [...d.querySelectorAll(".stat-line__value")].reduce((n, v) => n + parseInt(v.firstChild.textContent.replace(/\s/g, ""), 10), 0),
        }));
        const big = panel.querySelector(".stat-progress__value");
        return {
          overflow, outside, misaligned,
          progress: bar ? Number(bar.getAttribute("aria-valuenow")) : null,
          bigText: big ? big.textContent : null,
          segs, donuts,
          cards: [...panel.querySelectorAll(".stat-card__title")].map((t) => t.textContent),
          empty: [...panel.querySelectorAll(".stat-empty")].map((e) => e.textContent),
          bg: getComputedStyle(panel.querySelector(".stat-card")).backgroundColor,
        };
      });
      check(`${tag}: no overflow`, r.overflow.length === 0 && !r.outside, r.overflow.join(", "));
      check(`${tag}: icons, labels and values aligned on one row`, r.misaligned.length === 0, r.misaligned.slice(0, 3).join(" | "));
      check(`${tag}: robot and agent cards kept`, r.cards.includes("Robot") && r.cards.includes("Agent"));
      if (scene === "none") check(`${tag}: no scene card before the first perception`, !r.cards.includes("Contenu de la scène") && !r.cards.includes("État du rangement"));
      if (scene === "empty") check(`${tag}: empty scene says so`, r.empty.some((t) => t.includes("Aucun objet")) && r.progress === null && r.donuts.length === 0);
      const exp = EXPECT[scene];
      if (exp) {
        if (exp.percent === null) {
          check(`${tag}: no rule applies, no made-up progress`, r.progress === null && r.empty.some((t) => t.includes("règle")));
        } else {
          check(`${tag}: progress ${exp.percent} %`, r.progress === exp.percent && r.bigText === `${exp.percent}%`, `${r.progress} / ${r.bigText}`);
          const eligible = Object.values(exp.segments).reduce((a, b) => a + b, 0);
          const total = r.segs.reduce((n, [, w]) => n + w, 0);
          const ratios = r.segs.map(([t, w]) => [t.split(" : ")[0], Math.round((w / total) * eligible)]);
          const want = Object.entries(exp.segments).map(([, v]) => v);
          check(`${tag}: bar segments match the source`, JSON.stringify(ratios.map(([, v]) => v)) === JSON.stringify(want), JSON.stringify(ratios));
        }
        const first = r.donuts[0];
        check(`${tag}: donut arcs and legend match the source`, first && first.arcs === exp.colors && first.total === exp.total && String(first.legendSum) === exp.total, JSON.stringify(first));
      }
      if (SHOTS && (scene === "mixed" || scene === "start")) {
        await page.locator("#root > div").screenshot({ path: `${SHOTS}/${scene}-${theme}-${width}.png` });
      }
    }
  }
}

// a new snapshot (an object moved onto its tray) updates the panel in place, without a reload
await page.goto(`${URL}?scene=start&theme=light&width=352`);
await page.waitForSelector(".stats");
const progressNow = () => page.evaluate(() => Number(document.querySelector('[aria-labelledby="stats-sorting-title"] [role="progressbar"]')?.getAttribute("aria-valuenow")));
const before = await progressNow();
await page.evaluate(() => window.__setScene("mixed"));
await page.waitForFunction(() => document.querySelector(".stat-progress__value")?.textContent === "57%");
const after = await progressNow();
await page.evaluate(() => window.__setScene("done"));
await page.waitForFunction(() => document.querySelector(".stat-progress__value")?.textContent === "100%");
const done = await progressNow();
check("progress follows a new Vision snapshot: 0 → 57 → 100 %", before === 0 && after === 57 && done === 100, `${before} → ${after} → ${done}`);

// themes really differ
await page.goto(`${URL}?scene=mixed&theme=light`);
const light = await page.evaluate(() => getComputedStyle(document.querySelector(".stat-card")).backgroundColor);
await page.goto(`${URL}?scene=mixed&theme=dark`);
const dark = await page.evaluate(() => getComputedStyle(document.querySelector(".stat-card")).backgroundColor);
check("light and dark cards use their own surface", light !== dark, `${light} / ${dark}`);
check("no page error and no request outside the page", errors.length === 0, errors.slice(0, 3).join(" | "));

await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
