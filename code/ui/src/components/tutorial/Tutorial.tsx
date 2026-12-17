/**
 * Interactive tutorial: introduction, spotlight steps on the real interface, conclusion.
 *
 * - The spotlight follows the element's real position on every frame (layout change, resize, scroll, panel
 *   animation), through its `data-tour` anchor: no fixed coordinate.
 * - The bubble is placed next to the element, never over it when there is room (lib/tutorial.ts: placeBubble).
 * - Forward only: « Suivant » and a close button, no way back. Escape closes.
 * - The dimmed area ignores clicks (no accidental action), the highlighted element stays usable.
 * - Closing removes the overlay, the frame loop and the listeners: the dashboard is left as it was.
 *
 * The step content comes from ./steps.tsx; this component knows nothing about the features it presents.
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Logo } from "../../charte/Logo";
import {
  nextState,
  placeBubble,
  resolveStep,
  sameRect,
  spotlightRect,
  TOUR_START,
  type Rect,
  type Size,
  type StepDefinition,
  type TourState,
} from "../../lib/tutorial";
import { SettingsIcon } from "../SettingsModal";
import { StatIcon } from "../StatIcons";
import { TOUR_INTRO, TOUR_OUTRO, type StepContent } from "./steps";
import "../../styles/tutorial.css";

export type TourEnd = "finished" | "skipped" | "closed";

interface TutorialProps {
  steps: StepDefinition<StepContent>[];
  /** called once when the run ends: finished, skipped at the introduction, or closed along the way */
  onEnd: (how: TourEnd) => void;
}

const viewport = (): Size => ({ w: window.innerWidth, h: window.innerHeight });

function toRect(r: DOMRect): Rect {
  return { x: r.left, y: r.top, w: r.width, h: r.height };
}

export function Tutorial({ steps, onEnd }: TutorialProps) {
  const [state, setState] = useState<TourState>(TOUR_START);
  // « Étape 2 sur 5 »: steps already shown, plus the ones still available when this one was entered
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const stateRef = useRef(state);
  const ended = useRef(false);

  const end = useCallback(
    (how: TourEnd) => {
      if (ended.current) return;
      ended.current = true;
      stateRef.current = { ...stateRef.current, phase: "closed" };
      setState(stateRef.current);
      onEnd(how);
    },
    [onEnd],
  );

  // forward only: the next available step, resolved against the interface as it is now
  const next = useCallback(() => {
    const s = stateRef.current;
    const available = (i: number) => resolveStep(steps[i]) !== null;
    const n = nextState(s, steps.length, available);
    if (n.phase === "closed") return; // the conclusion's button ends the run through end()
    if (n.phase === "step") {
      let remaining = 0;
      for (let i = n.index + 1; i < steps.length; i++) if (available(i)) remaining++;
      setProgress((p) => ({ current: p.current + 1, total: p.current + 1 + remaining }));
    }
    stateRef.current = n;
    setState(n);
  }, [steps]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // a dialog of the dashboard (settings, camera) handles its own Escape first
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) {
        e.preventDefault();
        end(stateRef.current.phase === "intro" ? "skipped" : "closed");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [end]);

  if (state.phase === "closed") return null;

  return createPortal(
    <div className="tour" data-tour-phase={state.phase}>
      {state.phase === "intro" && <Intro onStart={next} onSkip={() => end("skipped")} />}
      {state.phase === "outro" && <Outro onFinish={() => end("finished")} />}
      {state.phase === "step" && (
        <Spotlight
          index={state.index}
          step={steps[state.index]}
          current={progress.current}
          total={progress.total}
          last={progress.current === progress.total}
          onNext={next}
          onClose={() => end("closed")}
        />
      )}
    </div>,
    document.body,
  );
}

/* ---------- introduction and conclusion: centred cards over a plain scrim ---------- */

function CloseButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button type="button" className="tour__close" onClick={onClick} aria-label={label} title="Fermer">
      <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    </button>
  );
}

function Intro({ onStart, onSkip }: { onStart: () => void; onSkip: () => void }) {
  const startRef = useRef<HTMLButtonElement>(null);
  useEffect(() => startRef.current?.focus(), []);
  return (
    <div className="tour__scrim">
      <section className="tour__card tour__card--center" role="dialog" aria-modal="true" aria-labelledby="tour-intro-title" aria-describedby="tour-intro-text">
        <CloseButton onClick={onSkip} label="Fermer le tutoriel" />
        <div className="tour__hero" aria-hidden="true">
          <span className="tour__hero-logo">
            <Logo size={34} />
          </span>
          <span className="tour__hero-icons">
            <TourIcon name="chat" />
            <TourIcon name="plan" />
            <TourIcon name="eye" />
            <TourIcon name="layers" />
            <TourIcon name="settings" />
          </span>
        </div>
        <p className="tour__kicker">Tutoriel</p>
        <h2 className="tour__title tour__title--big" id="tour-intro-title">
          {TOUR_INTRO.title}
        </h2>
        <p className="tour__text" id="tour-intro-text">
          {TOUR_INTRO.text}
        </p>
        <div className="tour__actions tour__actions--stack">
          <button type="button" className="tour__btn tour__btn--primary" ref={startRef} onClick={onStart}>
            {TOUR_INTRO.start}
            <Arrow />
          </button>
          <button type="button" className="tour__btn tour__btn--ghost" onClick={onSkip}>
            {TOUR_INTRO.skip}
          </button>
        </div>
      </section>
    </div>
  );
}

function Outro({ onFinish }: { onFinish: () => void }) {
  const finishRef = useRef<HTMLButtonElement>(null);
  useEffect(() => finishRef.current?.focus(), []);
  return (
    <div className="tour__scrim">
      <section className="tour__card tour__card--center tour__card--outro" role="dialog" aria-modal="true" aria-labelledby="tour-outro-title" aria-describedby="tour-outro-text">
        <CloseButton onClick={onFinish} label="Fermer le tutoriel" />
        <span className="tour__badge" aria-hidden="true">
          <svg width="26" height="26" viewBox="0 0 16 16" fill="none">
            <path className="tour__badge-tick" d="M3.5 8.5l3 3 6-7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
        <h2 className="tour__title tour__title--big" id="tour-outro-title">
          {TOUR_OUTRO.title}
        </h2>
        <p className="tour__text" id="tour-outro-text">
          {TOUR_OUTRO.text}
        </p>
        <div className="tour__actions tour__actions--stack">
          <button type="button" className="tour__btn tour__btn--primary" ref={finishRef} onClick={onFinish}>
            {TOUR_OUTRO.finish}
          </button>
        </div>
      </section>
    </div>
  );
}

/* ---------- one step: spotlight on the element, bubble next to it ---------- */

interface SpotlightProps {
  /** position of the step in the tour: the spotlight and the bubble move from one step to the next */
  index: number;
  step: StepDefinition<StepContent>;
  current: number;
  total: number;
  last: boolean;
  onNext: () => void;
  onClose: () => void;
}

function Spotlight({ index, step, current, total, last, onNext, onClose }: SpotlightProps) {
  const bubbleRef = useRef<HTMLElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const [frame, setFrame] = useState<{ spot: Rect; bubble: Size; view: Size } | null>(null);
  // the variant chosen when the step was entered: the content does not change under the reader's eyes
  const [entry, setEntry] = useState(() => ({ index, resolved: resolveStep(step) }));
  if (entry.index !== index) setEntry({ index, resolved: resolveStep(step) });
  const resolved = entry.index === index ? entry.resolved : null;

  // bring the element into view once, then follow it on every frame (cheap: one rect read, a state update only on change)
  useEffect(() => {
    if (!resolved) return;
    const el = resolved.element;
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight) el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    let raf = 0;
    let lastSpot: Rect | null = null;
    let lastBubble: Size | null = null;
    let lastView: Size | null = null;
    let target: Element = el;
    let adjusted = false;
    const tick = () => {
      // a re-render may replace the node: find the same anchor again
      if (!target.isConnected) {
        const again = resolveStep(step);
        if (again) target = again.element;
      }
      const view = viewport();
      const spot = spotlightRect(toRect(target.getBoundingClientRect()), view);
      const b = bubbleRef.current;
      // natural size of the bubble, even while its height is capped (only its body scrolls, header and footer stay)
      const body = b?.querySelector<HTMLElement>(".tour__body");
      const bubble = b ? { w: b.offsetWidth, h: b.offsetHeight + (body ? body.scrollHeight - body.clientHeight : 0) } : { w: 0, h: 0 };
      // no room around the element for the bubble: scroll it to the top of its area once, to free space below
      if (!adjusted && bubble.w > 0) {
        adjusted = true;
        if (placeBubble(spot, bubble, view).side === "over") target.scrollIntoView({ block: "start", behavior: "smooth" });
      }
      if (
        !sameRect(spot, lastSpot) ||
        !lastBubble || bubble.w !== lastBubble.w || bubble.h !== lastBubble.h ||
        !lastView || view.w !== lastView.w || view.h !== lastView.h
      ) {
        lastSpot = spot;
        lastBubble = bubble;
        lastView = view;
        setFrame({ spot, bubble, view });
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [resolved, step]);

  useEffect(() => {
    nextRef.current?.focus({ preventScroll: true });
  }, [index]);

  // the element disappeared between the check and the display: move on instead of pointing at nothing
  const missing = entry.index === index && !entry.resolved;
  useEffect(() => {
    if (missing) onNext();
  }, [missing, onNext]);
  if (!resolved) return null;

  const { content } = resolved;
  const spot = frame?.spot;
  const place = frame && frame.bubble.w > 0 ? placeBubble(frame.spot, frame.bubble, frame.view) : null;
  // the dimmed area catches clicks; the hole over the element lets them through
  const hole = spot
    ? {
        clipPath: `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${spot.x}px ${spot.y}px, ${spot.x}px ${spot.y + spot.h}px, ${spot.x + spot.w}px ${spot.y + spot.h}px, ${spot.x + spot.w}px ${spot.y}px, ${spot.x}px ${spot.y}px)`,
      }
    : undefined;

  return (
    <>
      <div className="tour__blocker" style={hole} aria-hidden="true" />
      {spot && (
        <div
          className="tour__spot"
          style={{ transform: `translate(${spot.x}px, ${spot.y}px)`, width: spot.w, height: spot.h }}
          aria-hidden="true"
        />
      )}
      <section
        ref={bubbleRef}
        className={`tour__card tour__bubble tour__bubble--${place?.side ?? "pending"}`}
        style={(place ? { transform: `translate(${place.x}px, ${place.y}px)`, maxHeight: place.maxH } : { visibility: "hidden" }) as CSSProperties}
        role="dialog"
        aria-modal="false"
        aria-labelledby={`tour-step-${step.id}`}
        aria-describedby={`tour-step-${step.id}-lead`}
      >
        <div className="tour__bubble-in" key={index}>
          <header className="tour__head">
            <span className="tour__icon" aria-hidden="true">
              <TourIcon name={content.icon} />
            </span>
            <span className="tour__count">
              Étape {current} sur {total}
            </span>
            <CloseButton onClick={onClose} label="Fermer le tutoriel" />
          </header>
          <div className="tour__body">
          <h2 className="tour__title" id={`tour-step-${step.id}`}>
            {content.title}
          </h2>
          <p className="tour__text" id={`tour-step-${step.id}-lead`}>
            {content.lead}
          </p>
          {content.preview === "execution" && <ExecutionPreview />}
          {content.how && content.how.length > 0 && (
            <ul className="tour__list">
              {content.how.map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
          )}
          {content.when && (
            <p className="tour__when">
              <StatIcon name="clock" className="tour__when-icon" />
              <span>{content.when}</span>
            </p>
          )}
          </div>
          <footer className="tour__foot">
            <span
              className="tour__progress"
              role="progressbar"
              aria-label="Progression du tutoriel"
              aria-valuemin={1}
              aria-valuemax={total}
              aria-valuenow={current}
            >
              {Array.from({ length: total }, (_, i) => (
                <span key={i} className={`tour__seg ${i < current ? "tour__seg--on" : ""}`} />
              ))}
            </span>
            <button type="button" className="tour__btn tour__btn--primary" ref={nextRef} onClick={onNext}>
              {last ? "Terminer le parcours" : "Suivant"}
              <Arrow />
            </button>
          </footer>
        </div>
      </section>
    </>
  );
}

/** Before the first instruction: what an answer of ClawBot looks like (illustration, not live data). */
function ExecutionPreview() {
  const rows = [
    { label: "Observer la scène", state: "done" },
    { label: "Saisir le cube rouge", state: "done" },
    { label: "Le déposer sur le plateau rouge", state: "doing" },
    { label: "Vérifier le résultat", state: "todo" },
  ];
  return (
    <figure className="tour__preview" aria-label="Exemple de plan d'action">
      <figcaption className="tour__preview-head">
        <span>Plan d'action</span>
        <span className="tour__preview-tag">Exemple</span>
      </figcaption>
      <ol>
        {rows.map((r) => (
          <li key={r.label} className={`tour__preview-row tour__preview-row--${r.state}`}>
            <span className="tour__preview-mark" aria-hidden="true">
              {r.state === "done" && (
                <svg width="9" height="9" viewBox="0 0 16 16" fill="none">
                  <path d="M3.5 8.5l3 3 6-7" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
            </span>
            {r.label}
          </li>
        ))}
      </ol>
    </figure>
  );
}

function Arrow() {
  return (
    <svg className="tour__arrow" width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3 8h9.5M8.5 4l4 4-4 4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function TourIcon({ name }: { name: StepContent["icon"] }) {
  if (name === "settings") return <SettingsIcon />;
  if (name === "chat")
    return (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M3.5 3h9a1.5 1.5 0 0 1 1.5 1.5v5a1.5 1.5 0 0 1-1.5 1.5H7.5L4.5 13.5V11h-1A1.5 1.5 0 0 1 2 9.5v-5A1.5 1.5 0 0 1 3.5 3Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
        <path d="M5.5 6h5M5.5 8h3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  if (name === "dashboard")
    return (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <rect x="2" y="2.5" width="12" height="11" rx="2" stroke="currentColor" strokeWidth="1.4" />
        <path d="M2 5.5h12M9.5 5.5v8" stroke="currentColor" strokeWidth="1.4" />
      </svg>
    );
  return <StatIcon name={name} className="tour__staticon" />;
}
