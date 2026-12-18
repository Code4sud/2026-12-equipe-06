/**
 * Dashboard display: the single source of truth shared by the settings cards, the agent's display commands and the
 * statistics tab.
 *
 * Two layers:
 * - what the operator WANTS on screen (DisplayState: cameras section, statistics, which camera feeds), changed by the
 *   settings cards, by ClawBot (« Masque les caméras ») and by the statistics tab, all through displayReducer;
 * - what CAN be on screen (a camera that delivered a frame, statistics with data). visibleLayout() crosses both, so a
 *   wanted section with nothing to show never leaves an empty area or a placeholder:
 *
 * | cameras shown | statistics shown | layout                                                       |
 * |---------------|------------------|--------------------------------------------------------------|
 * | yes           | yes              | "cameras": cameras + statistics panel (tab)                  |
 * | yes           | no               | "cameras": cameras only                                      |
 * | no            | yes              | "statistics": statistics directly in the camera area         |
 * | no            | no               | "chat": the conversation takes the whole dashboard           |
 */
import type { CameraId } from "./types.ts";

/** what the statistics panel counts (ComputeSummary in telemetry.ts); kept structural so Node can run the tests */
interface AgentCounts {
  oreusCalls: number;
  perceptions: number;
  planifications: number;
  verifications: number;
}

export type DashboardLayout = "cameras" | "statistics" | "chat";

export function dashboardLayout(camerasShown: boolean, statsShown: boolean): DashboardLayout {
  if (camerasShown) return "cameras";
  return statsShown ? "statistics" : "chat";
}

/** Statistics exist once the sandbox state was read or the agent did some work; "Hors ligne" alone is not data. */
export function hasStatistics(robot: object | null, compute: AgentCounts): boolean {
  return (
    robot !== null ||
    compute.oreusCalls + compute.perceptions + compute.planifications + compute.verifications > 0
  );
}

/* ---------- the three predefined layouts (settings cards) ---------- */

export type LayoutPreset = "chat" | "cameras" | "full";

export const DEFAULT_LAYOUT_PRESET: LayoutPreset = "chat";

export const LAYOUT_PRESETS: { id: LayoutPreset; label: string; cameras: boolean; stats: boolean }[] = [
  { id: "chat", label: "Chatbot", cameras: false, stats: false },
  { id: "cameras", label: "Chatbot + caméras", cameras: true, stats: false },
  { id: "full", label: "Chatbot + caméras + statistiques", cameras: true, stats: true },
];

export function isLayoutPreset(value: unknown): value is LayoutPreset {
  return LAYOUT_PRESETS.some((p) => p.id === value);
}

/* ---------- central state ---------- */

export const ALL_FEEDS: CameraId[] = ["top", "gripper", "depth"];
export const DEFAULT_FEEDS: CameraId[] = ["top"];

export interface DisplayState {
  /** default layout saved from the settings: applied at load and when a card is chosen */
  preset: LayoutPreset;
  /** the cameras section is wanted on screen */
  cameras: boolean;
  /** the statistics are wanted on screen */
  stats: boolean;
  /** camera feeds shown in the cameras section (« Masque la caméra pince ») */
  feeds: CameraId[];
  /** origin of the last change */
  source: "init" | "settings" | "agent" | "tab";
}

/** Display command from the agent (`ui` of a POST /run result); a missing field leaves that part unchanged. */
export interface DisplayCommand {
  cameras?: boolean;
  stats?: boolean;
  feeds?: { names: (CameraId | "all")[]; show: boolean };
}

export type DisplayAction =
  | { type: "preset"; preset: LayoutPreset }
  | { type: "command"; command: DisplayCommand; source: "agent" | "tab" };

/** At load: the saved default layout, never a temporary change from an earlier conversation. */
export function initialDisplay(preset: LayoutPreset, feeds: CameraId[]): DisplayState {
  const p = LAYOUT_PRESETS.find((x) => x.id === preset) ?? LAYOUT_PRESETS[0];
  return { preset: p.id, cameras: p.cameras, stats: p.stats, feeds: feeds.length ? feeds : DEFAULT_FEEDS, source: "init" };
}

/** The card that matches what is wanted on screen, or null for a custom combination (statistics without cameras). */
export function activePreset(state: Pick<DisplayState, "cameras" | "stats">): LayoutPreset | null {
  return LAYOUT_PRESETS.find((p) => p.cameras === state.cameras && p.stats === state.stats)?.id ?? null;
}

/** Name of what is wanted on screen, for the settings when no card matches (custom combination). */
export function layoutLabel(state: Pick<DisplayState, "cameras" | "stats">): string {
  return ["Chatbot", state.cameras ? "caméras" : "", state.stats ? "statistiques" : ""].filter(Boolean).join(" + ");
}

/** Throws on anything that is not a display command: the caller keeps the last valid state and says so. */
export function checkCommand(value: unknown): DisplayCommand {
  if (typeof value !== "object" || value === null) throw new Error("commande d'affichage illisible");
  const c = value as Record<string, unknown>;
  for (const key of ["cameras", "stats"]) {
    if (c[key] !== undefined && typeof c[key] !== "boolean") throw new Error(`valeur « ${key} » invalide`);
  }
  if (c.feeds !== undefined) {
    const f = c.feeds as { names?: unknown; show?: unknown };
    const known = [...ALL_FEEDS, "all"];
    if (!Array.isArray(f?.names) || !f.names.every((n) => known.includes(n)) || typeof f.show !== "boolean") {
      throw new Error("flux de caméra inconnu");
    }
  }
  if (c.cameras === undefined && c.stats === undefined && c.feeds === undefined) throw new Error("commande vide");
  return c as DisplayCommand;
}

export function displayReducer(state: DisplayState, action: DisplayAction): DisplayState {
  if (action.type === "preset") {
    // a card chosen in the settings: the new default, applied at once
    const p = LAYOUT_PRESETS.find((x) => x.id === action.preset);
    if (!p) return state;
    return { ...state, preset: p.id, cameras: p.cameras, stats: p.stats, source: "settings" };
  }
  const cmd = action.command;
  let { cameras, stats, feeds } = state;
  if (cmd.feeds) {
    const named = cmd.feeds.names.includes("all") ? ALL_FEEDS : (cmd.feeds.names as CameraId[]);
    feeds = ALL_FEEDS.filter((c) => (named.includes(c) ? cmd.feeds!.show : feeds.includes(c)));
    if (cmd.feeds.show) cameras = true; // showing a feed shows the section
    if (!feeds.length) {
      // the last feed hidden: the section goes away, and comes back later with the default feed
      cameras = false;
      feeds = DEFAULT_FEEDS;
    }
  }
  // cameras and statistics are independent: asking for one never brings the other (« Affiche les statistiques » from
  // « Chatbot uniquement » gives Chatbot + statistiques, a custom combination with no card of its own)
  if (cmd.cameras !== undefined) cameras = cmd.cameras;
  if (cmd.stats !== undefined) stats = cmd.stats;
  return { ...state, cameras, stats, feeds, source: action.source };
}

/** What really goes on screen: wanted AND available. */
export function visibleLayout(
  state: Pick<DisplayState, "cameras" | "stats">,
  camerasAvailable: boolean,
  statsAvailable: boolean,
): DashboardLayout {
  return dashboardLayout(state.cameras && camerasAvailable, state.stats && statsAvailable);
}

const FEED_LABEL: Record<CameraId, string> = { top: "du dessus", gripper: "de la pince", depth: "de profondeur" };

/**
 * ClawBot's confirmation, written from the state really applied (before -> after), never from the request alone.
 * The caveats say when a wanted section has nothing to show yet.
 */
export function describeDisplayChange(
  before: DisplayState,
  after: DisplayState,
  available: { cameras: boolean; stats: boolean },
): string {
  const parts: string[] = [];
  const camOn = !before.cameras && after.cameras;
  const camOff = before.cameras && !after.cameras;
  const statsOn = !before.stats && after.stats;
  const statsOff = before.stats && !after.stats;

  if (camOff && statsOff) parts.push("Les caméras et les statistiques sont masquées.");
  else if (camOn && statsOn) parts.push("Les caméras et les statistiques sont maintenant affichées.");
  else {
    if (camOn) parts.push("Les caméras sont maintenant affichées.");
    if (camOff) parts.push("Les caméras sont masquées.");
    if (statsOn) parts.push("Les statistiques sont maintenant affichées.");
    if (statsOff) parts.push("Les statistiques sont masquées.");
  }
  const feedChanges = ALL_FEEDS.filter((c) => before.feeds.includes(c) !== after.feeds.includes(c));
  if (feedChanges.length && after.cameras && !camOn) {
    for (const c of feedChanges) {
      parts.push(`La caméra ${FEED_LABEL[c]} est ${after.feeds.includes(c) ? "affichée" : "masquée"}.`);
    }
  }
  if (!parts.length) {
    const preset = activePreset(after);
    const label = LAYOUT_PRESETS.find((p) => p.id === preset)?.label;
    return label ? `L'affichage est déjà en mode ${label} : rien à changer.` : "L'affichage est déjà dans cet état : rien à changer.";
  }

  const preset = activePreset(after);
  if (preset !== activePreset(before)) {
    if (preset === "chat") parts.push("Tu affiches maintenant uniquement ClawBot.");
    else if (preset) parts.push(`L'affichage est passé en mode ${LAYOUT_PRESETS.find((p) => p.id === preset)!.label}.`);
    else if (after.stats && !after.cameras) parts.push("Seules les statistiques accompagnent ClawBot (configuration personnalisée).");
  }
  if (after.cameras && !available.cameras && (camOn || feedChanges.length)) {
    parts.push("Aucune caméra ne transmet d'image pour l'instant : elles apparaîtront dès la première image.");
  }
  if (after.stats && !available.stats && statsOn) parts.push("Il n'y a pas encore de statistiques à afficher.");
  return parts.join(" ");
}
