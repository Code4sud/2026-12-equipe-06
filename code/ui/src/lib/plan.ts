/**
 * Action plan display: how each backend step state (PlanStep.state, clawbot Context.step) is shown.
 * Pure functions only: the states themselves always come from the agent's "steps" events, never from a timer.
 */
import type { PlanStep, StepState } from "./types.ts";

/** The five visual states of a step. */
export type StepVisual = "pending" | "running" | "done" | "failed" | "cancelled" | "skipped";

export function stepVisual(state: StepState): StepVisual {
  switch (state) {
    case "todo":
      return "pending";
    case "doing":
      return "running";
    case "done":
      return "done";
    case "failed":
      return "failed";
    case "skipped":
      return "skipped";
    default: // interrupted, cancelled: stopped, never shown as a success
      return "cancelled";
  }
}

/** Screen-reader and tooltip wording of each state. */
export const STEP_STATE_LABEL: Record<StepState, string> = {
  todo: "en attente",
  doing: "en cours",
  done: "terminée",
  failed: "échec",
  skipped: "inutile",
  interrupted: "interrompue",
  cancelled: "annulée",
};

/**
 * A step whose mission ended without a final state for it (connection lost, server error): still "running" or
 * "pending" once the message is no longer live would be a lie, so it reads as interrupted / cancelled.
 */
export function settleSteps(steps: PlanStep[], live: boolean): PlanStep[] {
  if (live) return steps;
  return steps.map((s) =>
    s.state === "doing" ? { ...s, state: "interrupted" } : s.state === "todo" ? { ...s, state: "cancelled" } : s,
  );
}

/** Header summary: done count, and the share used by the progress bar (skipped steps count as settled). */
export function planProgress(steps: PlanStep[]): { done: number; total: number; pct: number } {
  const done = steps.filter((s) => s.state === "done").length;
  const settled = steps.filter((s) => s.state !== "todo" && s.state !== "doing").length;
  const total = steps.length;
  return { done, total, pct: total ? Math.round((100 * settled) / total) : 0 };
}

/** Overall status of the plan, for the header. */
export function planStatus(steps: PlanStep[]): "running" | "done" | "failed" | "stopped" | "pending" {
  if (steps.some((s) => s.state === "doing")) return "running";
  if (steps.some((s) => s.state === "failed")) return "failed";
  if (steps.some((s) => s.state === "interrupted" || s.state === "cancelled")) return "stopped";
  if (steps.length && steps.every((s) => s.state === "done" || s.state === "skipped")) return "done";
  return "pending";
}

/** Above this many steps, the finished ones before the active one fold into a single line. */
export const FOLD_AFTER = 7;
/** finished steps kept visible just above the active one */
const KEEP_BEFORE = 2;

/** How many leading steps fold into « N étapes terminées » (0: show them all). Only finished steps ever fold. */
export function foldedCount(steps: PlanStep[]): number {
  if (steps.length <= FOLD_AFTER) return 0;
  const firstOpen = steps.findIndex((s) => s.state !== "done" && s.state !== "skipped");
  const end = (firstOpen === -1 ? steps.length : firstOpen) - KEEP_BEFORE;
  return end >= 2 ? end : 0; // folding a single step saves nothing
}
