/**
 * Object selection mode, chosen in the settings window and sent with every instruction (POST /run, selection_mode).
 * The agent server applies it to the mission: the UI state is the single source of truth, nothing is stored server-side.
 */
export type SelectionMode = "manual" | "bypass";

/** Manual Selection is the default: the agent asks which object when several match, as before. */
export const DEFAULT_SELECTION_MODE: SelectionMode = "manual";

export const SELECTION_MODES: { id: SelectionMode; label: string; help: string }[] = [
  {
    id: "manual",
    label: "Manual Selection",
    help: "Si plusieurs objets correspondent, l'agent vous demande lequel utiliser.",
  },
  {
    id: "bypass",
    label: "Bypass All",
    help: "L'agent choisit lui-même l'objet le plus pertinent et ne demande que s'il ne peut pas trancher sûrement.",
  },
];

/**
 * Body of POST /run: the instruction, the sandbox address and the selection mode in force when it was sent; for an
 * answer to selection cards, the real identifiers of the chosen objects (the instruction is then their labels).
 */
export function runRequest(instruction: string, robotUrl: string, mode: SelectionMode, selection?: string[]) {
  return { instruction, robot_url: robotUrl, selection_mode: mode, ...(selection?.length ? { selection } : {}) };
}

/* ---------- selection cards of a clarification (single: radio, multiple: checkbox) ---------- */

/** Toggles one card: a single choice replaces the previous one, a multiple choice adds or removes it (up to max). */
export function toggleChoice(selected: string[], id: string, kind: { mode: "single" | "multiple"; max: number }): string[] {
  if (kind.mode === "single") return [id];
  if (selected.includes(id)) return selected.filter((x) => x !== id);
  if (selected.length >= kind.max) return selected;
  return [...selected, id];
}

/** The confirmation is allowed only with a valid choice: between min and max real identifiers among the cards. */
export function canConfirm(
  selected: string[],
  options: { id: string }[],
  kind: { min: number; max: number; required: boolean },
): boolean {
  const valid = selected.filter((id) => options.some((o) => o.id === id));
  if (valid.length !== selected.length) return false;
  if (!kind.required && valid.length === 0) return false; // nothing to send either way
  return valid.length >= Math.max(1, kind.min) && valid.length <= kind.max;
}

/** The message shown in the conversation for a confirmed choice: the chosen cards' labels. */
export function selectionText(selected: string[], options: { id: string; label: string }[]): string {
  const labels = selected.map((id) => options.find((o) => o.id === id)?.label).filter(Boolean) as string[];
  const tail = labels.slice(1).map((l) => l.charAt(0).toLowerCase() + l.slice(1));
  if (!tail.length) return labels[0] ?? "";
  return `${[labels[0], ...tail.slice(0, -1)].join(", ")} et ${tail[tail.length - 1]}`;
}
