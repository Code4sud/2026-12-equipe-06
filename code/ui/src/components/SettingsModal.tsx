import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { SELECTION_MODES, type SelectionMode } from "../lib/selection";
import {
  checkAgentId,
  checkEndpoint,
  checkSandboxUrl,
  ENDPOINT_EXAMPLE,
  loadAgentSettings,
  SANDBOX_EXAMPLE,
  saveAgentSettings,
  type AgentSettings,
} from "../lib/settings";
import "../styles/doc.css";
import "../styles/settings.css";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  /** sandbox address used by the dashboard (single source of truth: the UI, remembered by the browser) */
  robotUrl: string;
  /** sandbox address configured on the agent server, offered as a reset */
  serverRobotUrl: string;
  onRobotUrlChange: (url: string) => void;
  connected: boolean;
  selectionMode: SelectionMode;
  onSelectionModeChange: (mode: SelectionMode) => void;
}

type Feedback = { kind: "ok" | "warn" | "bad"; text: string } | null;

/** AI agent settings, in the same glass window as the documentation: sandbox, object selection, Oreus agent. */
export function SettingsModal({
  open,
  onClose,
  robotUrl,
  serverRobotUrl,
  onRobotUrlChange,
  connected,
  selectionMode,
  onSelectionModeChange,
}: SettingsModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  // a new round at each opening: the sections start again from the values really in force
  const [round, setRound] = useState(0);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setRound((r) => r + 1);
      dialog.showModal();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className="doc settings"
      aria-labelledby="settings-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) e.currentTarget.close();
      }}
    >
      <span className="doc__glow doc__glow--a" aria-hidden="true" />
      <span className="doc__glow doc__glow--b" aria-hidden="true" />

      <div className="doc__panel settings__panel">
        <header className="doc__head">
          <span className="settings__icon" aria-hidden="true">
            <GearIcon size={16} />
          </span>
          <h2 className="doc__title" id="settings-title">Paramètres de l'agent</h2>
          <button
            type="button"
            className="iconbtn doc__close"
            onClick={() => dialogRef.current?.close()}
            aria-label="Fermer les paramètres"
            title="Fermer"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </header>

        {round > 0 && (
          <div className="doc__body settings__body" key={round}>
            <SandboxSection
              robotUrl={robotUrl}
              serverRobotUrl={serverRobotUrl}
              connected={connected}
              onChange={onRobotUrlChange}
            />
            <SelectionSection value={selectionMode} onChange={onSelectionModeChange} />
            <AgentSection />
          </div>
        )}
      </div>
    </dialog>
  );
}

export function GearIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M6.6 1.75h2.8l.4 1.9c.4.17.78.39 1.12.65l1.84-.62 1.4 2.42-1.45 1.29a4.6 4.6 0 0 1 0 1.3l1.45 1.29-1.4 2.42-1.84-.62c-.34.26-.72.48-1.12.65l-.4 1.9H6.6l-.4-1.9a4.6 4.6 0 0 1-1.12-.65l-1.84.62-1.4-2.42 1.45-1.29a4.6 4.6 0 0 1 0-1.3L1.84 6.1l1.4-2.42 1.84.62c.34-.26.72-.48 1.12-.65l.4-1.9Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <circle cx="8" cy="8" r="2" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}

function Message({ feedback, id }: { feedback: Feedback; id?: string }) {
  if (!feedback) return null;
  return (
    <p id={id} className={`settings__msg settings__msg--${feedback.kind}`} role={feedback.kind === "bad" ? "alert" : "status"}>
      {feedback.text}
    </p>
  );
}

/* ---------- 1. sandbox ---------- */

function SandboxSection({
  robotUrl,
  serverRobotUrl,
  connected,
  onChange,
}: {
  robotUrl: string;
  serverRobotUrl: string;
  connected: boolean;
  onChange: (url: string) => void;
}) {
  const [draft, setDraft] = useState(robotUrl);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const checked = checkSandboxUrl(draft);
  const unchanged = checked.ok && checked.value === robotUrl;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!checked.ok) {
      setFeedback({ kind: "bad", text: checked.error });
      return;
    }
    onChange(checked.value);
    setDraft(checked.value);
    setFeedback({ kind: "ok", text: "Adresse enregistrée : le tableau de bord s'y connecte." });
  }

  function useServerDefault() {
    onChange(serverRobotUrl);
    setDraft(serverRobotUrl);
    setFeedback({ kind: "ok", text: "Adresse du serveur rétablie." });
  }

  return (
    <section className="settings__section" aria-labelledby="settings-sandbox">
      <h3 id="settings-sandbox">Sandbox</h3>
      <p className="settings__desc">Le bras et les caméras que l'agent pilote, joignables par le Tailscale de l'équipe.</p>

      <div className="settings__current">
        <span className="settings__label">Adresse actuelle</span>
        {robotUrl ? <code>{robotUrl}</code> : <span className="settings__none">Aucune adresse</span>}
        <span className="statusline">
          <span className={`dot ${connected ? "dot--ok" : "dot--bad"}`} />
          <span>{connected ? "Connecté" : "Hors ligne"}</span>
        </span>
      </div>

      <form className="settings__form" onSubmit={submit} noValidate>
        <label className="settings__field">
          <span className="settings__label">Nouvelle adresse</span>
          <span className="settings__row">
            <input
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                setFeedback(null);
              }}
              placeholder={SANDBOX_EXAMPLE}
              spellCheck={false}
              autoComplete="off"
              inputMode="url"
              aria-invalid={feedback?.kind === "bad"}
              aria-describedby="settings-sandbox-msg"
            />
            <button type="submit" className="btn btn--primary" disabled={unchanged}>
              Enregistrer
            </button>
          </span>
        </label>
        <Message feedback={feedback} id="settings-sandbox-msg" />
        {serverRobotUrl && serverRobotUrl !== robotUrl && (
          <button type="button" className="settings__link" onClick={useServerDefault}>
            Rétablir l'adresse du serveur ({serverRobotUrl})
          </button>
        )}
      </form>
    </section>
  );
}

/* ---------- 2. object selection ---------- */

function SelectionSection({ value, onChange }: { value: SelectionMode; onChange: (mode: SelectionMode) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  // radio group keyboard pattern: arrows move the choice (and the focus), Tab leaves the group
  function onKeyDown(e: KeyboardEvent, i: number) {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + SELECTION_MODES.length) % SELECTION_MODES.length;
    onChange(SELECTION_MODES[next].id);
    refs.current[next]?.focus();
  }

  return (
    <section className="settings__section" aria-labelledby="settings-selection">
      <h3 id="settings-selection">Sélection des objets</h3>
      <p className="settings__desc">
        Quand plusieurs objets correspondent à la consigne. Appliqué dès la prochaine consigne, pour toute la conversation.
      </p>
      <div className="choice" role="radiogroup" aria-labelledby="settings-selection">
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
              className={`choice__opt choice__opt--${m.id} ${on ? "choice__opt--on" : ""}`}
              onClick={() => onChange(m.id)}
              onKeyDown={(e) => onKeyDown(e, i)}
            >
              <span className="choice__radio" aria-hidden="true" />
              <span className="choice__text">
                <span className="choice__title">
                  {m.label}
                  <span className="choice__sub">{m.sub}</span>
                </span>
                <span className="choice__help">{m.help}</span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/* ---------- 3. AI agent (agent server configuration) ---------- */

function AgentSection() {
  const [loaded, setLoaded] = useState<AgentSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [endpoint, setEndpoint] = useState("");
  const [agent, setAgent] = useState("");
  const [errors, setErrors] = useState<{ endpoint?: string; agent?: string }>({});
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    loadAgentSettings()
      .then((s) => {
        if (!alive) return;
        setLoaded(s);
        setEndpoint(s.oreus_url);
        setAgent(s.oreus_agent);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (alive) setLoadError(`Réglages du serveur d'agent illisibles : ${err instanceof Error ? err.message : String(err)}`);
      });
    return () => {
      alive = false;
    };
  }, [attempt]);

  const dirty = loaded !== null && (endpoint.trim().replace(/\/+$/, "") !== loaded.oreus_url || agent.trim() !== loaded.oreus_agent);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const url = checkEndpoint(endpoint);
    const id = checkAgentId(agent);
    const next = { endpoint: url.ok ? undefined : url.error, agent: id.ok ? undefined : id.error };
    setErrors(next);
    setFeedback(null);
    if (!url.ok || !id.ok) return;
    setSaving(true);
    try {
      const saved = await saveAgentSettings({ oreus_url: url.value, oreus_agent: id.value });
      setLoaded(saved);
      setEndpoint(saved.oreus_url);
      setAgent(saved.oreus_agent);
      setFeedback(
        saved.persisted
          ? { kind: "ok", text: "Réglages enregistrés : ils s'appliquent dès la prochaine consigne." }
          : { kind: "warn", text: saved.warning ?? "Réglages appliqués jusqu'au redémarrage du serveur." },
      );
    } catch (err) {
      setFeedback({ kind: "bad", text: `Échec de l'enregistrement : ${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setSaving(false);
    }
  }

  function reset() {
    if (!loaded) return;
    setEndpoint(loaded.oreus_url);
    setAgent(loaded.oreus_agent);
    setErrors({});
    setFeedback(null);
  }

  return (
    <section className="settings__section" aria-labelledby="settings-agent" aria-busy={!loaded && !loadError}>
      <h3 id="settings-agent">Agent IA</h3>
      <p className="settings__desc">
        L'agent Oreus traduit chaque consigne en objectif. Ces réglages sont ceux du serveur d'agent, partagés par tous
        les postes.
      </p>

      {loadError ? (
        <div className="settings__form">
          <Message feedback={{ kind: "bad", text: loadError }} />
          <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>
            Réessayer
          </button>
        </div>
      ) : !loaded ? (
        <p className="settings__desc">Lecture des réglages…</p>
      ) : (
        <form className="settings__form" onSubmit={submit} noValidate>
          <label className="settings__field">
            <span className="settings__label">Endpoint</span>
            <input
              value={endpoint}
              onChange={(e) => {
                setEndpoint(e.target.value);
                setErrors((x) => ({ ...x, endpoint: undefined }));
                setFeedback(null);
              }}
              placeholder={ENDPOINT_EXAMPLE}
              spellCheck={false}
              autoComplete="off"
              inputMode="url"
              aria-invalid={Boolean(errors.endpoint)}
              aria-describedby="settings-endpoint-help"
            />
            <span id="settings-endpoint-help" className={errors.endpoint ? "settings__error" : "settings__hint"}>
              {errors.endpoint ?? "API d'inférence Oreus (compatible OpenAI) : compréhension des consignes et dictée vocale."}
            </span>
          </label>

          <label className="settings__field">
            <span className="settings__label">Identifiant de l'agent</span>
            <input
              value={agent}
              onChange={(e) => {
                setAgent(e.target.value);
                setErrors((x) => ({ ...x, agent: undefined }));
                setFeedback(null);
              }}
              spellCheck={false}
              autoComplete="off"
              aria-invalid={Boolean(errors.agent)}
              aria-describedby="settings-agent-help"
            />
            <span id="settings-agent-help" className={errors.agent ? "settings__error" : "settings__hint"}>
              {errors.agent ?? "Agent Oreus appelé pour lire les consignes (champ model de la requête)."}
            </span>
          </label>

          <dl className="settings__facts">
            <div>
              <dt>Clé API de l'agent</dt>
              <dd>
                <span className={`dot ${loaded.oreus_key ? "dot--ok" : ""}`} />
                {loaded.oreus_key ? "Configurée" : "Absente : consignes lues par mots-clés"}
              </dd>
            </div>
            <div>
              <dt>Dictée vocale</dt>
              <dd>
                <span className={`dot ${loaded.transcription ? "dot--ok" : ""}`} />
                {loaded.transcription ? "Disponible" : "Indisponible : pas de clé ASR"}
              </dd>
            </div>
            {loaded.dry_run && (
              <div>
                <dt>Exécution</dt>
                <dd>
                  <span className="dot" />
                  Simulation : la sandbox n'est jamais appelée
                </dd>
              </div>
            )}
          </dl>
          <p className="settings__hint">
            Les clés restent dans la configuration du serveur (fichier <code>.env</code>) et ne transitent jamais par le
            navigateur.
          </p>

          <Message feedback={feedback} />
          <div className="settings__actions">
            <button type="button" className="btn" onClick={reset} disabled={!dirty || saving}>
              Annuler
            </button>
            <button type="submit" className="btn btn--primary" disabled={!dirty || saving}>
              {saving ? "Enregistrement…" : "Enregistrer"}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
