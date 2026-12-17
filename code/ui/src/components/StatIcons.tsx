/**
 * Line icons of the statistics panel: 16px grid, current colour, same stroke as the other inline icons
 * of the interface (no icon library for a handful of glyphs).
 */
import type { ReactNode } from "react";

export type StatIconName =
  | "check"
  | "cross"
  | "clock"
  | "minus"
  | "cube"
  | "ball"
  | "layers"
  | "tray"
  | "pin"
  | "link"
  | "mode"
  | "arm"
  | "angle"
  | "orientation"
  | "token"
  | "call"
  | "euro"
  | "energy"
  | "eye"
  | "plan"
  | "verify"
  | "size";

const PATHS: Record<StatIconName, ReactNode> = {
  check: <path d="M3.5 8.5l3 3 6-7" />,
  cross: <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />,
  clock: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 5v3.2l2 1.3" />
    </>
  ),
  minus: <path d="M4 8h8" />,
  cube: (
    <>
      <path d="M8 2.5l5 2.6v5.8L8 13.5l-5-2.6V5.1z" />
      <path d="M3 5.1l5 2.6 5-2.6M8 7.7v5.8" />
    </>
  ),
  ball: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M5.2 6.2a3.2 3.2 0 0 1 2.4-1.6" />
    </>
  ),
  layers: (
    <>
      <path d="M8 2.5l5.5 3-5.5 3-5.5-3z" />
      <path d="M2.5 8.5l5.5 3 5.5-3" />
    </>
  ),
  tray: (
    <>
      <rect x="2.5" y="5" width="11" height="6" rx="1.5" />
      <path d="M4.5 8h7" />
    </>
  ),
  pin: (
    <>
      <path d="M2.5 11.5h11" />
      <path d="M8 3v5.5M5.8 6.3L8 8.5l2.2-2.2" />
    </>
  ),
  link: (
    <>
      <path d="M6.5 9.5l3-3" />
      <path d="M7 4.8l1-1a2.5 2.5 0 0 1 3.5 3.5l-1 1M9 11.2l-1 1a2.5 2.5 0 0 1-3.5-3.5l1-1" />
    </>
  ),
  mode: (
    <>
      <rect x="2.5" y="3.5" width="11" height="8" rx="1.5" />
      <path d="M6 13.5h4" />
    </>
  ),
  arm: (
    <>
      <path d="M3 13.5h6" />
      <path d="M6 13.5V9l4-4 2.5 2" />
      <circle cx="6" cy="9" r="1.2" />
      <circle cx="10" cy="5" r="1.2" />
    </>
  ),
  angle: (
    <>
      <path d="M3 12.5h10M3 12.5L10 4" />
      <path d="M7.5 12.5a4.5 4.5 0 0 0-1.4-3.3" />
    </>
  ),
  orientation: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 2.5v2M8 11.5v2M2.5 8h2M11.5 8h2" />
      <path d="M8 6l1.2 2L8 10 6.8 8z" />
    </>
  ),
  token: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M6 6.5h4M8 6.5v4" />
    </>
  ),
  call: (
    <>
      <path d="M3 4.5h10v6H7.5L5 12.5v-2H3z" />
    </>
  ),
  euro: (
    <>
      <path d="M11.5 4.6A4 4 0 0 0 5 8a4 4 0 0 0 6.5 3.4" />
      <path d="M3.5 7h5M3.5 9h5" />
    </>
  ),
  energy: <path d="M9 2.5L4 9h4l-1 4.5L12 7H8z" />,
  eye: (
    <>
      <path d="M2 8s2.2-4 6-4 6 4 6 4-2.2 4-6 4-6-4-6-4z" />
      <circle cx="8" cy="8" r="1.7" />
    </>
  ),
  plan: <path d="M6 4.5h7M6 8h7M6 11.5h7M3 4.5h.5M3 8h.5M3 11.5h.5" />,
  verify: (
    <>
      <path d="M8 2.5l4.5 1.7v3.6c0 2.8-2 4.6-4.5 5.7-2.5-1.1-4.5-2.9-4.5-5.7V4.2z" />
      <path d="M6 8l1.5 1.5L10.2 6.7" />
    </>
  ),
  size: (
    <>
      <rect x="2.5" y="7" width="5" height="5" rx="1" />
      <rect x="8.5" y="3.5" width="5" height="8.5" rx="1" />
    </>
  ),
};

export function StatIcon({ name, className }: { name: StatIconName; className?: string }) {
  return (
    <svg
      className={className ?? "stat-icon"}
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  );
}
