import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Logo } from "../charte/Logo";
import { joinTranscript } from "../lib/audio";
import { STATUS_LABEL } from "../lib/execution";
import {
  caretOnFirstLine,
  caretOnLastLine,
  historyDown,
  historyUp,
  IDLE_NAV,
  loadHistory,
  pushHistory,
  saveHistory,
  type HistoryNav,
} from "../lib/history";
import { EVENTS, type ChatMessage } from "../lib/types";
import { ActionPlan } from "./ActionPlan";
import { ChoicePicker } from "./ChoicePicker";
import { DICTATION_UI_ENABLED, dictationSupported, useDictation } from "../lib/useDictation";
import { ResponseMetaBar } from "./ResponseMeta";

interface ChatPanelProps {
  messages: ChatMessage[];
  busy: boolean;
  online: boolean;
  /** the sandbox link is being checked (new address, first poll): the composer waits for the answer */
  checking?: boolean;
  onSend: (text: string) => void;
  /** answer to selection cards: the message they belong to and the real identifiers chosen */
  onSelect: (messageId: number, ids: string[]) => void;
  /** example instructions shown on the welcome screen (click to edit) */
  suggestions?: string[];
  /** the agent server can transcribe speech (GET /health): shows the microphone button */
  dictation?: boolean;
  /** a command of this window is queued or running: the stop button is shown */
  stoppable?: boolean;
  /** a stop was asked for and is not confirmed yet */
  stopping?: boolean;
  onStop?: () => void;
  /** answer on a confirmation card (new sandbox address asked from ClawBot) */
  onConfirm?: (messageId: number, decision: "confirm" | "cancel") => void;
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
  checking = false,
  onSend,
  onSelect,
  suggestions = [],
  dictation = false,
  stoppable = false,
  stopping = false,
  onStop,
  onConfirm,
}: ChatPanelProps) {
  const [draft, setDraft] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // instructions already sent, recalled with ↑ / ↓ like a terminal (lib/history.ts)
  const [history, setHistory] = useState<string[]>(() => loadHistory());
  const navRef = useRef<HistoryNav>(IDLE_NAV);

  // a recalled command is edited in place: the caret goes to its end, the next ↑ / ↓ continue from there
  const recall = useCallback((text: string) => {
    setDraft(text);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (el) el.setSelectionRange(el.value.length, el.value.length);
    });
  }, []);

  /** ↑ / ↓ in the input: true when the key went to the history (its default caret move is then cancelled). */
  function browseHistory(e: ReactKeyboardEvent<HTMLTextAreaElement>): boolean {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return false;
    // Shift (selection), Alt, Ctrl and Cmd keep their usual text meaning; an IME composition owns the arrows
    if (e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || e.nativeEvent.isComposing) return false;
    const el = e.currentTarget;
    const { value, selectionStart: start, selectionEnd: end } = el;
    const move =
      e.key === "ArrowUp"
        ? caretOnFirstLine(value, start, end) && historyUp(history, navRef.current, value)
        : caretOnLastLine(value, start, end) && historyDown(history, navRef.current);
    if (!move) return false;
    navRef.current = move.nav;
    recall(move.text);
    return true;
  }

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
    // while the agent works, new orders are queued by the server; offline, ClawBot still answers interface requests
    // (sandbox status or address, theme, documentation…) and launches no mission
    if (!text || checking) return;
    onSend(text);
    setDraft("");
    navRef.current = IDLE_NAV;
    setHistory((h) => {
      const next = pushHistory(h, text);
      saveHistory(next);
      return next;
    });
  }

  const lastAgentId = messages.findLast((m) => m.role === "agent")?.id;

  return (
    <div className="chatcol">
      <div className="chat__scroll" ref={scrollRef} data-tour="thread">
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
              <div className="suggestions" data-tour="suggestions">
                {suggestions.map((s) => (
                  <button
                    key={s}
                    className="suggestion"
                    onClick={() => {
                      setDraft(s);
                      navRef.current = IDLE_NAV;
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
                // the tutorial points at ClawBot's latest answer to show the execution follow-up
                latest={m.id === lastAgentId}
                // only the latest question can still be answered
                onChoose={m === messages[messages.length - 1] ? onSend : undefined}
                onSelect={m === messages[messages.length - 1] && online ? (ids) => onSelect(m.id, ids) : undefined}
                onConfirm={onConfirm ? (decision) => onConfirm(m.id, decision) : undefined}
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

      <div className="composer" data-tour="composer">
        <div className="composer__box">
          <div className="composer__inner">
            <textarea
              ref={inputRef}
              rows={1}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                // typing leaves the history: the edited text becomes the draft that ↓ will bring back
                navRef.current = IDLE_NAV;
                clearDictationError();
              }}
              onKeyDown={(e) => {
                if (browseHistory(e)) {
                  e.preventDefault();
                  return;
                }
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  submit();
                }
              }}
              disabled={checking}
              placeholder={
                checking
                  ? "Vérification de la sandbox…"
                  : !online
                  ? "Hors ligne : demandez à ClawBot de vérifier ou de changer l'adresse de la sandbox…"
                  : recording
                    ? "Je vous écoute…"
                    : transcribing
                      ? "Transcription en cours…"
                      : busy
                        ? "L'agent travaille : un nouvel ordre attendra son tour…"
                        : "Demandez à ClawBot…"
              }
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
                  data-tour="dictation"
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
            {/* while a command runs, the stop button sits next to send (orders can still be queued, as before) */}
            {(stoppable || stopping) && onStop && (
              <button
                type="button"
                className={`stop ${stopping && !stoppable ? "stop--pending" : ""}`}
                onClick={onStop}
                disabled={!stoppable}
                aria-label={stoppable ? "Arrêter la commande en cours" : "Annulation en cours"}
                title={stoppable ? "Arrêter la commande en cours" : "Annulation en cours…"}
              >
                <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
                  <rect x="1.5" y="1.5" width="9" height="9" rx="1.5" fill="currentColor" />
                </svg>
              </button>
            )}
            <button
              className="send"
              onClick={submit}
              disabled={!draft.trim() || checking}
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
                  : stopping && !stoppable
                    ? "Annulation en cours : ClawBot n'enverra plus aucune action…"
                    : stoppable
                      ? "■ pour arrêter la commande en cours · Entrée pour envoyer un nouvel ordre"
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
  latest,
  onChoose,
  onSelect,
  onConfirm,
}: {
  message: ChatMessage;
  latest?: boolean;
  onChoose?: (text: string) => void;
  onSelect?: (ids: string[]) => void;
  onConfirm?: (decision: "confirm" | "cancel") => void;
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
  // live status of the execution (queued, being stopped); « Arrêtée » is shown with the final text
  const liveStatus = message.live && message.status && message.status !== "running" ? message.status : null;

  return (
    <div className="msg msg--agent">
      <div className="msg__agent">
        <Logo size={24} />
        <div className="msg__body" data-tour={latest && !plan?.length ? "execution" : undefined}>
          {plan && plan.length > 0 && (
            <ActionPlan steps={plan} live={Boolean(message.live)} activity={current?.detail} anchor={latest ? "execution" : undefined} />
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

          {liveStatus && (
            <span className={`exec exec--${liveStatus}`} role="status">
              {STATUS_LABEL[liveStatus]}
            </span>
          )}

          {message.live ? (
            // a running plan step already shows the current activity: no second live line
            plan?.some((s) => s.state === "doing") ? null : (
            <div className="msg__note msg__note--live">
              {message.status === "cancelling"
                ? "Arrêt demandé : plus aucune étape ne sera lancée. J'attends la confirmation de l'agent…"
                : last
                  ? `${EVENTS[last.event] ?? last.event} : ${last.detail}`
                  : "L'agent observe la scène…"}
            </div>
            )
          ) : (
            <div className={textClass}>
              {message.kind === "stopped" && (
                <span className="exec exec--cancelled">{STATUS_LABEL.cancelled}</span>
              )}
              {message.text}
            </div>
          )}

          {message.stopError && (
            <p className="msg__note msg__note--bad" role="alert">
              {message.stopError}
            </p>
          )}

          {message.confirm && <ConfirmCard confirm={message.confirm} onAnswer={onConfirm} />}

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

          {!message.live && <ResponseMetaBar log={log} at={message.at} />}
        </div>
      </div>
    </div>
  );
}

const CONFIRM_DONE: Record<string, string> = {
  sending: "Réponse envoyée…",
  confirmed: "Adresse appliquée",
  cancelled: "Changement annulé",
  failed: "Non appliquée",
};

/** Explicit confirmation of a sensitive interface action: the validated sandbox address, then apply or cancel. */
function ConfirmCard({
  confirm,
  onAnswer,
}: {
  confirm: NonNullable<ChatMessage["confirm"]>;
  onAnswer?: (decision: "confirm" | "cancel") => void;
}) {
  const pending = confirm.state === "pending" && Boolean(onAnswer);
  return (
    <div className="confirm" role="group" aria-label="Confirmer la nouvelle adresse de la sandbox">
      <span className="confirm__label">Nouvelle adresse de la sandbox</span>
      <code className="confirm__url">{confirm.url}</code>
      {pending ? (
        <div className="confirm__actions">
          <button type="button" className="btn btn--primary" onClick={() => onAnswer?.("confirm")}>
            Appliquer cette adresse
          </button>
          <button type="button" className="btn" onClick={() => onAnswer?.("cancel")}>
            Annuler
          </button>
        </div>
      ) : (
        <span className={`confirm__state confirm__state--${confirm.state}`} role="status">
          {CONFIRM_DONE[confirm.state] ?? ""}
        </span>
      )}
    </div>
  );
}
