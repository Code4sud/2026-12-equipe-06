/**
 * Object selection mode, chosen in the settings window and sent with every instruction (POST /run, selection_mode).
 * The agent server applies it to the mission: the UI state is the single source of truth, nothing is stored server-side.
 */
export type SelectionMode = "manual" | "bypass";

/** Manual Selection is the default: the agent asks which object when several match, as before. */
export const DEFAULT_SELECTION_MODE: SelectionMode = "manual";

export const SELECTION_MODES: { id: SelectionMode; label: string; sub: string; help: string }[] = [
  {
    id: "manual",
    label: "Manual Selection",
    sub: "sélection manuelle",
    help: "Si plusieurs objets correspondent, l'agent vous demande lequel avant d'agir.",
  },
  {
    id: "bypass",
    label: "Bypass All",
    sub: "choix automatique",
    help:
      "Si plusieurs objets correspondent, l'agent choisit lui-même : objet non encore posé, désigné plus tôt, " +
      "puis le plus proche de la pince. Il demande encore si rien ne permet de trancher sûrement.",
  },
];

/** Body of POST /run: the instruction, the sandbox address and the selection mode in force when it was sent. */
export function runRequest(instruction: string, robotUrl: string, mode: SelectionMode) {
  return { instruction, robot_url: robotUrl, selection_mode: mode };
}
