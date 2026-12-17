/**
 * AI agent settings window: validation of the values typed by the operator and the agent server contract.
 *
 * Each setting keeps the single source of truth it already had:
 * - sandbox address: the UI (remembered by the browser, sent with every request as robot_url);
 * - object selection mode: the UI, for the whole conversation (sent with every instruction, see selection.ts);
 * - Oreus endpoint and agent: the agent server configuration (GET/PUT /settings, written to its config file).
 */

/** Agent server settings as returned by GET /settings (the API key itself is never sent, only whether it is set). */
export interface AgentSettings {
  /** Oreus inference API base URL (OpenAI compatible): instruction understanding and dictation */
  oreus_url: string;
  /** Oreus agent identifier, the `model` of /chat/completions */
  oreus_agent: string;
  /** sandbox address configured on the server (default for the UI) */
  robot_url: string;
  /** an Oreus agent key is configured: without it the agent reads instructions by keywords */
  oreus_key: boolean;
  /** an Oreus ASR key is configured: dictation is available */
  transcription: boolean;
  /** the server plays missions on a simulated scene: the sandbox is never called */
  dry_run: boolean;
}

export interface SaveResult extends AgentSettings {
  /** written to the server config file; false: applied until the server restarts */
  persisted: boolean;
  warning: string | null;
}

export type Checked = { ok: true; value: string } | { ok: false; error: string };

/**
 * An absolute http(s) address, without query or fragment, trailing slash removed.
 * Same rules as the agent server (clawbot/server.py: sandbox() and check_settings()).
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
export const ENDPOINT_EXAMPLE = "https://app.oreus.ai/api/v1/external/inference";

export function checkSandboxUrl(raw: string): Checked {
  return checkHttpUrl(raw, "L'adresse de la sandbox", SANDBOX_EXAMPLE);
}

export function checkEndpoint(raw: string): Checked {
  return checkHttpUrl(raw, "L'endpoint de l'agent", ENDPOINT_EXAMPLE);
}

/** Oreus agent identifier: letters, digits and . _ - : /, no space (same rule as the server). */
export function checkAgentId(raw: string): Checked {
  const value = raw.trim();
  if (!value) return { ok: false, error: "L'identifiant de l'agent est obligatoire." };
  if (value.length > 200 || !/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/.test(value)) {
    return { ok: false, error: "Identifiant invalide : lettres, chiffres et . _ - : / uniquement, sans espace." };
  }
  return { ok: true, value };
}

async function failure(res: Response): Promise<Error> {
  const body = await res.json().catch(() => null);
  const detail = typeof body?.detail === "string" ? body.detail : `erreur HTTP ${res.status}`;
  return new Error(detail);
}

export async function loadAgentSettings(fetcher: typeof fetch = fetch): Promise<AgentSettings> {
  const res = await fetcher("/settings");
  if (!res.ok) throw await failure(res);
  return (await res.json()) as AgentSettings;
}

export async function saveAgentSettings(
  update: Pick<AgentSettings, "oreus_url" | "oreus_agent">,
  fetcher: typeof fetch = fetch,
): Promise<SaveResult> {
  const res = await fetcher("/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(update),
  });
  if (!res.ok) throw await failure(res);
  return (await res.json()) as SaveResult;
}
