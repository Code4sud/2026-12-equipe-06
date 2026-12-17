import { useEffect, useRef, useState } from "react";
import { Logo } from "../charte/Logo";
import { EVENTS, type ChatMessage } from "../lib/types";

interface ChatPanelProps {
  messages: ChatMessage[];
  busy: boolean;
  online: boolean;
  onSend: (text: string) => void;
}

/** The conversation thread: the main piece, modern assistant style. */
export function ChatPanel({ messages, busy, online, onSend }: ChatPanelProps) {
  const [draft, setDraft] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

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
    if (!text || busy || !online) return;
    onSend(text);
    setDraft("");
  }

  return (
    <div className="chatcol">
      <div className="chat__scroll" ref={scrollRef}>
        <div className="chat__inner">
          {messages.length === 0 && (
            <div className="welcome">
              <Logo size={40} />
              <h1>Que doit faire le bras ?</h1>
              <p>
                Décrivez la tâche en français. L'agent observe la scène par les caméras,
                planifie, agit et vérifie son résultat.
              </p>
            </div>
          )}

          {messages.map((m) =>
            m.role === "user" ? (
              <div className="msg msg--user" key={m.id}>
                <div className="msg__user">{m.text}</div>
              </div>
            ) : (
              <AgentMessage key={m.id} message={m} />
            ),
          )}

          {busy && (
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
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  submit();
                }
              }}
              placeholder={online ? "Donnez un ordre au bras…" : "Renseignez l'adresse de la sandbox…"}
              disabled={!online}
              aria-label="Consigne pour l'agent"
            />
            <button
              className="send"
              onClick={submit}
              disabled={!draft.trim() || busy || !online}
              aria-label="Envoyer"
              title="Envoyer"
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M8 13V3M8 3L3.5 7.5M8 3l4.5 4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
          <p className="hint">Entrée pour envoyer · Maj+Entrée pour aller à la ligne</p>
        </div>
      </div>
    </div>
  );
}

function AgentMessage({ message }: { message: ChatMessage }) {
  const [open, setOpen] = useState(false);
  const log = message.log ?? [];
  const textClass = message.kind ? `msg__text msg__text--${message.kind}` : "msg__text";

  return (
    <div className="msg">
      <div className="msg__agent">
        <Logo size={24} />
        <div className="msg__body">
          <div className={textClass}>{message.text}</div>

          {log.length > 0 && (
            <div className="reasoning">
              <button
                className="reasoning__toggle"
                onClick={() => setOpen((v) => !v)}
                aria-expanded={open}
              >
                {open ? "Masquer le raisonnement" : `Voir le raisonnement (${log.length} étapes)`}
              </button>
              {open && (
                <div className="steps">
                  {log.map((e, i) => (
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
