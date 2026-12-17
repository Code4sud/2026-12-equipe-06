import { useCallback, useEffect, useRef, useState } from "react";
import { Logo } from "../charte/Logo";
import { joinTranscript } from "../lib/audio";
import { tokenRecap } from "../lib/telemetry";
import { EVENTS, type ChatMessage } from "../lib/types";
import { ActionPlan } from "./ActionPlan";
import { ChoicePicker } from "./ChoicePicker";
import { DICTATION_UI_ENABLED, dictationSupported, useDictation } from "../lib/useDictation";

interface ChatPanelProps {
  messages: ChatMessage[];
  busy: boolean;
  online: boolean;
  onSend: (text: string) => void;
  /** answer to selection cards: the message they belong to and the real identifiers chosen */
  onSelect: (messageId: number, ids: string[]) => void;
  /** example instructions shown on the welcome screen (click to edit) */
  suggestions?: string[];
  /** the agent server can transcribe speech (GET /health): shows the microphone button */
  dictation?: boolean;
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
  onSelect,
  suggestions = [],
  dictation = false,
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
  const showMic = DICTATION_UI_ENABLED && dictation && dictationSupported();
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
                onSelect={m === messages[messages.length - 1] && online ? (ids) => onSelect(m.id, ids) : undefined}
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
                  ? "Hors ligne : vérifiez l'adresse de la sandbox dans les paramètres…"
                  : recording
                    ? "Je vous écoute…"
                    : transcribing
                      ? "Transcription en cours…"
                      : busy
                        ? "L'agent travaille : un nouvel ordre attendra son tour…"
                        : "Demandez à ClawBot…"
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
  );
}

function AgentMessage({
  message,
  onChoose,
  onSelect,
}: {
  message: ChatMessage;
  onChoose?: (text: string) => void;
  onSelect?: (ids: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const log = message.log ?? [];
  // the reasoning is the explanation itself: always shown, as it arrives;
  // perception, commands and checks stay one click away
  const reasoning = log.filter((e) => e.event === "reasoning");
  const technical = log.filter((e) => e.event !== "reasoning" && e.event !== "steps");
  const plan = log.findLast((e) => e.event === "steps")?.steps;
  const last = log[log.length - 1];
  // what the agent is doing right now, from its latest journal entry: shown under the running step
  const current = message.live ? log.findLast((e) => e.event !== "steps") : undefined;
  const textClass = message.kind ? `msg__text msg__text--${message.kind}` : "msg__text";

  return (
    <div className="msg" title={tokenRecap(log)}>
      <div className="msg__agent">
        <Logo size={24} />
        <div className="msg__body">
          {plan && plan.length > 0 && (
            <ActionPlan steps={plan} live={Boolean(message.live)} activity={current?.detail} />
          )}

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
            // a running plan step already shows the current activity: no second live line
            plan?.some((s) => s.state === "doing") ? null : (
            <div className="msg__note msg__note--live">
              {last ? `${EVENTS[last.event] ?? last.event} : ${last.detail}` : "L'agent observe la scène…"}
            </div>
            )
          ) : (
            <div className={textClass}>{message.text}</div>
          )}

          {message.options && message.options.length > 0 ? (
            <ChoicePicker
              options={message.options}
              kind={message.selection}
              onConfirm={onSelect}
              confirmed={message.selected}
            />
          ) : onChoose && message.choices && message.choices.length > 0 && (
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
