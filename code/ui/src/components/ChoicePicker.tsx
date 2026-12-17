import { useState, type KeyboardEvent } from "react";
import { canConfirm, toggleChoice } from "../lib/selection";
import type { ChoiceOption, SelectionKind } from "../lib/types";

interface ChoicePickerProps {
  options: ChoiceOption[];
  /** single (radio) or multiple (checkbox) choice, decided by the agent; single when absent */
  kind?: SelectionKind;
  /** confirms the choice: real identifiers of the selected objects; absent once the question is no longer open */
  onConfirm?: (ids: string[]) => void;
  /** identifiers already confirmed for this question (read-only view) */
  confirmed?: string[];
}

const SINGLE: SelectionKind = { mode: "single", min: 1, max: 1, required: true };

/**
 * Selection cards of a clarification: one compact card per perceived object, with a round indicator.
 * Single choice behaves like radio buttons (a new card replaces the previous one), multiple choice like checkboxes.
 * Nothing is sent until « Confirmer la sélection », and only a valid choice can be confirmed.
 */
export function ChoicePicker({ options, kind = SINGLE, onConfirm, confirmed }: ChoicePickerProps) {
  const [selected, setSelected] = useState<string[]>([]);
  const open = Boolean(onConfirm) && !confirmed;
  const shown = confirmed ?? selected;
  const multiple = kind.mode === "multiple";
  const ok = canConfirm(selected, options, kind);
  const full = multiple && selected.length >= kind.max;

  function onKey(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    // arrow keys move between cards, like a radio group
    const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = e.currentTarget.parentElement?.children[(i + step + options.length) % options.length] as HTMLElement | undefined;
    next?.focus();
    if (!multiple && open) setSelected([options[(i + step + options.length) % options.length].id]);
  }

  const hint = !open
    ? confirmed
      ? `Sélection confirmée : ${confirmed.length} objet${confirmed.length > 1 ? "s" : ""}`
      : "Question fermée"
    : multiple
      ? `Sélectionnez ${kind.max < options.length ? `jusqu'à ${kind.max}` : "un ou plusieurs"} objets · ${selected.length} sélectionné${selected.length > 1 ? "s" : ""}`
      : "Sélectionnez un objet";

  return (
    <div className={`choices ${open ? "" : "choices--closed"}`}>
      <div
        className="choices__grid"
        role={multiple ? "group" : "radiogroup"}
        aria-label={multiple ? "Objets à utiliser (plusieurs possibles)" : "Objet à utiliser"}
      >
        {options.map((o, i) => {
          const on = shown.includes(o.id);
          const blocked = open && !on && full;
          return (
            <button
              key={o.id}
              type="button"
              role={multiple ? "checkbox" : "radio"}
              aria-checked={on}
              aria-disabled={!open || blocked}
              tabIndex={!multiple && open ? (on || (!selected.length && i === 0) ? 0 : -1) : 0}
              className={`choice ${on ? "choice--on" : ""} ${blocked ? "choice--blocked" : ""}`}
              onClick={() => open && !blocked && setSelected((cur) => toggleChoice(cur, o.id, kind))}
              onKeyDown={(e) => onKey(e, i)}
              title={o.id}
            >
              <ObjectIcon option={o} />
              <span className="choice__text">
                <span className="choice__name">{o.label}</span>
                {o.description && <span className="choice__desc">{o.description}</span>}
                <span className="choice__meta">
                  <span className="choice__id">{o.id}</span>
                  {o.xyz && (
                    <span className="choice__pos">
                      x {o.xyz[0].toFixed(2)} · y {o.xyz[1].toFixed(2)} m
                    </span>
                  )}
                </span>
              </span>
              <span className={`choice__dot choice__dot--${multiple ? "multi" : "single"}`} aria-hidden="true">
                {multiple && (
                  <svg width="9" height="9" viewBox="0 0 16 16" fill="none">
                    <path d="M3.5 8.5l3 3 6-7" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </span>
            </button>
          );
        })}
      </div>
      <div className="choices__foot">
        <span className="choices__hint" role="status">
          {hint}
        </span>
        {open && (
          <button type="button" className="choices__confirm" disabled={!ok} onClick={() => ok && onConfirm?.(selected)}>
            Confirmer la sélection
          </button>
        )}
      </div>
    </div>
  );
}

/** Small preview of the object: its colour and shape (cube, sphere, tray), as perceived. */
function ObjectIcon({ option }: { option: ChoiceOption }) {
  const color = option.color ? `var(--obj-${option.color}, var(--muted))` : "var(--muted)";
  return (
    <span className={`choice__icon choice__icon--${option.kind}`} aria-hidden="true">
      <svg width="18" height="18" viewBox="0 0 18 18">
        {option.kind === "boule" ? (
          <circle cx="9" cy="9" r={option.size === "petit" ? 5 : 7} fill={color} />
        ) : option.kind === "plateau" ? (
          <rect x="1.5" y="4.5" width="15" height="9" rx="2" fill="none" stroke={color} strokeWidth="2" />
        ) : (
          <rect
            x={option.size === "petit" ? 4.5 : 2}
            y={option.size === "petit" ? 4.5 : 2}
            width={option.size === "petit" ? 9 : 14}
            height={option.size === "petit" ? 9 : 14}
            rx="2.5"
            fill={color}
          />
        )}
      </svg>
    </span>
  );
}
