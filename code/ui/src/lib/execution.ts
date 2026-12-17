/**
 * Status of a command sent to the arm, and the stop request (POST /runs/{run_id}/cancel).
 *
 * The agent server gives every execution a unique run_id on the first line of its stream and reports its status:
 * pending (queued) -> running -> completed | failed, or -> cancelling -> cancelled. Stopping only targets the
 * executions started from this window, each by its own id, so a stop can never reach another command.
 */
import type { ChatMessage } from "./types.ts";

export type ExecStatus = "pending" | "running" | "cancelling" | "cancelled" | "completed" | "failed";

export const TERMINAL_STATUSES: readonly ExecStatus[] = ["cancelled", "completed", "failed"];

export const STATUS_LABEL: Record<ExecStatus, string> = {
  pending: "En attente",
  running: "En cours",
  cancelling: "Annulation en cours…",
  cancelled: "Arrêtée",
  completed: "Terminée",
  failed: "Échec",
};

export function isExecStatus(value: unknown): value is ExecStatus {
  return typeof value === "string" && value in STATUS_LABEL;
}

export function isTerminal(status: ExecStatus | undefined): boolean {
  return status !== undefined && TERMINAL_STATUSES.includes(status);
}

/**
 * Next status of an execution, whatever order the stream line and the stop answer arrive in: a final status never
 * changes (a late line cannot revive a stopped command) and a command being stopped never goes back to running.
 */
export function nextStatus(current: ExecStatus | undefined, incoming: ExecStatus): ExecStatus {
  if (current && isTerminal(current)) return current;
  if (current === "cancelling" && (incoming === "pending" || incoming === "running")) return current;
  return incoming;
}

/** Executions of this window that the stop button can still stop (queued or running). */
export function stoppableRuns(messages: ChatMessage[]): string[] {
  return messages
    .filter((m) => m.runId && (m.status === "pending" || m.status === "running"))
    .map((m) => m.runId as string);
}

/** True while a stop was asked for and the server has not confirmed it yet. */
export function stopPending(messages: ChatMessage[]): boolean {
  return messages.some((m) => m.status === "cancelling");
}

/** Answer of POST /runs/{run_id}/cancel. */
export interface CancelAnswer {
  run_id: string;
  status: ExecStatus;
  /** the command had already ended before the stop: nothing was touched */
  already?: boolean;
  /** what was done to the arm: the sandbox's stop order sent or not, and whether the sandbox accepted it */
  arm?: { stop_sent: boolean; stop_ok?: boolean; detail?: string; error?: string };
}

export async function requestCancel(runId: string, fetchImpl: typeof fetch = fetch): Promise<CancelAnswer> {
  const res = await fetchImpl(`/runs/${encodeURIComponent(runId)}/cancel`, { method: "POST" });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.detail ?? `HTTP ${res.status}`);
  }
  const body = (await res.json()) as CancelAnswer;
  if (!isExecStatus(body.status)) throw new Error("réponse d'annulation invalide");
  return body;
}
