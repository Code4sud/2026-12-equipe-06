/**
 * ClawBot settings window: validation of the sandbox address typed by the operator.
 *
 * Each setting keeps a single source of truth:
 * - sandbox address: the UI (remembered by the browser, sent with every request as robot_url);
 * - object selection mode: the UI, for the whole conversation (sent with every instruction, see selection.ts);
 * - layout preset: the UI, remembered by the browser (see layout.ts);
 * - AI provider, agent and keys: the agent server only (.env). None of them is sent to the browser.
 */

export type Checked = { ok: true; value: string } | { ok: false; error: string };

/**
 * An absolute http(s) address, without query or fragment, trailing slash removed.
 * The agent server also refuses any other scheme (clawbot/server.py: sandbox()).
 */
export function checkHttpUrl(raw: string, what: string, example: string): Checked {
  const value = raw.trim().replace(/\/+$/, "");
  if (!value) return { ok: false, error: `${what} est obligatoire.` };
  if (/\s/.test(value)) return { ok: false, error: `${what} ne doit pas contenir d'espace.` };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, error: `${what} doit être une adresse complète, par exemple ${example}.` };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, error: `${what} doit commencer par http:// ou https://.` };
  }
  if (!url.hostname) return { ok: false, error: `${what} doit contenir un nom de machine.` };
  if (url.search || url.hash) {
    return { ok: false, error: `${what} ne doit contenir ni paramètre (?…) ni ancre (#…).` };
  }
  return { ok: true, value };
}

export const SANDBOX_EXAMPLE = "http://paiper-sandox.tail21cccc.ts.net:3013";

export function checkSandboxUrl(raw: string): Checked {
  return checkHttpUrl(raw, "L'adresse de la sandbox", SANDBOX_EXAMPLE);
}

/**
 * The agent server's verdict on a sandbox address (POST /sandbox/check): the same security policy as for every
 * request it makes to the sandbox (https on 443, or a host allowed by the server; never an internal address).
 */
export async function checkSandboxOnServer(url: string): Promise<Checked> {
  try {
    const res = await fetch("/sandbox/check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
    const data = await res.json();
    if (res.ok && data?.ok === true && typeof data.url === "string") return { ok: true, value: data.url };
    return { ok: false, error: typeof data?.error === "string" ? data.error : "Adresse refusée par le serveur." };
  } catch {
    return { ok: false, error: "Le serveur de l'agent n'a pas pu vérifier cette adresse : réessayez." };
  }
}
