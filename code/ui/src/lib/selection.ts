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

/** Body of POST /run: the instruction, the sandbox address and the selection mode in force when it was sent. */
export function runRequest(instruction: string, robotUrl: string, mode: SelectionMode) {
  return { instruction, robot_url: robotUrl, selection_mode: mode };
}
