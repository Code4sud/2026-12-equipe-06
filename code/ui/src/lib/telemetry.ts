/**
 * The agent's real compute consumption: the tokens Oreus reports in `usage` for every call, forwarded by the
 * server on the log entry of that step (`tokens`, `tokens_in`, `tokens_out`). Oreus exposes tokens only:
 * euros and watt-hours are derived from them with the public figures below.
 */

/**
 * Mistral Small 4 (mistral-small-4-119b) public price, per million tokens: 0.15 input, 0.60 output
 * (docs.mistral.ai/inference/pricing, published in USD).
 * shortcut: Oreus publishes no per-token price and the USD figure is used as euros; replace with the Oreus rate once known.
 */
export const EUR_PAR_M_TOKENS_ENTREE = 0.15;
export const EUR_PAR_M_TOKENS_SORTIE = 0.6;

/**
 * Energy per output token, EcoLogits method (ecologits.ai, LLM inference): 1.17e-6·e^(-0.0112·64)·6.5 + 4.05e-5
 * ≈ 4.42e-5 Wh per GPU for 6.5 B active parameters, × 4 H100 GPUs to hold the 119 B weights.
 * shortcut: GPU only (no server, cooling or PUE), a low estimate; replace with Oreus figures if they publish any.
 */
export const WH_PAR_TOKEN_SORTIE = 4 * 4.42e-5;

export interface ComputeSummary {
  perceptions: number;
  planifications: number;
  verifications: number;
  /** calls to the Oreus agent that returned a usage */
  oreusCalls: number;
  totalTokens: number;
  totalEur: number;
  totalWh: number;
}

type UsageEvent = { tokens?: number; tokens_in?: number; tokens_out?: number };

function euros(e: UsageEvent): number {
  return ((e.tokens_in ?? 0) * EUR_PAR_M_TOKENS_ENTREE + (e.tokens_out ?? 0) * EUR_PAR_M_TOKENS_SORTIE) / 1e6;
}

function wattHours(e: UsageEvent): number {
  return (e.tokens_out ?? 0) * WH_PAR_TOKEN_SORTIE;
}

/** Counts agent log events and sums the Oreus tokens they carry, with their cost and energy. */
export function summarizeCompute(events: ({ event: string } & UsageEvent)[]): ComputeSummary {
  let perceptions = 0;
  let planifications = 0;
  let verifications = 0;
  let oreusCalls = 0;
  let totalTokens = 0;
  let totalEur = 0;
  let totalWh = 0;

  for (const e of events) {
    if (e.event === "perception" || e.event === "observation") perceptions += 1;
    else if (e.event === "intent" || e.event === "plan") planifications += 1;
    else if (e.event === "verification") verifications += 1;
    if (e.tokens) {
      oreusCalls += 1;
      totalTokens += e.tokens;
      totalEur += euros(e);
      totalWh += wattHours(e);
    }
  }

  return { perceptions, planifications, verifications, oreusCalls, totalTokens, totalEur, totalWh };
}

/** Formats a token count with French digit grouping: 12345 → "12 345". */
export function formatTokens(value: number): string {
  return value.toLocaleString("fr-FR");
}

/** Small amounts keep two significant digits: 0.000334 → "0,00033 €", 0.0062 → "0,0062 Wh". */
export function formatEur(value: number): string {
  return `${value.toLocaleString("fr-FR", { maximumSignificantDigits: 2 })} €`;
}

export function formatWh(value: number): string {
  return `${value.toLocaleString("fr-FR", { maximumSignificantDigits: 2 })} Wh`;
}

/** Hover recap of what one request consumed: "Tokens Oreus : 2 119 (1 appel) · ≈ 0,00033 € · ≈ 0,0062 Wh". */
export function tokenRecap(events: UsageEvent[]): string {
  const calls = events.filter((e) => e.tokens);
  if (calls.length === 0) return "Tokens Oreus : 0 (aucun appel à l'agent Oreus)";
  const c = summarizeCompute(calls.map((e) => ({ event: "", ...e })));
  const detail =
    calls.length === 1 ? "1 appel" : `${calls.length} appels : ${calls.map((e) => formatTokens(e.tokens!)).join(" + ")}`;
  return `Tokens Oreus : ${formatTokens(c.totalTokens)} (${detail}) · ≈ ${formatEur(c.totalEur)} · ≈ ${formatWh(c.totalWh)}`;
}
