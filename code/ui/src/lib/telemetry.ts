/**
 * The agent's real compute consumption: the tokens Oreus reports in `usage.total_tokens` for every call,
 * forwarded by the server on the log entry of that step (`tokens`). Oreus exposes tokens only, no FLOP.
 */

export interface ComputeSummary {
  perceptions: number;
  planifications: number;
  verifications: number;
  /** calls to the Oreus agent that returned a usage */
  oreusCalls: number;
  totalTokens: number;
}

/** Counts agent log events and sums the Oreus tokens they carry. */
export function summarizeCompute(events: { event: string; tokens?: number }[]): ComputeSummary {
  let perceptions = 0;
  let planifications = 0;
  let verifications = 0;
  let oreusCalls = 0;
  let totalTokens = 0;

  for (const e of events) {
    if (e.event === "perception" || e.event === "observation") perceptions += 1;
    else if (e.event === "intent" || e.event === "plan") planifications += 1;
    else if (e.event === "verification") verifications += 1;
    if (e.tokens) {
      oreusCalls += 1;
      totalTokens += e.tokens;
    }
  }

  return { perceptions, planifications, verifications, oreusCalls, totalTokens };
}

/** Formats a token count with French digit grouping: 12345 → "12 345". */
export function formatTokens(value: number): string {
  return value.toLocaleString("fr-FR");
}
