/**
 * Scene content and sorting progress for the statistics panel.
 *
 * Source: the snapshot the server attaches to every "perception" log entry (clawbot/sorting.py), built from the very
 * scene Vision produced for the agent (clawbot/perception.py detect: objects and trays). Each object already carries
 * its sorting status, decided by the agent's own rules (announced rules first, then « tray of its colour »): nothing
 * is re-detected or re-judged here, this module only counts. The latest perception wins, so the figures follow the
 * scene every time the agent looks at it again, and stay put between two perceptions (no flicker while a mission runs).
 */
import type { LogEntry } from "./types.ts";

/** sorted: on a tray its rule designates; misplaced: on another tray; pending: on no tray; excluded: no rule or tray applies */
export type SortStatus = "sorted" | "misplaced" | "pending" | "excluded";

export interface SceneObject {
  id: string | null;
  /** Vision shape: "cube" or "boule" */
  shape: string | null;
  /** Vision colour: rouge, jaune, vert, bleu */
  color: string | null;
  /** Vision size: petit or grand */
  size: string | null;
  /** id of the tray the object lies on, null when on the table */
  tray: string | null;
  status: SortStatus;
}

export interface SceneTray {
  id: string | null;
  color: string | null;
}

/** What a perception log entry carries (entry.scene). */
export interface SceneSnapshot {
  objects: SceneObject[];
  trays: SceneTray[];
}

export interface SortingStats {
  /** objects the sorting rules apply to and that have a matching tray: the base of the percentage */
  eligible: number;
  sorted: number;
  misplaced: number;
  pending: number;
  /** 0 to 100, rounded down so 100 % only shows when everything is really sorted */
  percent: number;
  /** per object colour, among eligible objects */
  byColor?: Record<string, { sorted: number; eligible: number }>;
  /** objects left out of the percentage: no rule applies, or no perceived tray matches */
  excluded?: number;
}

export interface SceneStats {
  objects: {
    total: number;
    byShape: Record<string, number>;
    byColor: Record<string, number>;
    bySize?: Record<string, number>;
  };
  balls: { total: number; byColor: Record<string, number> };
  trays: { total: number; byColor: Record<string, number>; occupied?: number };
  /** objects lying on a tray, whatever its colour */
  onTray: number;
  /** null when no object can be sorted (empty scene, or no tray for any object) */
  sorting: SortingStats | null;
}

const STATUSES: readonly SortStatus[] = ["sorted", "misplaced", "pending", "excluded"];

function bump(counts: Record<string, number>, key: string | null | undefined): void {
  if (!key) return; // a value Vision did not give is not counted under a made-up name
  counts[key] = (counts[key] ?? 0) + 1;
}

/** Keeps only well-formed entries: a malformed snapshot shows as missing data, never as wrong figures. */
export function parseSnapshot(raw: unknown): SceneSnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { objects?: unknown; trays?: unknown };
  if (!Array.isArray(r.objects) || !Array.isArray(r.trays)) return null;
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  const objects = r.objects
    .filter((o): o is Record<string, unknown> => !!o && typeof o === "object")
    .filter((o) => STATUSES.includes(o.status as SortStatus))
    .map((o) => ({
      id: str(o.id),
      shape: str(o.shape),
      color: str(o.color),
      size: str(o.size),
      tray: str(o.tray),
      status: o.status as SortStatus,
    }));
  const trays = r.trays
    .filter((t): t is Record<string, unknown> => !!t && typeof t === "object")
    .map((t) => ({ id: str(t.id), color: str(t.color) }));
  return { objects, trays };
}

/** The scene as last perceived in the conversation, or null before the first perception. */
export function latestSnapshot(logs: readonly LogEntry[]): SceneSnapshot | null {
  for (let i = logs.length - 1; i >= 0; i--) {
    if (logs[i].event !== "perception" || logs[i].scene === undefined) continue;
    const snap = parseSnapshot(logs[i].scene);
    if (snap) return snap;
  }
  return null;
}

export function sceneStats(snap: SceneSnapshot): SceneStats {
  const byShape: Record<string, number> = {};
  const byColor: Record<string, number> = {};
  const bySize: Record<string, number> = {};
  const ballsByColor: Record<string, number> = {};
  const traysByColor: Record<string, number> = {};
  const occupiedTrays = new Set<string>();
  const count: Record<SortStatus, number> = { sorted: 0, misplaced: 0, pending: 0, excluded: 0 };
  const sortByColor: Record<string, { sorted: number; eligible: number }> = {};
  let balls = 0;
  let onTray = 0;

  for (const o of snap.objects) {
    bump(byShape, o.shape);
    bump(byColor, o.color);
    bump(bySize, o.size);
    if (o.shape === "boule") {
      balls += 1;
      bump(ballsByColor, o.color);
    }
    if (o.tray) {
      onTray += 1;
      occupiedTrays.add(o.tray);
    }
    count[o.status] += 1;
    if (o.status !== "excluded" && o.color) {
      const c = (sortByColor[o.color] ??= { sorted: 0, eligible: 0 });
      c.eligible += 1;
      if (o.status === "sorted") c.sorted += 1;
    }
  }
  for (const t of snap.trays) bump(traysByColor, t.color);

  const eligible = count.sorted + count.misplaced + count.pending;
  return {
    objects: { total: snap.objects.length, byShape, byColor, bySize },
    balls: { total: balls, byColor: ballsByColor },
    trays: {
      total: snap.trays.length,
      byColor: traysByColor,
      // only trays Vision named can be told apart; an anonymous tray is not guessed as occupied
      occupied: snap.trays.filter((t) => t.id && occupiedTrays.has(t.id)).length,
    },
    onTray,
    sorting:
      eligible === 0
        ? null
        : {
            eligible,
            sorted: count.sorted,
            misplaced: count.misplaced,
            pending: count.pending,
            percent: Math.floor((100 * count.sorted) / eligible),
            byColor: sortByColor,
            excluded: count.excluded,
          },
  };
}

/* ---------- labels (Vision vocabulary -> panel wording) ---------- */

export const COLOR_ORDER = ["rouge", "jaune", "vert", "bleu"] as const;

/** Entries of a count map, Vision colours first in a fixed order, then any other key alphabetically. */
export function orderedEntries<T>(counts: Record<string, T>): [string, T][] {
  const rank = (k: string) => {
    const i = (COLOR_ORDER as readonly string[]).indexOf(k);
    return i === -1 ? COLOR_ORDER.length : i;
  };
  return Object.entries(counts).sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b, "fr"));
}

const SHAPE_LABEL: Record<string, [string, string]> = { cube: ["Cube", "Cubes"], boule: ["Balle", "Balles"] };

export function shapeLabel(shape: string, n: number): string {
  const l = SHAPE_LABEL[shape];
  return l ? l[n > 1 ? 1 : 0] : shape;
}

/** Vision colour as a plural adjective: « bleu » -> « bleus », or « bleues » for a feminine noun (balles). */
export function colorPlural(color: string, feminine = false): string {
  const base = feminine && !color.endsWith("e") ? `${color}e` : color;
  return base.endsWith("s") ? base : `${base}s`;
}

/** « rouge » -> « Rouge » */
export function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}
