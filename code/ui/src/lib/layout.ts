/**
 * Dashboard layout, decided from what is really available, never from which components exist:
 *
 * | camera on screen | statistics | layout                                                    |
 * |------------------|------------|-----------------------------------------------------------|
 * | yes              | yes        | "cameras": cameras + statistics panel (tab, open by default) |
 * | yes              | no         | "cameras": cameras only, no tab, no empty panel            |
 * | no               | yes        | "statistics": statistics shown directly in the camera area |
 * | no               | no         | "chat": the conversation takes the whole dashboard         |
 */

/** what the statistics panel counts (ComputeSummary in telemetry.ts); kept structural so Node can run the tests */
interface AgentCounts {
  oreusCalls: number;
  perceptions: number;
  planifications: number;
  verifications: number;
}

export type DashboardLayout = "cameras" | "statistics" | "chat";

export function dashboardLayout(camerasAvailable: boolean, statsAvailable: boolean): DashboardLayout {
  if (camerasAvailable) return "cameras";
  return statsAvailable ? "statistics" : "chat";
}

/** Statistics exist once the sandbox state was read or the agent did some work; "Hors ligne" alone is not data. */
export function hasStatistics(robot: object | null, compute: AgentCounts): boolean {
  return (
    robot !== null ||
    compute.oreusCalls + compute.perceptions + compute.planifications + compute.verifications > 0
  );
}

/** Whether the statistics are on screen: always in the statistics layout, behind the tab in the cameras layout. */
export function statsVisible(layout: DashboardLayout, statsAvailable: boolean, statsOpen: boolean): boolean {
  if (layout === "statistics") return true;
  return layout === "cameras" && statsAvailable && statsOpen;
}

/**
 * Display command from the agent ({"stats": bool} in the run result): the new statistics preference.
 * It is kept whatever the layout, so a camera coming back later opens the panel the way the operator asked;
 * without cameras the statistics stay shown directly (hiding them would leave an empty area).
 */
export function applyStatsCommand(current: boolean, ui: { stats?: boolean } | undefined): boolean {
  return typeof ui?.stats === "boolean" ? ui.stats : current;
}

/**
 * Layout preset chosen by the operator in the settings window: a presentation preference only. It never changes
 * what is available (cameras keep being probed, statistics keep being counted); it only decides what may be shown.
 *
 * | preset    | shown                                                                                     |
 * |-----------|-------------------------------------------------------------------------------------------|
 * | "chat"    | the conversation alone (default)                                                         |
 * | "cameras" | conversation + cameras; no statistics; without any camera, the conversation alone          |
 * | "full"    | conversation + cameras + statistics, with the availability rules above (dashboardLayout)  |
 */
export type LayoutPreset = "chat" | "cameras" | "full";

export const DEFAULT_LAYOUT_PRESET: LayoutPreset = "chat";

export const LAYOUT_PRESETS: { id: LayoutPreset; label: string }[] = [
  { id: "chat", label: "Chatbot" },
  { id: "cameras", label: "Chatbot + caméras" },
  { id: "full", label: "Chatbot + caméras + statistiques" },
];

export function isLayoutPreset(value: unknown): value is LayoutPreset {
  return value === "chat" || value === "cameras" || value === "full";
}

/** The dashboard layout for a preset and what is really available: never an empty area or a placeholder. */
export function presetLayout(preset: LayoutPreset, camerasAvailable: boolean, statsAvailable: boolean): DashboardLayout {
  if (preset === "chat") return "chat";
  if (preset === "cameras") return camerasAvailable ? "cameras" : "chat";
  return dashboardLayout(camerasAvailable, statsAvailable);
}

/** Statistics may be shown only by the preset that includes them. */
export function presetAllowsStats(preset: LayoutPreset): boolean {
  return preset === "full";
}

/**
 * An agent command asking to SHOW something the preset hides brings it on screen: « Affiche la caméra pince » in
 * chat only moves to chatbot + cameras, « Affiche les statistiques » moves to the full layout. Hiding never changes
 * the preset (the existing camera list and statistics preference already handle it).
 */
export function presetAfterCommand(
  preset: LayoutPreset,
  ui: { cameras?: unknown[]; show?: boolean; stats?: boolean } | undefined,
): LayoutPreset {
  if (ui?.stats === true) return "full";
  if (ui?.cameras && ui.show === true && preset === "chat") return "cameras";
  return preset;
}
