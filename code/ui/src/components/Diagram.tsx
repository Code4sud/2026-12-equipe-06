import { useId } from "react";

export interface DiagramNode {
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  /** lignes secondaires, sous le titre */
  lines?: string[];
  /** accent = élément central, warn = sortie à surveiller, zone = cadre de groupe */
  tone?: "accent" | "warn" | "zone";
  /** rend le bloc cliquable */
  onClick?: () => void;
}

export interface DiagramEdge {
  /** tracé SVG (attribut d) */
  d: string;
  label?: { x: number; y: number; text: string; anchor?: "start" | "middle" | "end" };
  dashed?: boolean;
  /** flèche aux deux bouts */
  both?: boolean;
}

interface DiagramProps {
  /** description lue par les lecteurs d'écran */
  label: string;
  width: number;
  height: number;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
}

const LINE = 17;

/** Schéma blocs + flèches en SVG, sans dépendance, aux couleurs du thème. */
export function Diagram({ label, width, height, nodes, edges }: DiagramProps) {
  const arrow = `arrow-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;

  return (
    <div className="dia" tabIndex={0} role="group" aria-label={label}>
      <svg viewBox={`0 0 ${width} ${height}`} style={{ maxWidth: width }}>
        <defs>
          <marker id={arrow} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M1 1l6 3-6 3" className="dia__head" />
          </marker>
        </defs>

        {nodes.map((n) => {
          const lines = n.lines ?? [];
          const zone = n.tone === "zone";
          const cx = n.x + n.w / 2;
          const first = zone ? n.y + 24 : n.y + n.h / 2 - (lines.length * LINE) / 2 + 5;
          return (
            <g
              key={n.title}
              className={`dia__node ${n.tone ? `dia__node--${n.tone}` : ""} ${n.onClick ? "dia__node--link" : ""}`}
              onClick={n.onClick}
              onKeyDown={(e) => {
                if (n.onClick && (e.key === "Enter" || e.key === " ")) {
                  e.preventDefault();
                  n.onClick();
                }
              }}
              role={n.onClick ? "button" : undefined}
              tabIndex={n.onClick ? 0 : undefined}
              aria-label={n.onClick ? `${n.title} : ouvrir l'onglet` : undefined}
            >
              <rect x={n.x} y={n.y} width={n.w} height={n.h} rx={14} />
              <text x={cx} y={first} className="dia__title">{n.title}</text>
              {lines.map((line, i) => (
                <text key={line} x={cx} y={first + LINE * (i + 1)} className="dia__line">{line}</text>
              ))}
            </g>
          );
        })}

        {edges.map((e) => (
          <g key={e.d}>
            <path
              d={e.d}
              className={`dia__edge ${e.dashed ? "dia__edge--dashed" : ""}`}
              markerEnd={`url(#${arrow})`}
              markerStart={e.both ? `url(#${arrow})` : undefined}
            />
            {e.label && (
              <text x={e.label.x} y={e.label.y} textAnchor={e.label.anchor ?? "middle"} className="dia__label">
                {e.label.text}
              </text>
            )}
          </g>
        ))}
      </svg>
    </div>
  );
}
