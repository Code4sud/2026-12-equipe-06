#!/usr/bin/env node
/**
 * Browser checks for the interface actions asked from ClawBot, end to end against the agent server in SIMULATION:
 * `python -m clawbot serve --dry-run` never calls the sandbox nor moves the arm.
 *
 * For each theme, at desktop and mobile sizes: dark / light theme, Bypass All on / off (checked on the settings
 * selector), documentation, sandbox status, tutorial and story (reported as unavailable when this build has no
 * launcher), ambiguous request, refused address, and the sandbox address change with its confirmation card
 * (cancel changes nothing, apply updates the address remembered by the browser and the settings field).
 * Screenshots go to qa/out/.
 *
 * Usage (from code/): IQ_RUNS_DIR=/tmp/clawbot-qa IQ_SANDBOX_ALLOWED_HOSTS=sandbox-b.example \
 *                       python -m clawbot serve --dry-run --port 8100 &
 *                     node ui/qa/interface-actions-qa.mjs [--url http://127.0.0.1:8100/]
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
    const other = theme === "light" ? "dark" : "light";
    const page = await browser.newPage({ viewport, deviceScaleFactor: 2 });
    await page.addInitScript((t) => {
      if (!sessionStorage.getItem("qa")) {
        localStorage.setItem("clawbot:theme", t);
        localStorage.setItem("clawbot:layout", "chat");
        localStorage.setItem("clawbot:robot", "http://paiper-sandox.tail21cccc.ts.net:3013");
        sessionStorage.setItem("qa", "1");
      }
    }, theme);
    await page.goto(URL);
    const box = page.getByLabel("Consigne pour l'agent");
    await box.waitFor();
    await page.waitForFunction(() => !document.querySelector("textarea")?.disabled, null, { timeout: 15000 });

    const agentCount = () => page.locator(".msg--agent").count();
    /** sends a message and returns the final text of the new agent answer */
    async function ask(text) {
      const before = await agentCount();
      await box.fill(text);
      await box.press("Enter");
      await page.waitForFunction(
        (n) => {
          const msgs = document.querySelectorAll(".msg--agent");
          return msgs.length > n && msgs[msgs.length - 1].querySelector(".msg__text");
        },
        before,
        { timeout: 15000 },
      );
      return (await page.locator(".msg--agent .msg__text").last().innerText()).trim();
    }
    const htmlTheme = () => page.evaluate(() => document.documentElement.dataset.theme);

    let text = await ask(other === "dark" ? "Passe en mode sombre" : "Remets le thème clair");
    check((await htmlTheme()) === other, `${tag}: theme switched to ${other}`);
    check(text === (other === "dark" ? "Thème sombre activé." : "Thème clair activé."), `${tag}: theme confirmed after the fact (${text})`);
    check((await page.evaluate(() => localStorage.getItem("clawbot:theme"))) === other, `${tag}: theme remembered`);
    await page.screenshot({ path: `${OUT}actions-${theme}-${name}-theme.png` });
    text = await ask(theme === "dark" ? "Passe en mode sombre" : "Active le thème clair");
    check((await htmlTheme()) === theme, `${tag}: theme switched back to ${theme}`);

    text = await ask("Active le Bypass All");
    check(text.startsWith("Bypass All activé"), `${tag}: Bypass All confirmed (${text.slice(0, 40)}…)`);
    await page.getByLabel("Ouvrir les paramètres de ClawBot").click();
    const bypassOpt = page.locator(".segmented__opt", { hasText: "Bypass All" });
    await bypassOpt.waitFor();
    check((await bypassOpt.getAttribute("aria-checked")) === "true", `${tag}: settings selector shows Bypass All`);
    await page.keyboard.press("Escape");
    text = await ask("Désactive le Bypass All");
    check(text.startsWith("Sélection manuelle rétablie"), `${tag}: Manual Selection confirmed`);
    await page.getByLabel("Ouvrir les paramètres de ClawBot").click();
    const manualOpt = page.locator(".segmented__opt", { hasText: "Manual Selection" });
    check((await manualOpt.getAttribute("aria-checked")) === "true", `${tag}: settings selector back to Manual Selection`);
    await page.keyboard.press("Escape");

    text = await ask("Ouvre la documentation");
    check(await page.locator("dialog.doc:not(.settings)[open]").isVisible(), `${tag}: documentation dialog open`);
    check(text === "Documentation ouverte.", `${tag}: documentation confirmed`);
    await page.screenshot({ path: `${OUT}actions-${theme}-${name}-docs.png` });
    await page.keyboard.press("Escape");

    text = await ask("Quel est le statut de la sandbox ?");
    check(/Sandbox disponible/.test(text) && /simulation/.test(text), `${tag}: real status from the server (${text.slice(0, 60)}…)`);

    text = await ask("Relance le tutoriel");
    check(/pas disponible/.test(text) && !/relancé/.test(text), `${tag}: tutorial not claimed when unavailable`);
    text = await ask("Relance la présentation de ClawBot");
    check(/pas disponible/.test(text), `${tag}: story not claimed when unavailable`);

    text = await ask("Je veux revoir comment fonctionne ClawBot");
    const choices = await page.locator(".msg--agent").last().locator(".suggestions--choices .suggestion").allInnerTexts();
    check(choices.length === 2 && /tutoriel/.test(choices[0]) && /présentation/.test(choices[1]), `${tag}: ambiguous request asks (${choices.join(" / ")})`);

    text = await ask("Change l'adresse de la sandbox pour http://169.254.169.254/latest/meta-data");
    check(/Rien n'a été changé/.test(text) && (await page.locator(".msg--agent").last().locator(".confirm").count()) === 0,
      `${tag}: metadata address refused without a confirmation card`);

    const robot = () => page.evaluate(() => localStorage.getItem("clawbot:robot"));
    const before = await robot();
    text = await ask("Change l'adresse de la sandbox pour https://sandbox-b.example");
    const card = page.locator(".msg--agent .confirm").last();
    check(await card.isVisible(), `${tag}: confirmation card shown`);
    check((await card.locator(".confirm__url").innerText()) === "https://sandbox-b.example", `${tag}: card shows the validated address`);
    check((await robot()) === before, `${tag}: nothing applied before the confirmation`);
    await page.screenshot({ path: `${OUT}actions-${theme}-${name}-confirm.png` });
    await card.getByRole("button", { name: "Annuler" }).click();
    await card.locator(".confirm__state--cancelled").waitFor();
    check((await robot()) === before, `${tag}: cancel keeps the address`);

    await ask("Change l'adresse de la sandbox pour https://sandbox-b.example");
    const card2 = page.locator(".msg--agent .confirm").last();
    const n = await agentCount();
    await card2.getByRole("button", { name: "Appliquer cette adresse" }).click();
    await page.waitForFunction((k) => document.querySelectorAll(".msg--agent").length > k, n, { timeout: 10000 });
    text = (await page.locator(".msg--agent .msg__text").last().innerText()).trim();
    check((await robot()) === "https://sandbox-b.example", `${tag}: address applied and remembered`);
    check(/en cours de vérification/.test(text), `${tag}: no premature claim that the new sandbox answers`);
    await page.screenshot({ path: `${OUT}actions-${theme}-${name}-applied.png` });
    await page.getByLabel("Ouvrir les paramètres de ClawBot").click();
    check((await page.locator("#settings-sandbox-url").inputValue()) === "https://sandbox-b.example", `${tag}: settings field shows the applied address`);
    await page.keyboard.press("Escape");
    await page.close();
  }
}
await browser.close();
console.log(failures.length ? `\n${failures.length} check(s) failed` : "\nall checks passed");
process.exit(failures.length ? 1 : 0);
