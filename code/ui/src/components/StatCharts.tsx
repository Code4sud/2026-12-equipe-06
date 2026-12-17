/**
 * Building blocks of the statistics panel: one line per figure (marker, label, value on the same line),
 * key-figure tiles, a progress bar, a stacked bar and a donut. Purely presentational: they draw the
 * numbers they are given.
 */
import type { CSSProperties, ReactNode } from "react";
import { clampPercent, donutArcs, formatCount, type Entry } from "../lib/statsView";
import { StatIcon, type StatIconName } from "./StatIcons";

type Tone = "ok" | "warn" | "bad" | "accent" | "muted";

const toneVar = (tone: Tone): string => `var(--${tone === "muted" ? "faint" : tone})`;

/** Leading marker of a line: an icon in a tone, or a colour swatch. */
/** `color` (a CSS colour) ties an icon to the chart segment it stands for. */
export type Marker = { icon: StatIconName; tone?: Tone; color?: string } | { swatch: string; round?: boolean };

function MarkerView({ marker }: { marker: Marker }) {
  if ("swatch" in marker) {
    return (
      <span
        className={`stat-swatch${marker.round ? " stat-swatch--round" : ""}`}
        style={{ "--swatch": marker.swatch } as CSSProperties}
        aria-hidden="true"
      />
    );
  }
  return (
    <span className="stat-line__icon" style={{ color: marker.color ?? (marker.tone ? toneVar(marker.tone) : undefined) }}>
      <StatIcon name={marker.icon} />
    </span>
  );
}

/**
 * One figure on one line: marker, label (ellipsis if too long), value and unit kept together on the right.
 * `share` adds a faint percentage after the value.
 */
export function StatLine({
  marker,
  label,
  value,
  unit,
  share,
  title,
  strong,
}: {
  marker?: Marker;
  label: string;
  value: ReactNode;
  unit?: string;
  share?: number;
  title?: string;
  strong?: boolean;
}) {
  return (
    <div className={`stat-line${strong ? " stat-line--strong" : ""}`} title={title}>
      {marker ? <MarkerView marker={marker} /> : <span className="stat-line__icon" aria-hidden="true" />}
      <span className="stat-line__label">{label}</span>
      <span className="stat-line__value">
        {value}
        {unit && <span className="stat-line__unit">{unit}</span>}
        {share != null && <span className="stat-line__share">{share} %</span>}
      </span>
    </div>
  );
}

/** A key figure: big number, caption under it, optional icon (a line « icon · label · value » when narrow). */
export function StatTile({ icon, value, label, tone, title }: { icon?: StatIconName; value: ReactNode; label: string; tone?: Tone; title?: string }) {
  return (
    <div className="stat-tile" title={title}>
      {icon && (
        <span className="stat-tile__icon">
          <StatIcon name={icon} />
        </span>
      )}
      <span className="stat-tile__value" style={{ color: tone ? toneVar(tone) : undefined }}>
        {value}
      </span>
      <span className="stat-tile__label">{label}</span>
    </div>
  );
}

/** A 0–100 bar. `label` is read by assistive technologies with the value. */
export function ProgressBar({ value, label, tone = "ok", size = "m" }: { value: number; label: string; tone?: Tone; size?: "s" | "m" }) {
  const v = clampPercent(value);
  return (
    <div
      className={`stat-bar stat-bar--${size}`}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(v)}
    >
      <span className="stat-bar__fill" style={{ width: `${v}%`, background: toneVar(tone) }} />
    </div>
  );
}

/**
 * Proportions on one bar, each segment in its own colour; the rest of the track stays empty.
 * With `progress` the bar is announced as a progress bar at that value (the first segment is the progress).
 */
export function StackedBar({
  segments,
  label,
  progress,
}: {
  segments: { key: string; width: number; color: string; title?: string }[];
  label: string;
  progress?: number;
}) {
  const a11y =
    progress == null
      ? { role: "img", "aria-label": label }
      : { role: "progressbar", "aria-label": label, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": Math.round(clampPercent(progress)) };
  return (
    <div className="stat-bar stat-bar--m stat-bar--stacked" {...a11y}>
      {segments.map((s) => (
        <span key={s.key} className="stat-bar__seg" style={{ width: `${clampPercent(s.width)}%`, background: s.color }} title={s.title} />
      ))}
    </div>
  );
}

/**
 * Donut of a distribution, the total in its centre, legend lines beside it (or under it when the panel
 * is narrow). Each legend line reads « swatch · label · count · share ».
 */
export function Donut({
  data,
  color,
  label,
  centerLabel,
  itemLabel,
}: {
  data: Entry[];
  color: (key: string) => string;
  label: string;
  centerLabel: string;
  itemLabel: (key: string) => string;
}) {
  const total = data.reduce((n, e) => n + e.value, 0);
  const arcs = donutArcs(data);
  const description = `${label} : ${data.map((e) => `${itemLabel(e.key)} ${e.value}`).join(", ")}`;
  return (
    <div className="stat-donut">
      <figure className="stat-donut__chart" role="img" aria-label={description}>
        <svg viewBox="0 0 42 42" aria-hidden="true">
          <circle className="stat-donut__track" cx="21" cy="21" r="15.9155" />
          {arcs.map((a) => (
            <circle
              key={a.key}
              className="stat-donut__arc"
              cx="21"
              cy="21"
              r="15.9155"
              stroke={color(a.key)}
              strokeDasharray={`${a.length} ${100 - a.length}`}
              strokeDashoffset={25 - a.offset}
            />
          ))}
        </svg>
        <figcaption className="stat-donut__center">
          <span className="stat-donut__total">{formatCount(total)}</span>
          <span className="stat-donut__caption">{centerLabel}</span>
        </figcaption>
      </figure>
      <div className="stat-donut__legend">
        {data.map((e) => (
          <StatLine
            key={e.key}
            marker={{ swatch: color(e.key), round: true }}
            label={itemLabel(e.key)}
            value={formatCount(e.value)}
            share={total > 0 ? Math.round((e.value / total) * 100) : 0}
          />
        ))}
      </div>
    </div>
  );
}

/** A themed card of the panel: icon, title, optional figure on the right of the title. */
export function StatCard({
  icon,
  title,
  aside,
  children,
  id,
}: {
  icon: StatIconName;
  title: string;
  aside?: ReactNode;
  children: ReactNode;
  id?: string;
}) {
  const headingId = id ? `${id}-title` : undefined;
  return (
    <section className="stat-card" aria-labelledby={headingId}>
      <header className="stat-card__head">
        <span className="stat-card__icon">
          <StatIcon name={icon} />
        </span>
        <h3 className="stat-card__title" id={headingId}>
          {title}
        </h3>
        {aside != null && <span className="stat-card__aside">{aside}</span>}
      </header>
      {children}
    </section>
  );
}

/** Small caption heading inside a card. */
export function StatSubhead({ children }: { children: ReactNode }) {
  return <h4 className="stat-subhead">{children}</h4>;
}
