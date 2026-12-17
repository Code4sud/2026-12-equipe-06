#!/usr/bin/env node
/**
 * ClawBot UI smoke tests, driven through Chrome DevTools Protocol.
 *
 * Usage: node qa/ui-qa.mjs [--url http://localhost:4173] [--robot http://...]
 * Needs a running preview server (npm run preview) and a robot endpoint
 * (sandbox or local simulator). No extra dependency: Node 22+ native WebSocket.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const argv = process.argv.slice(2);
const args = {};
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith("--")) args[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[++i] : "1";
}
const URL = args.url ?? "http://localhost:4173/";
const ROBOT = args.robot ?? "http://paiper-sandox.tail21cccc.ts.net:3013";
const CHROME =
  args.chrome ??
  process.env.CHROME_PATH ??
  (process.platform === "darwin"
    ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
    : process.platform === "win32"
      ? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
      : "google-chrome");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const VIEWPORTS = [
  { w: 1440, h: 900, name: "large desktop" },
  { w: 1280, h: 800, name: "standard desktop" },
  { w: 1024, h: 768, name: "laptop" },
  { w: 768, h: 1024, name: "tablet" },
  { w: 390, h: 844, name: "mobile" },
];

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};

async function connect(port) {
  let target;
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find((t) => t.type === "page");
      if (target) break;
    } catch {}
    await sleep(250);
  }
  if (!target) throw new Error("Chrome did not expose a page target");
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  const events = [];
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m.result ?? m.error);
      pending.delete(m.id);
    } else if (m.method) events.push(m);
  });
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  const send = (method, params = {}) =>
    new Promise((res) => {
      const i = ++id;
      pending.set(i, res);
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  const ev = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r?.exceptionDetails) throw new Error(r.exceptionDetails.text + " " + (r.exceptionDetails.exception?.description ?? ""));
    if (r?.code !== undefined || r?.message !== undefined) throw new Error(`CDP error: ${r.code} ${r.message}`);
    return r?.result?.value;
  };
  /** Wait until predicate (a JS expression returning a boolean) is true, or timeout. */
  const waitFor = async (predicate, timeoutMs = 12000) => {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (await ev(predicate)) return true;
      await sleep(250);
    }
    return false;
  };
  return { send, ev, waitFor, events, close: () => ws.close() };
}

const port = 9500 + Math.floor(Math.random() * 300);
const userDir = fs.mkdtempSync(path.join(os.tmpdir(), "clawbot-qa-"));
const chrome = spawn(CHROME, [
  "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
  "--window-size=1440,900", `--remote-debugging-port=${port}`, `--user-data-dir=${userDir}`, "about:blank",
], { stdio: "ignore" });

const cdp = await connect(port);
await cdp.send("Page.enable");
await cdp.send("Runtime.enable");
await cdp.send("Log.enable");
await cdp.send("Network.enable");

async function gotoViewport(v) {
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: v.w, height: v.h, deviceScaleFactor: 1, mobile: v.w < 700 });
  await cdp.send("Page.navigate", { url: URL });
  await sleep(900);
  await cdp.ev(`(() => { localStorage.setItem('clawbot:robot', ${JSON.stringify(ROBOT)}); localStorage.setItem('clawbot:theme','dark'); location.reload(); return 'reloading'; })()`);
  // wait for the app to mount and for the three feeds to decode their first frame.
  // The remote sandbox can take 6-9 s per image when loaded: allow 45 s.
  await cdp.waitFor(`document.querySelectorAll('.cams .cam img').length === 3 && [...document.querySelectorAll('.cams .cam img')].every(i => i.complete && i.naturalWidth > 0)`, 45000);
  // the statistics panel opens by default next to the cameras: start every viewport from the closed state
  await cdp.ev(`(() => { const t = document.querySelector('.drawer-toggle'); if (t?.getAttribute('aria-expanded') === 'true') t.click(); })()`);
  await sleep(600);
}

const snapshot = `JSON.stringify((() => {
  const box = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), right: Math.round(b.right), bottom: Math.round(b.bottom) }; };
  const toggle = document.querySelector('.drawer-toggle');
  const tb = toggle?.getBoundingClientRect();
  const hit = tb ? [[tb.x + 2, tb.y + tb.height / 2], [tb.x + tb.width - 2, tb.y + tb.height / 2], [tb.x + tb.width / 2, tb.y + 2], [tb.x + tb.width / 2, tb.y + tb.height - 2]].map(([x, y]) => { const e = document.elementFromPoint(x, y); return !!e && !!e.closest('.drawer-toggle'); }) : null;
  return {
    vw: innerWidth, vh: innerHeight,
    overflowX: document.documentElement.scrollWidth > innerWidth + 1,
    docH: document.documentElement.scrollHeight,
    chat: box(document.querySelector('.chatcol')),
    side: box(document.querySelector('.side')),
    toggle: box(toggle),
    toggleStyle: (() => { if (!toggle) return null; const s = getComputedStyle(toggle); return { bg: s.backgroundColor, borderLeft: s.borderLeftColor, borderRight: s.borderRightColor, borderTop: s.borderTopColor, borderBottom: s.borderBottomColor }; })(),
    sideBg: (() => { const s = document.querySelector('.side'); return s ? getComputedStyle(s).backgroundColor : null; })(),
    hit,
    cams: [...document.querySelectorAll('.cams .cam')].map((c) => ({ n: c.querySelector('.cam__label')?.textContent, ...box(c), img: (() => { const i = c.querySelector('img'); return i ? { nw: i.naturalWidth, fit: getComputedStyle(i).objectFit } : null; })() })),
    labelsTopLeft: [...document.querySelectorAll('.cam')].map((c) => { const cb = c.getBoundingClientRect(); const l = c.querySelector('.cam__label')?.getBoundingClientRect(); return l ? Math.round(l.x - cb.x) < 20 && Math.round(l.y - cb.y) < 20 : false; }),
    liveTopRight: [...document.querySelectorAll('.cam')].map((c) => { const cb = c.getBoundingClientRect(); const d = c.querySelector('.cam__live')?.getBoundingClientRect(); return d ? Math.round(cb.right - d.x) < 20 && Math.round(d.y - cb.y) < 20 : false; }),
    stats: box(document.querySelector('.side__stats')),
    statsText: document.querySelector('.side__stats')?.innerText ?? "",
    statsScroll: (() => { const s = document.querySelector('.side__stats'); return s ? s.scrollHeight > s.clientHeight : null; })(),
    camScroll: (() => { const s = document.querySelector('.side__cams'); return s ? s.scrollHeight > s.clientHeight : null; })(),
    modal: !!document.querySelector('.modal'),
    modalImg: (() => { const i = document.querySelector('.modal img'); return i ? { nw: i.naturalWidth, fit: getComputedStyle(i).objectFit } : null; })(),
  };
})())`;

async function pressEnter() {
  // `text` is what makes Chromium activate a focused button (synthetic keydown alone does not)
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, text: "\r" });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
}

// the sandbox answers in 1 to 12 s depending on load: probe with a generous timeout and one retry
const probeRobot = async () => {
  for (let i = 0; i < 2; i++) {
    const ok = await fetch(`${ROBOT}/image/top/rgb`, { signal: AbortSignal.timeout(20000) }).then((r) => r.ok).catch(() => false);
    if (ok) return true;
  }
  return false;
};
check("robot endpoint reachable", await probeRobot(), ROBOT);

for (const v of VIEWPORTS) {
  await gotoViewport(v);
  const tag = `${v.name} ${v.w}x${v.h}`;

  const closed = JSON.parse(await cdp.ev(snapshot));
  check(`${tag}: no horizontal overflow`, !closed.overflowX);
  check(`${tag}: no page-level vertical overflow`, closed.docH <= closed.vh + 2, `docH=${closed.docH} vh=${closed.vh}`);
  check(`${tag}: toggle fully clickable (4 edges)`, Array.isArray(closed.hit) && closed.hit.every(Boolean), JSON.stringify(closed.hit));
  check(`${tag}: chat and side do not overlap`, !closed.chat || !closed.side || closed.chat.bottom <= closed.side.y + 1 || closed.chat.right <= closed.side.x + 1);
  check(`${tag}: 3 cameras in order Dessus, Pince, Profondeur`, closed.cams.map((c) => c.n).join(",") === "Dessus,Pince,Profondeur", closed.cams.map((c) => c.n).join(","));
  check(`${tag}: camera labels top-left`, closed.labelsTopLeft.length === 3 && closed.labelsTopLeft.every(Boolean));
  check(`${tag}: live dots top-right`, closed.liveTopRight.length === 3 && closed.liveTopRight.every(Boolean));
  check(`${tag}: camera images decoded (naturalWidth > 0)`, closed.cams.every((c) => c.img && c.img.nw > 0), closed.cams.map((c) => c.img?.nw).join(","));
  check(`${tag}: camera images keep ratio (object-fit: contain)`, closed.cams.every((c) => c.img?.fit === "contain"));
  if (!closed.stats) {
    // same pill in both states: uniform border, panel surface background
    const t = closed.toggleStyle;
    check(`${tag}: toggle closed: uniform border, panel background`, !!t && new Set([t.borderLeft, t.borderRight, t.borderTop, t.borderBottom]).size === 1 && t.bg === closed.sideBg, JSON.stringify(t));
  }

  await cdp.ev(`document.querySelector('.drawer-toggle').click()`);
  await sleep(700);
  const open = JSON.parse(await cdp.ev(snapshot));
  check(`${tag}: stats panel opens`, !!open.stats);
  check(`${tag}: toggle still clickable when open`, open.hit.every(Boolean), JSON.stringify(open.hit));
  check(`${tag}: cameras still visible when open`, open.cams.every((c) => c.w > 40 && c.h > 30), open.cams.map((c) => `${c.w}x${c.h}`).join(" "));
  check(`${tag}: cameras never scroll`, open.camScroll === false, String(open.camScroll));
  check(`${tag}: stats show robot axes X/Y/Z with metres`, /X[\s\S]*Y[\s\S]*Z/.test(open.statsText) && open.statsText.includes("m"));
  check(`${tag}: stats do not overflow horizontally`, !open.overflowX);
  await cdp.ev(`document.querySelector('.drawer-toggle').click()`);
  await sleep(500);
  const closedAgain = JSON.parse(await cdp.ev(snapshot));
  check(`${tag}: stats panel closes`, !closedAgain.stats);
}

// camera hierarchy in expanded panel at 1440: Dessus taller, Pince == Profondeur
await gotoViewport(VIEWPORTS[0]);
await cdp.ev(`document.querySelector('.drawer-toggle').click()`);
await sleep(700);
const expanded = JSON.parse(await cdp.ev(snapshot));
const [dessus, pince, prof] = expanded.cams;
check("1440 expanded: Dessus is ~1.6x taller than the others", Math.abs(dessus.h / pince.h - 1.6) < 0.15, `${dessus.h}/${pince.h}=${(dessus.h / pince.h).toFixed(2)}`);
check("1440 expanded: Pince and Profondeur are equal size", Math.abs(pince.w - prof.w) <= 2 && Math.abs(pince.h - prof.h) <= 2, `${pince.w}x${pince.h} vs ${prof.w}x${prof.h}`);
check("1440 expanded: panel wider than chat", expanded.side.w > expanded.chat.w, `side=${expanded.side.w} chat=${expanded.chat.w}`);
check("1440 expanded: toggle keeps the same pill when open (panel background, uniform border)", expanded.toggleStyle?.bg === expanded.sideBg && expanded.toggleStyle?.borderLeft === expanded.toggleStyle?.borderRight, JSON.stringify(expanded.toggleStyle));

// modal
await cdp.ev(`document.querySelector('.cam__open').click()`);
check("modal opens on camera click", await cdp.waitFor(`!!document.querySelector('.modal')`, 3000));
check("modal shows camera title", (await cdp.ev(`document.querySelector('.modal__title')?.textContent`)) === "Dessus");
// the embedded feed fetches its own frame: wait for it to decode before reading naturalWidth
await cdp.waitFor(`(() => { const i = document.querySelector('.modal img'); return !!i && i.complete && i.naturalWidth > 0; })()`, 25000);
const modalState = JSON.parse(await cdp.ev(snapshot));
check("modal image decoded and contained", modalState.modalImg?.nw > 0 && modalState.modalImg?.fit === "contain", JSON.stringify(modalState.modalImg));
await cdp.ev(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`);
await sleep(300);
check("Escape closes modal", !(await cdp.ev(`!!document.querySelector('.modal')`)));
await cdp.ev(`document.querySelectorAll('.cam__open')[2].click()`);
await sleep(300);
check("modal opens from stats-open panel", (await cdp.ev(`document.querySelector('.modal__title')?.textContent`)) === "Profondeur");
await cdp.ev(`document.querySelector('.modal__close').click()`);
await sleep(250);
check("close button closes modal", !(await cdp.ev(`!!document.querySelector('.modal')`)));

// theme
const before = await cdp.ev(`document.documentElement.dataset.theme`);
await cdp.ev(`document.querySelector('.iconbtn').click()`);
await sleep(200);
const after = await cdp.ev(`document.documentElement.dataset.theme`);
check("theme toggle switches light/dark", before !== after, `${before} -> ${after}`);
check("light theme applies its background", (await cdp.ev(`getComputedStyle(document.body).backgroundColor`)) === "rgb(250, 249, 247)");

// keyboard access on the toggle
await cdp.ev(`document.querySelector('.drawer-toggle').click()`); // close first if open
await sleep(400);
await cdp.ev(`document.querySelector('.drawer-toggle').focus()`);
check("toggle is focusable", await cdp.ev(`document.activeElement?.classList.contains('drawer-toggle')`));
const expandedBefore = await cdp.ev(`document.querySelector('.drawer-toggle').getAttribute('aria-expanded')`);
await pressEnter();
await sleep(400);
const expandedAfter = await cdp.ev(`document.querySelector('.drawer-toggle').getAttribute('aria-expanded')`);
check("Enter activates the toggle", expandedBefore !== expandedAfter, `${expandedBefore} -> ${expandedAfter}`);

// composer works (typing enables send)
await cdp.ev(`document.querySelector('.drawer-toggle').click()`);
await sleep(200);
await cdp.ev(`(() => { const t = document.querySelector('.composer textarea'); const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; setter.call(t, 'test de saisie'); t.dispatchEvent(new Event('input', { bubbles: true })); })()`);
await sleep(200);
check("composer enables send when text is typed", (await cdp.ev(`document.querySelector('.send').disabled`)) === false);

// console / network health
const errs = cdp.events.filter((e) => e.method === "Runtime.exceptionThrown" || (e.method === "Runtime.consoleAPICalled" && e.params.type === "error") || (e.method === "Log.entryAdded" && e.params.entry.level === "error"));
check("no console errors", errs.length === 0, errs.slice(0, 3).map((e) => JSON.stringify(e.params).slice(0, 160)).join(" | "));
const failed = cdp.events.filter((e) => e.method === "Network.loadingFailed" && !String(e.params.errorText ?? "").includes("ERR_ABORTED"));
check("no failed network requests (excluding aborted image polls)", failed.length === 0, failed.slice(0, 3).map((e) => e.params.errorText).join(" | "));

cdp.close();
chrome.kill();
const failedCount = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failedCount}/${results.length} checks passed`);
process.exit(failedCount ? 1 : 0);
