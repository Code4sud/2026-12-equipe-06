/**
 * Presentation helpers for the statistics panel: they only reshape figures that are already computed
 * (scene statistics from the Vision snapshot, robot state, agent compute) into what the charts draw.
 * No business rule lives here: what counts as sorted, misplaced or pending is decided upstream.
 */

/**
 * Scene statistics as the panel reads them. Structurally identical to the scene module's SceneStats
 * (aggregated from the latest Vision snapshot), declared here so the panel does not import it: any
 * object of that shape can be passed in.
 */
export interface SceneStatsInput {
  objects: {
    total: number;
    /** Vision shape: "cube" | "boule" */
    byShape: Record<string, number>;
    /** Vision colour: "rouge" | "jaune" | "vert" | "bleu" */
    byColor: Record<string, number>;
    /** Vision size: "petit" | "grand" */
    bySize?: Record<string, number>;
  };
  balls: { total: number; byColor: Record<string, number> };
  trays: { total: number; byColor: Record<string, number>; occupied?: number };
  /** objects lying inside a tray, whatever its colour */
  onTray: number;
  /** null when no object falls under a sorting rule */
  sorting: {
    eligible: number;
    sorted: number;
    misplaced: number;
    pending: number;
    percent: number;
    /** objects no rule applies to: not counted in eligible */
    excluded?: number;
    byColor?: Record<string, { sorted: number; eligible: number }>;
  } | null;
}

/** Vision colour order, the one the selection cards use. */
export const COLOR_ORDER = ["rouge", "jaune", "vert", "bleu"] as const;

type Gender = "m" | "f";

const ADJECTIVES: Record<string, { m: string; f: string }> = {
  rouge: { m: "rouge", f: "rouge" },
  jaune: { m: "jaune", f: "jaune" },
  vert: { m: "vert", f: "verte" },
  bleu: { m: "bleu", f: "bleue" },
};

const capitalize = (s: string): string => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** "bleu", f, plural → "Bleues". An unknown colour keeps the name Vision gave it. */
export function colorLabel(color: string, gender: Gender = "m", plural = true): string {
  const adj = ADJECTIVES[color]?.[gender] ?? color;
  return capitalize(plural && !adj.endsWith("s") ? `${adj}s` : adj);
}

/** CSS colour of a scene colour: the --obj-* token, muted when the colour has none. */
export function colorVar(color: string): string {
  return ADJECTIVES[color] ? `var(--obj-${color})` : "var(--muted)";
}

const SHAPES: Record<string, { one: string; many: string }> = {
  cube: { one: "Cube", many: "Cubes" },
  boule: { one: "Balle", many: "Balles" },
};

const SIZES: Record<string, string> = { petit: "Petits", grand: "Grands" };

export function shapeLabel(shape: string, count = 2): string {
  const s = SHAPES[shape];
  if (!s) return capitalize(shape);
  return count > 1 ? s.many : s.one;
}

export function sizeLabel(size: string): string {
  return SIZES[size] ?? capitalize(size);
}

export interface Entry {
  key: string;
  value: number;
}

/**
 * Non-zero entries of a count map, in a stable order: the known keys first in their given order,
 * then the others by decreasing count. Negative, NaN and missing values are dropped.
 */
export function entries(map: Record<string, number> | null | undefined, order: readonly string[] = COLOR_ORDER): Entry[] {
  if (!map) return [];
  const list = Object.entries(map)
    .filter(([, v]) => Number.isFinite(v) && v > 0)
    .map(([key, value]) => ({ key, value }));
  const rank = (k: string) => {
    const i = order.indexOf(k);
    return i === -1 ? order.length : i;
  };
  return list.sort((a, b) => rank(a.key) - rank(b.key) || b.value - a.value || a.key.localeCompare(b.key));
}

/** Share of a total as a whole percentage, 0 when the total is empty: 3 / 8 → 38. */
export function percent(part: number, total: number): number {
  if (!(total > 0) || !Number.isFinite(part)) return 0;
  return Math.round((Math.min(Math.max(part, 0), total) / total) * 100);
}

/** A progress value clamped to 0..100, so a bar never overflows its track. */
export function clampPercent(value: number | null | undefined): number {
  if (value == null || !Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

export interface Arc {
  key: string;
  value: number;
  /** start and length on a circle of circumference 100 */
  offset: number;
  length: number;
}

/**
 * Donut arcs on a circle of circumference 100, with a small gap between arcs when there are several.
 * The arcs keep the input order; a single entry draws a full ring.
 */
export function donutArcs(list: readonly Entry[], gap = 1.2): Arc[] {
  const total = list.reduce((n, e) => n + e.value, 0);
  if (total <= 0) return [];
  const g = list.length > 1 ? gap : 0;
  let offset = 0;
  return list.map((e) => {
    const share = (e.value / total) * 100;
    const arc = { key: e.key, value: e.value, offset, length: Math.max(share - g, 0.0001) };
    offset += share;
    return arc;
  });
}

/** Sorting states drawn on the stacked bar, in reading order. */
export type SortState = "sorted" | "misplaced" | "pending";

export interface Segment {
  key: SortState;
  value: number;
  /** width in percent of the bar */
  width: number;
}

/** The sorted / misplaced / pending split of the eligible objects, for the stacked bar. */
export function sortingSegments(sorting: SceneStatsInput["sorting"]): Segment[] {
  if (!sorting || !(sorting.eligible > 0)) return [];
  const parts: [SortState, number][] = [
    ["sorted", sorting.sorted],
    ["misplaced", sorting.misplaced],
    ["pending", sorting.pending],
  ];
  return parts
    .filter(([, v]) => Number.isFinite(v) && v > 0)
    .map(([key, value]) => ({ key, value, width: (Math.min(value, sorting.eligible) / sorting.eligible) * 100 }));
}

/** Sorting progress per colour, known colours first, for the per-colour bars. */
export function sortingByColor(sorting: SceneStatsInput["sorting"]): { color: string; sorted: number; eligible: number; percent: number }[] {
  if (!sorting?.byColor) return [];
  const rows = Object.entries(sorting.byColor)
    .filter(([, c]) => c && c.eligible > 0)
    .map(([color, c]) => ({ color, sorted: Math.max(0, c.sorted), eligible: c.eligible, percent: percent(c.sorted, c.eligible) }));
  const rank = (k: string) => {
    const i = (COLOR_ORDER as readonly string[]).indexOf(k);
    return i === -1 ? COLOR_ORDER.length : i;
  };
  return rows.sort((a, b) => rank(a.color) - rank(b.color) || a.color.localeCompare(b.color));
}

/** True when every value of the two maps is equal (the balls are all the objects: one donut is enough). */
export function sameCounts(a: Record<string, number>, b: Record<string, number>): boolean {
  const ea = entries(a);
  const eb = entries(b);
  return ea.length === eb.length && ea.every((e, i) => e.key === eb[i].key && e.value === eb[i].value);
}

/** French whole number: 12345 → "12 345". */
export function formatCount(value: number): string {
  return Number.isFinite(value) ? value.toLocaleString("fr-FR") : "—";
}
