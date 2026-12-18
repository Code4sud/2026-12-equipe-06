/**
 * Interactive tutorial: introduction, spotlight steps on the real interface, conclusion.
 *
 * - The spotlight follows the element's real position on every frame (layout change, resize, scroll, panel
 *   animation), through its `data-tour` anchor: no fixed coordinate.
 * - The bubble is placed next to the element, never over it when there is room (lib/tutorial.ts: placeBubble).
 * - Forward only: « Suivant » and a close button, no way back. Escape closes.
 * - The dimmed area ignores clicks (no accidental action), the highlighted element stays usable.
 * - Closing removes the overlay, the frame loop and the listeners: the dashboard is left as it was, and a window
 *   the tutorial opened is closed again.
 * - Windows (documentation, settings): the tutorial opens them for real by clicking their own button, and is
 *   rendered inside the open `<dialog>` so it stays above it and usable (a modal dialog makes the rest of the
 *   page inert). A window closed by the user (✕, Escape, click beside) ends its part: the tour carries on after it.
 *
 * The step content comes from ./steps.tsx; this component knows nothing about the features it presents.
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Logo } from "../../charte/Logo";
import {
  isShown,
  nextState,
  openScene,
  placeBubble,
  resolveStep,
  sameRect,
  sceneChange,
  sceneDialog,
  sceneIsOpen,
  spotlightRect,
  stepReachable,
  TOUR_START,
  tourTarget,
  type Rect,
  type Size,
  type StepDefinition,
  type TourState,
} from "../../lib/tutorial";
import { SettingsIcon } from "../SettingsModal";
import { StatIcon } from "../StatIcons";
import { TOUR_INTRO, TOUR_OUTRO, type StepContent, type TourIconName } from "./steps";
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

/** How long a step waits for its element to appear (a window opening, a panel rendering) before it is skipped. */
const APPEAR_TIMEOUT = 1500;
/** Frames an element may stay hidden during a step (a layout change) before the tour moves on. */
const LOST_FRAMES = 20;

const topDialog = () => {
  const open = document.querySelectorAll<HTMLDialogElement>("dialog[open]");
  return open.length ? open[open.length - 1] : null;
};

/**
 * The dashboard window open now, if any. A modal `<dialog>` sits in the top layer and makes the rest of the page
 * inert: the tutorial is rendered inside it to stay visible and clickable.
 */
function useTopDialog(): HTMLDialogElement | null {
  const [top, setTop] = useState<HTMLDialogElement | null>(topDialog);
  useEffect(() => {
    const update = () => setTop(topDialog());
    const observer = new MutationObserver(update);
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });
    update();
    return () => observer.disconnect();
  }, []);
  return top;
}

/** Opens a window the way the user would: a click on its own button (the existing mechanism does the rest). */
function clickAnchor(id: string) {
  const el = document.querySelector<HTMLElement>(tourTarget(id));
  if (isShown(el)) el.click();
}

export function Tutorial({ steps, onEnd }: TutorialProps) {
  const [state, setState] = useState<TourState>(TOUR_START);
  // « Étape 2 sur 5 »: steps already shown, plus the ones still available when this one was entered
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const stateRef = useRef(state);
  const ended = useRef(false);
  // windows the user closed during the run: the rest of their part is skipped, the tour goes on after it
  const dismissed = useRef(new Set<string>());
  // the window of the current step has been seen open (so a closed window means the user closed it)
  const seenOpen = useRef<string | null>(null);
  const container = useTopDialog();

  const closeWindows = useCallback(() => {
    const open = openScene(steps);
    if (open) sceneDialog(open)?.close();
  }, [steps]);

  const end = useCallback(
    (how: TourEnd) => {
      if (ended.current) return;
      ended.current = true;
      stateRef.current = { ...stateRef.current, phase: "closed" };
      setState(stateRef.current);
      // a window opened along the tour is closed with it: the dashboard is left as it was
      closeWindows();
      onEnd(how);
    },
    [onEnd, closeWindows],
  );

  // forward only: the next available step, resolved against the interface as it is now
  const next = useCallback(() => {
    const s = stateRef.current;
    const open = openScene(steps);
    const reach = { dismissed: dismissed.current, open: open?.id ?? null };
    const available = (i: number) => stepReachable(steps[i], reach);
    const n = nextState(s, steps.length, available);
    if (n.phase === "closed") return; // the conclusion's button ends the run through end()
    // leave the window of the previous step, open the one of the next step (through its own button)
    const change = sceneChange(open, n.phase === "step" ? steps[n.index].scene : undefined);
    if (change.close) sceneDialog(change.close)?.close();
    if (change.open) clickAnchor(change.open.opener);
    if (n.phase === "step") {
      let remaining = 0;
      // a step of a window that is not open yet counts when its button is on screen (see stepReachable)
      for (let i = n.index + 1; i < steps.length; i++) if (available(i)) remaining++;
      setProgress((p) => ({ current: p.current + 1, total: p.current + 1 + remaining }));
    }
    seenOpen.current = null;
    stateRef.current = n;
    setState(n);
  }, [steps]);

  // the step on screen could not be shown (its element never appeared or went away): move on from it, once
  const skipFrom = useCallback(
    (index: number) => {
      const s = stateRef.current;
      if (s.phase !== "step" || s.index !== index) return;
      const scene = steps[index].scene;
      // a window whose content does not show: its other steps would not either
      if (scene && !sceneIsOpen(scene)) dismissed.current.add(scene.id);
      next();
    },
    [steps, next],
  );

  // the user leaves a window part: « Passer cette visite » on the step that presents its button
  const skipScene = useCallback(() => {
    const s = stateRef.current;
    const opens = s.phase === "step" ? steps[s.index].opens : undefined;
    if (opens) dismissed.current.add(opens.id);
    next();
  }, [steps, next]);

  // windows opened or closed by the user while a step is on screen
  useEffect(() => {
    if (state.phase !== "step") return;
    const step = steps[state.index];
    // the user clicked the highlighted button: same as « Suivant », the window is already open
    if (step.opens && sceneIsOpen(step.opens) && !dismissed.current.has(step.opens.id)) {
      next();
      return;
    }
    if (!step.scene) return;
    if (sceneIsOpen(step.scene)) seenOpen.current = step.scene.id;
    else if (seenOpen.current === step.scene.id) {
      // closed with ✕, Escape or a click beside: the rest of this window is skipped, the tour goes on
      dismissed.current.add(step.scene.id);
      next();
    }
  }, [state, container, steps, next]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // a dialog of the dashboard (settings, documentation, camera) handles its own Escape first
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) {
        e.preventDefault();
        end(stateRef.current.phase === "intro" ? "skipped" : "closed");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [end]);

  if (state.phase === "closed") return null;

  const step = state.phase === "step" ? steps[state.index] : null;
  return createPortal(
    <div className="tour" data-tour-phase={state.phase}>
      {state.phase === "intro" && <Intro onStart={next} onSkip={() => end("skipped")} />}
      {state.phase === "outro" && <Outro onFinish={() => end("finished")} />}
      {step && (
        <Spotlight
          index={state.index}
          step={step}
          current={progress.current}
          total={progress.total}
          last={progress.current === progress.total}
          onNext={next}
          onSkip={step.opens ? skipScene : undefined}
          onMissing={skipFrom}
          onClose={() => end("closed")}
        />
      )}
    </div>,
    // above the open window, inside it: a modal dialog makes everything outside it inert
    container ?? document.body,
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
            <TourIcon name="doc" />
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
        <ul className="tour__tips">
          {TOUR_OUTRO.tips.map((tip) => (
            <li key={tip.label}>
              <b>{tip.label}</b> : {tip.text}
            </li>
          ))}
        </ul>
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
  /** skips the window this step presents (« Passer cette visite ») */
  onSkip?: () => void;
  /** the element did not appear in time, or went away: the tour moves on from this step */
  onMissing: (index: number) => void;
  onClose: () => void;
}

function Spotlight({ index, step, current, total, last, onNext, onSkip, onMissing, onClose }: SpotlightProps) {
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
    let lost = 0;
    const tick = () => {
      // a re-render may replace the node, a layout change may hide it: find the same anchor again
      if (!isShown(target)) {
        const again = resolveStep(step);
        if (again) {
          target = again.element;
          lost = 0;
        } else if (++lost > LOST_FRAMES) {
          // the section went away (layout changed, window closed): never point at nothing, move on
          onMissing(index);
          return;
        } else {
          raf = requestAnimationFrame(tick);
          return;
        }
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
  }, [resolved, step, index, onMissing]);

  useEffect(() => {
    nextRef.current?.focus({ preventScroll: true });
  }, [index]);

  // the element is not there yet (a window opening, a panel rendering): look again on each frame for a moment,
  // then move on instead of pointing at nothing
  const waiting = entry.index === index && !entry.resolved;
  useEffect(() => {
    if (!waiting) return;
    const started = performance.now();
    let raf = 0;
    const look = () => {
      const found = resolveStep(step);
      if (found) setEntry({ index, resolved: found });
      else if (performance.now() - started > APPEAR_TIMEOUT) onMissing(index);
      else raf = requestAnimationFrame(look);
    };
    raf = requestAnimationFrame(look);
    return () => cancelAnimationFrame(raf);
  }, [waiting, step, index, onMissing]);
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
            {content.where && <p className="tour__where">{content.where}</p>}
            <h2 className="tour__title" id={`tour-step-${step.id}`}>
              {content.title}
            </h2>
            <p className="tour__text" id={`tour-step-${step.id}-lead`}>
              {content.lead}
            </p>
            {content.preview === "execution" && <ExecutionPreview />}
            {content.how && content.how.length > 0 && (content.numbered ? (
              <ol className="tour__list tour__list--steps">
                {content.how.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ol>
            ) : (
              <ul className="tour__list">
                {content.how.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            ))}
            {content.example && (
              <p className="tour__example">
                <span className="tour__example-tag">Exemple</span>
                <span>{content.example}</span>
              </p>
            )}
            {content.ask && content.ask.length > 0 && (
              <div className="tour__ask">
                <span className="tour__ask-head">
                  <TourIcon name="chat" />
                  Ou demandez à ClawBot
                </span>
                <span className="tour__ask-list">
                  {content.ask.map((text) => (
                    <q key={text} className="tour__ask-item">
                      {text}
                    </q>
                  ))}
                </span>
              </div>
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
              {content.action ?? (last ? "Terminer le parcours" : "Suivant")}
              <Arrow />
            </button>
          </footer>
          {onSkip && content.skip && (
            <button type="button" className="tour__btn tour__btn--ghost tour__skip" onClick={onSkip}>
              {content.skip}
            </button>
          )}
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

function TourIcon({ name }: { name: TourIconName }) {
  if (name === "settings") return <SettingsIcon />;
  if (name === "doc")
    return (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.4" />
        <path d="M6.3 6.2a1.8 1.8 0 1 1 2.5 1.7c-.5.2-.8.6-.8 1.1v.4M8 11.4v.1" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  if (name === "mic")
    return (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <rect x="5.5" y="1.75" width="5" height="8" rx="2.5" stroke="currentColor" strokeWidth="1.4" />
        <path d="M3.25 7.5a4.75 4.75 0 0 0 9.5 0M8 12.25v2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  if (name === "replay")
    return (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M2.75 8a5.25 5.25 0 1 0 1.6-3.77M2.75 2.5v2.75H5.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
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
