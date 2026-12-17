import { type KeyboardEvent as ReactKeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { Logo } from "../charte/Logo";
import { joinTranscript } from "../lib/audio";
import { SELECTION_MODES, type SelectionMode } from "../lib/selection";
import { tokenRecap } from "../lib/telemetry";
import { EVENTS, type ChatMessage, type PlanStep } from "../lib/types";
import { dictationSupported, useDictation } from "../lib/useDictation";

interface ChatPanelProps {
  messages: ChatMessage[];
  busy: boolean;
  online: boolean;
  onSend: (text: string) => void;
  /** example instructions shown on the welcome screen (click to edit) */
  suggestions?: string[];
  /** the agent server can transcribe speech (GET /health): shows the microphone button */
  dictation?: boolean;
  /** how the agent resolves an instruction that matches several objects */
  selectionMode: SelectionMode;
  onSelectionModeChange: (mode: SelectionMode) => void;
}

function formatElapsed(seconds: number): string {
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** The conversation thread: the main piece, modern assistant style. */
export function ChatPanel({
  messages,
  busy,
  online,
  onSend,
  suggestions = [],
  dictation = false,
  selectionMode,
  onSelectionModeChange,
}: ChatPanelProps) {
  const [draft, setDraft] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // dictated text is appended to the draft, never sent directly: the operator reviews and edits it first
  const insertTranscript = useCallback((text: string) => {
    setDraft((d) => joinTranscript(d, text));
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  }, []);
  const mic = useDictation({ onText: insertTranscript });
  const { cancel: cancelDictation, clearError: clearDictationError } = mic;
  const showMic = dictation && dictationSupported();
  const recording = mic.state === "recording";
  const transcribing = mic.state === "transcribing";

  // Escape drops a recording in progress without transcribing it
  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") cancelDictation();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [recording, cancelDictation]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages, busy]);

  // the textarea grows with the text (never because of the placeholder)
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = draft ? `${Math.min(el.scrollHeight, 160)}px` : "";
  }, [draft]);

  function submit() {
    const text = draft.trim();
    if (!text || !online) return; // while the agent works, new orders are queued by the server
    onSend(text);
    setDraft("");
  }

  return (
    <div className="chatcol">
      <div className="chat__scroll" ref={scrollRef}>
        <div className="chat__inner">
          {/* always the head of the thread: scrolling back up finds the banner and its examples */}
          <div className={`welcome ${messages.length ? "welcome--top" : ""}`}>
            <Logo size={40} />
            <h1>Que doit faire le bras ?</h1>
            <p>
              Décrivez la tâche en français. L'agent observe la scène par les caméras,
              planifie, agit et vérifie son résultat, en expliquant son raisonnement.
            </p>
            {suggestions.length > 0 && (
              <div className="suggestions">
                {suggestions.map((s) => (
                  <button
                    key={s}
                    className="suggestion"
                    onClick={() => {
                      setDraft(s);
                      inputRef.current?.focus();
                    }}
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>


          {messages.map((m) =>
            m.role === "user" ? (
              <div className="msg msg--user" key={m.id}>
                <div className="msg__user">{m.text}</div>
              </div>
            ) : (
              <AgentMessage
                key={m.id}
                message={m}
                // only the latest question can still be answered
                onChoose={m === messages[messages.length - 1] && online ? onSend : undefined}
              />
            ),
          )}

          {busy && !messages.some((m) => m.live) && (
            <div className="msg">
              <div className="msg__agent">
                <Logo size={24} />
                <div className="msg__body">
                  <div className="msg__note">L'agent observe la scène…</div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="composer">
        <div className="composer__box">
          <div className="composer__inner">
            <textarea
              ref={inputRef}
              rows={1}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                clearDictationError();
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
              placeholder={
                !online
                  ? "Renseignez l'adresse de la sandbox…"
                  : recording
                    ? "Je vous écoute…"
                    : transcribing
                      ? "Transcription en cours…"
                      : busy
                        ? "L'agent travaille : un nouvel ordre attendra son tour…"
                        : "Donnez un ordre au bras…"
              }
              disabled={!online}
              aria-label="Consigne pour l'agent"
            />
            {showMic && (
              <>
                {recording && (
                  <span className="mic__timer" aria-hidden="true">
                    {formatElapsed(mic.elapsed)}
                  </span>
                )}
                <button
                  type="button"
                  className={`mic mic--${mic.state}`}
                  onClick={() => (recording ? mic.stop() : mic.start())}
                  disabled={!online || transcribing || mic.state === "requesting"}
                  aria-pressed={recording}
                  aria-busy={transcribing}
                  aria-label={
                    recording ? "Arrêter la dictée" : transcribing ? "Transcription en cours" : "Dicter un message"
                  }
                  title={
                    recording
                      ? "Arrêter et transcrire (Échap pour annuler)"
                      : transcribing
                        ? "Transcription en cours…"
                        : "Dicter un message"
                  }
                >
                  {transcribing ? (
                    <span className="mic__spinner" aria-hidden="true" />
                  ) : recording ? (
                    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                      <rect x="1.5" y="1.5" width="9" height="9" rx="2" fill="currentColor" />
                    </svg>
                  ) : (
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <rect x="5.5" y="1.75" width="5" height="8" rx="2.5" stroke="currentColor" strokeWidth="1.5" />
                      <path d="M3.25 7.5a4.75 4.75 0 0 0 9.5 0M8 12.25v2" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                    </svg>
                  )}
                </button>
              </>
            )}
            <button
              className="send"
              onClick={submit}
              disabled={!draft.trim() || !online}
              aria-label="Envoyer"
              title="Envoyer"
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M8 13V3M8 3L3.5 7.5M8 3l4.5 4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
          <div className="composer__footer">
            <SelectionModePicker value={selectionMode} onChange={onSelectionModeChange} />
            {mic.error ? (
              <p className="hint hint--error" role="alert">
                {mic.error}
              </p>
            ) : (
              <p className="hint" role="status">
                {recording
                  ? "Enregistrement… cliquez sur ■ pour transcrire, Échap pour annuler"
                  : transcribing
                    ? "Transcription de votre message…"
                    : "Entrée pour envoyer · Maj+Entrée pour aller à la ligne"}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Compact two-option switch under the input: how the agent picks among several matching objects. */
function SelectionModePicker({ value, onChange }: { value: SelectionMode; onChange: (mode: SelectionMode) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = SELECTION_MODES.find((m) => m.id === value) ?? SELECTION_MODES[0];
  // radio group keyboard pattern: arrows move the choice (and the focus), Tab leaves the group
  function onKeyDown(e: ReactKeyboardEvent, i: number) {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + SELECTION_MODES.length) % SELECTION_MODES.length;
    onChange(SELECTION_MODES[next].id);
    refs.current[next]?.focus();
  }
  return (
    <div className="modepick">
      <span className="modepick__label" id="modepick-label">
        Choix de l'objet
      </span>
      <div
        className="modepick__group"
        role="radiogroup"
        aria-labelledby="modepick-label"
        aria-describedby="modepick-help"
      >
        {SELECTION_MODES.map((m, i) => {
          const on = m.id === value;
          return (
            <button
              key={m.id}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={on ? 0 : -1}
              className={`modepick__opt ${on ? "modepick__opt--on" : ""} modepick__opt--${m.id}`}
              onClick={() => onChange(m.id)}
              onKeyDown={(e) => onKeyDown(e, i)}
              title={m.help}
            >
              {m.id === "bypass" && (
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="M9 1.5 3.5 9H8l-1 5.5L12.5 7H8l1-5.5Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
                </svg>
              )}
              <span className="modepick__long">{m.label}</span>
              <span className="modepick__short">{m.short}</span>
            </button>
          );
        })}
      </div>
      <span id="modepick-help" className="sr-only">
        {current.help}
      </span>
    </div>
  );
}

const STEP_STATE: Record<PlanStep["state"], string> = {
  todo: "à faire",
  doing: "en cours",
  done: "fait",
  failed: "échec",
  skipped: "abandonné",
};

/** The agent's action plan for this mission: each step ticked as the arm goes, with the share done. */
function ActionPlan({ steps }: { steps: PlanStep[] }) {
  const done = steps.filter((s) => s.state === "done").length;
  const pct = Math.round((100 * done) / steps.length);
  return (
    <section className="plan" aria-label="Plan d'action">
      <div className="plan__head">
        <span>Plan d'action</span>
        <span className="plan__count">
          {done}/{steps.length}
        </span>
      </div>
      <ol className="plan__list">
        {steps.map((s, i) => (
          <li key={i} className={`plan__step plan__step--${s.state}`} aria-current={s.state === "doing" ? "step" : undefined}>
            <span className="plan__mark" aria-hidden="true">
              {s.state === "done" ? "✓" : s.state === "failed" ? "✕" : s.state === "skipped" ? "–" : ""}
            </span>
            <span className="plan__label">{s.label}</span>
            <span className="sr-only"> ({STEP_STATE[s.state]})</span>
          </li>
        ))}
      </ol>
      <div className="plan__bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Avancement">
        <span style={{ width: `${pct}%` }} />
      </div>
    </section>
  );
}

function AgentMessage({ message, onChoose }: { message: ChatMessage; onChoose?: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const log = message.log ?? [];
  // the reasoning is the explanation itself: always shown, as it arrives;
  // perception, commands and checks stay one click away
  const reasoning = log.filter((e) => e.event === "reasoning");
  const technical = log.filter((e) => e.event !== "reasoning" && e.event !== "steps");
  const plan = log.findLast((e) => e.event === "steps")?.steps;
  const last = log[log.length - 1];
  const textClass = message.kind ? `msg__text msg__text--${message.kind}` : "msg__text";

  return (
    <div className="msg" title={tokenRecap(log)}>
      <div className="msg__agent">
        <Logo size={24} />
        <div className="msg__body">
          {plan && plan.length > 0 && <ActionPlan steps={plan} />}

          {reasoning.length > 0 && (
            <ol className="thoughts" aria-live="polite">
              {reasoning.map((e, i) => (
                <li
                  key={i}
                  className={`thought ${message.live && i === reasoning.length - 1 ? "thought--current" : ""}`}
                >
                  {e.detail}
                </li>
              ))}
            </ol>
          )}

          {message.live ? (
            <div className="msg__note msg__note--live">
              {last ? `${EVENTS[last.event] ?? last.event} : ${last.detail}` : "L'agent observe la scène…"}
            </div>
          ) : (
            <div className={textClass}>{message.text}</div>
          )}

          {onChoose && message.choices && message.choices.length > 0 && (
            <div className="suggestions suggestions--choices" role="group" aria-label="Préciser l'objet">
              {message.choices.map((c) => (
                <button key={c} className="suggestion" onClick={() => onChoose(c)}>
                  {c}
                </button>
              ))}
            </div>
          )}

          {technical.length > 0 && (
            <div className="reasoning">
              <button
                className="reasoning__toggle"
                onClick={() => setOpen((v) => !v)}
                aria-expanded={open}
              >
                {open ? "Masquer le journal" : `Voir le journal détaillé (${technical.length} étapes)`}
              </button>
              {open && (
                <div className="steps">
                  {technical.map((e, i) => (
                    <div className="step" key={i}>
                      <span className="step__label">{EVENTS[e.event] ?? e.event} : </span>
                      <span className="step__text">{e.detail}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
