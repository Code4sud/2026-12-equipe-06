/**
 * Estimate of the agent's compute consumption.
 *
 * The default backends (OpenCV + heuristic planner) consume
 * no neural FLOP. Once the Oreus VLM and LLM are wired, every
 * perception and every plan costs compute: it is estimated here from
 * a 7B-parameter model (2 FLOP per parameter and per token,
 * image encoded as ~256 tokens). Orders of magnitude, shown as "estimated".
 */

export const TFLOP_PAR_PERCEPTION = 7.4;
export const TFLOP_PAR_PLANIFICATION = 12.0;
export const TFLOP_PAR_VERIFICATION = 0.6;

export interface ComputeSummary {
  perceptions: number;
  planifications: number;
  verifications: number;
  totalTflop: number;
}

/** Counts agent log events and derives TFLOPs from them. */
export function summarizeCompute(events: { event: string }[]): ComputeSummary {
  let perceptions = 0;
  let planifications = 0;
  let verifications = 0;

  for (const e of events) {
    if (e.event === "perception" || e.event === "observation") perceptions += 1;
    else if (e.event === "intent" || e.event === "plan") planifications += 1;
    else if (e.event === "verification") verifications += 1;
  }

  return {
    perceptions,
    planifications,
    verifications,
    totalTflop:
      perceptions * TFLOP_PAR_PERCEPTION +
      planifications * TFLOP_PAR_PLANIFICATION +
      verifications * TFLOP_PAR_VERIFICATION,
  };
}

/** Formats a TFLOP number: 12.4 → "12,4", 1240 → "1,24 k". */
export function formatTflop(value: number): string {
  if (value >= 1000) return `${(value / 1000).toFixed(2).replace(".", ",")} k`;
  if (value >= 100) return value.toFixed(0);
  return value.toFixed(1).replace(".", ",");
}
