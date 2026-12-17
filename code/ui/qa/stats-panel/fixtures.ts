/**
 * Simulated scene statistics for the statistics panel QA page: shaped like the aggregate of a Vision
 * snapshot, written by hand. Nothing here reaches the agent server, the sandbox or the robot.
 */
import type { SceneStatsInput } from "../../src/lib/statsView";
import type { RobotState } from "../../src/lib/types";
import { summarizeCompute } from "../../src/lib/telemetry";

export const robot: RobotState = {
  connected: true, mode: "simulation", moving: false, state: "idle",
  x: 0.2154, y: -0.0412, z: 0.1203, roll: 180, pitch: 0, yaw: 12.5, gripper: 42.3,
};

export const compute = summarizeCompute([
  { event: "perception", tokens: 1840, tokens_in: 1500, tokens_out: 340 },
  { event: "plan", tokens: 2410, tokens_in: 2000, tokens_out: 410 },
  { event: "observation" },
  { event: "verification", tokens: 980, tokens_in: 900, tokens_out: 80 },
]);

export const noCompute = summarizeCompute([]);

export const SCENES: Record<string, SceneStatsInput | null> = {
  /** no perception yet: robot and agent only, as on main today */
  none: null,
  empty: {
    objects: { total: 0, byShape: {}, byColor: {} },
    balls: { total: 0, byColor: {} },
    trays: { total: 0, byColor: {} },
    onTray: 0,
    sorting: null,
  },
  /** nothing sorted yet: 0 % */
  start: {
    objects: { total: 6, byShape: { boule: 4, cube: 2 }, byColor: { rouge: 2, bleu: 3, vert: 1 }, bySize: { petit: 4, grand: 2 } },
    balls: { total: 4, byColor: { rouge: 1, bleu: 2, vert: 1 } },
    trays: { total: 3, byColor: { rouge: 1, bleu: 1, vert: 1 }, occupied: 0 },
    onTray: 0,
    sorting: { eligible: 6, sorted: 0, misplaced: 0, pending: 6, percent: 0, excluded: 0,
      byColor: { rouge: { sorted: 0, eligible: 2 }, bleu: { sorted: 0, eligible: 3 }, vert: { sorted: 0, eligible: 1 } } },
  },
  /** mixed: sorted, misplaced, pending, one object without a matching tray */
  mixed: {
    objects: { total: 9, byShape: { boule: 6, cube: 3 }, byColor: { rouge: 3, bleu: 4, jaune: 2 } },
    balls: { total: 6, byColor: { rouge: 2, bleu: 3, jaune: 1 } },
    trays: { total: 2, byColor: { rouge: 1, bleu: 1 }, occupied: 2 },
    onTray: 5,
    sorting: { eligible: 7, sorted: 4, misplaced: 1, pending: 2, percent: 57, excluded: 2,
      byColor: { rouge: { sorted: 2, eligible: 3 }, bleu: { sorted: 2, eligible: 4 } } },
  },
  /** everything sorted: 100 %, balls only */
  done: {
    objects: { total: 4, byShape: { boule: 4 }, byColor: { rouge: 2, bleu: 2 } },
    balls: { total: 4, byColor: { rouge: 2, bleu: 2 } },
    trays: { total: 2, byColor: { rouge: 1, bleu: 1 }, occupied: 2 },
    onTray: 4,
    sorting: { eligible: 4, sorted: 4, misplaced: 0, pending: 0, percent: 100,
      byColor: { rouge: { sorted: 2, eligible: 2 }, bleu: { sorted: 2, eligible: 2 } } },
  },
  /** many objects, every colour, no rule applies (sorting null) */
  crowded: {
    objects: { total: 48, byShape: { boule: 30, cube: 18 }, byColor: { rouge: 14, jaune: 9, vert: 12, bleu: 13 } },
    balls: { total: 30, byColor: { rouge: 8, jaune: 6, vert: 7, bleu: 9 } },
    trays: { total: 8, byColor: { rouge: 2, jaune: 2, vert: 2, bleu: 2 } },
    onTray: 11,
    sorting: null,
  },
};
