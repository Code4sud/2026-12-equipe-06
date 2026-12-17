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
