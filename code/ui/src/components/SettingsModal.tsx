import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { LAYOUT_PRESETS, type LayoutPreset } from "../lib/layout";
import { SELECTION_MODES, type SelectionMode } from "../lib/selection";
import { checkSandboxOnServer, checkSandboxUrl, SANDBOX_EXAMPLE } from "../lib/settings";
import "../styles/doc.css";
import "../styles/settings.css";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  /** sandbox address used by the dashboard (single source of truth: the UI, remembered by the browser) */
  robotUrl: string;
  onRobotUrlChange: (url: string) => void;
  /** sandbox link as the dashboard's health polling sees it (no request of its own) */
  connected: boolean;
  linkChecking: boolean;
  /** card matching what is on screen now (null: custom combination), from the central display state */
  activeLayout: LayoutPreset | null;
  /** default layout saved by the settings, applied at load */
  defaultLayout: LayoutPreset;
  onLayoutPresetChange: (preset: LayoutPreset) => void;
  /** name of the custom combination on screen when no card matches (« Chatbot + statistiques ») */
  customLayout?: string;
  selectionMode: SelectionMode;
  onSelectionModeChange: (mode: SelectionMode) => void;
  /** how the agent server reads instructions (GET /health): no provider detail ever reaches the browser */
  understanding: "oreus" | "rules" | null;
  /** restarts the interactive tutorial from its introduction, whatever its cookie says; no setting is reset */
  onReplayTutorial: () => void;
  /** replays the story presentation from its first slide (closes the settings, changes no other setting) */
  onReplayStory: () => void;
}

/** ClawBot settings: sandbox, layout, object selection, AI agent. Same dialog as the documentation, plainer surface. */
export function SettingsModal({
  open,
  onClose,
  robotUrl,
  onRobotUrlChange,
  connected,
  linkChecking,
  activeLayout,
  defaultLayout,
  onLayoutPresetChange,
  customLayout,
  selectionMode,
  onSelectionModeChange,
  understanding,
  onReplayTutorial,
  onReplayStory,
}: SettingsModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  // a new round at each opening: the sandbox field starts again from the address really in force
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
      data-tour="settings-dialog"
      aria-labelledby="settings-title"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) e.currentTarget.close();
      }}
    >
      <div className="doc__panel settings__panel">
        <header className="settings__head">
          <h2 className="settings__title" id="settings-title">
            Paramètres de ClawBot
          </h2>
          <button
            type="button"
            className="iconbtn"
            data-tour="settings-close"
            onClick={() => dialogRef.current?.close()}
            aria-label="Fermer les paramètres de ClawBot"
            title="Fermer"
          >
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </header>

        {round > 0 && (
          <div className="settings__body" key={round}>
            <Section id="settings-sandbox" title="Sandbox">
              <SandboxField
                robotUrl={robotUrl}
                onChange={onRobotUrlChange}
                status={!robotUrl ? "offline" : linkChecking ? "checking" : connected ? "online" : "offline"}
              />
            </Section>
            <Section id="settings-layout" title="Disposition">
              <LayoutPicker
                active={activeLayout}
                preferred={defaultLayout}
                onChange={onLayoutPresetChange}
                customLabel={customLayout}
              />
            </Section>
            <Section id="settings-selection" title="Sélection des objets">
              <SelectionPicker value={selectionMode} onChange={onSelectionModeChange} />
            </Section>
            <Section id="settings-agent" title="Agent IA">
              <AgentInfo understanding={understanding} />
            </Section>
            <Section id="settings-tutorial" title="Tutoriel de ClawBot">
              <ReplayEntry
                text="Apprenez à utiliser les fonctionnalités de ClawBot."
                action="Recommencer le tutoriel"
                onReplay={onReplayTutorial}
              />
            </Section>
            <Section id="settings-story" title="Présentation de ClawBot">
              <ReplayEntry
                text="Découvrez l'histoire, l'origine et l'ambition de ClawBot."
                action="Revoir la présentation"
                onReplay={onReplayStory}
              />
            </Section>
          </div>
        )}
      </div>
    </dialog>
  );
}

/** Settings button icon: two sliders, same stroke as the other header icons. */
export function SettingsIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M2.5 5h6M12.5 5h1M2.5 11h1M7.5 11h6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="10.5" cy="5" r="1.75" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="5.5" cy="11" r="1.75" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

/** The lightning bolt of Bypass All: filled, in the « ok » green of the theme. */
export function BoltIcon() {
  return (
    <svg className="bolt" width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
      <path
        d="M9 1.5 3.5 9H8l-1 5.5L12.5 7H8l1-5.5Z"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** A settings section; its id doubles as the tutorial anchor (`data-tour`). */
function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="settings__section" aria-labelledby={id} data-tour={id}>
      <h3 id={id}>{title}</h3>
      {children}
    </section>
  );
}

/* ---------- sandbox: one field, « Enregistrer » only once something changed ---------- */

type LinkStatus = "online" | "offline" | "checking";

const LINK_LABEL: Record<LinkStatus, string> = { online: "Connectée", offline: "Hors ligne", checking: "Vérification…" };

/** Sandbox link pill: what the health polling really saw, never just « an address is filled in ». */
function LinkPill({ status }: { status: LinkStatus }) {
  return (
    <span className={`pill pill--${status}`} role="status" aria-live="polite">
      <span className="pill__dot" aria-hidden="true" />
      {LINK_LABEL[status]}
    </span>
  );
}

function SandboxField({
  robotUrl,
  onChange,
  status,
}: {
  robotUrl: string;
  onChange: (url: string) => void;
  status: LinkStatus;
}) {
  const [draft, setDraft] = useState(robotUrl);
  const [error, setError] = useState<string | null>(null);
  // the address in force changed elsewhere (ClawBot, after the operator's confirmation): the field shows it
  const [shown, setShown] = useState(robotUrl);
  if (shown !== robotUrl) {
    setShown(robotUrl);
    setDraft(robotUrl);
    setError(null);
  }
  const dirty = draft.trim().replace(/\/+$/, "") !== robotUrl;

  const [checking, setChecking] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const checked = checkSandboxUrl(draft);
    if (!checked.ok) {
      setError(checked.error);
      return;
    }
    // the agent server has the last word: it is the one that calls the sandbox (security policy, no internal address)
    setChecking(true);
    const verdict = await checkSandboxOnServer(checked.value);
    setChecking(false);
    if (!verdict.ok) {
      setError(verdict.error);
      return;
    }
    // the new address becomes the reference: the dashboard reconnects to it at once, the button goes away
    onChange(verdict.value);
    setDraft(verdict.value);
    setError(null);
  }

  return (
    <form className="settings__field" onSubmit={submit} noValidate>
      <span className="settings__labelrow">
        <label className="settings__label" htmlFor="settings-sandbox-url">
          Adresse de la sandbox
        </label>
        <LinkPill status={status} />
      </span>
      <span className="settings__row">
        <input
          id="settings-sandbox-url"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setError(null);
          }}
          placeholder={SANDBOX_EXAMPLE}
          spellCheck={false}
          autoComplete="off"
          inputMode="url"
          aria-invalid={Boolean(error)}
          aria-describedby={error ? "settings-sandbox-error" : undefined}
        />
        {dirty && (
          <button type="submit" className="btn btn--primary" disabled={checking} aria-busy={checking}>
            {checking ? "Vérification…" : "Enregistrer"}
          </button>
        )}
      </span>
      {error && (
        <p id="settings-sandbox-error" className="settings__error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

/* ---------- radio group keyboard pattern, shared by the two pickers ---------- */

function useRadioKeys<T>(ids: T[], onChange: (id: T) => void) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  function onKeyDown(e: KeyboardEvent, i: number) {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + ids.length) % ids.length;
    onChange(ids[next]);
    refs.current[next]?.focus();
  }
  const ref = (i: number) => (el: HTMLButtonElement | null) => {
    refs.current[i] = el;
  };
  return { onKeyDown, ref };
}

/* ---------- layout presets: cards with a miniature of the dashboard ---------- */

function LayoutPicker({
  active,
  preferred,
  onChange,
  customLabel,
}: {
  active: LayoutPreset | null;
  preferred: LayoutPreset;
  onChange: (preset: LayoutPreset) => void;
  customLabel?: string;
}) {
  const keys = useRadioKeys(LAYOUT_PRESETS.map((p) => p.id), onChange);
  const preferredLabel = LAYOUT_PRESETS.find((p) => p.id === preferred)?.label;
  return (
    <div className="settings__field">
      <div className="layouts" role="radiogroup" aria-labelledby="settings-layout" aria-describedby="settings-layout-state">
        {LAYOUT_PRESETS.map((p, i) => {
          const on = p.id === active;
          // with a custom combination no card is checked: the first one stays reachable with Tab
          const focusable = active ? on : i === 0;
          return (
            <button
              key={p.id}
              ref={keys.ref(i)}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={focusable ? 0 : -1}
              className={`layouts__opt ${on ? "layouts__opt--on" : ""}`}
              onClick={() => onChange(p.id)}
              onKeyDown={(e) => keys.onKeyDown(e, i)}
            >
              <LayoutPreview preset={p.id} />
              <span className="layouts__label">
                {p.label}
                {p.id === preferred && <span className="layouts__default">Par défaut</span>}
              </span>
              <span className="layouts__check" aria-hidden="true">
                <svg width="10" height="10" viewBox="0 0 16 16" fill="none">
                  <path d="M3.5 8.5l3 3 6-7" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
            </button>
          );
        })}
      </div>
      <p id="settings-layout-state" className={`settings__hint ${active ? "" : "layouts__custom"}`}>
        {!active
          ? `Affichage personnalisé : ${customLabel ?? "combinaison libre"}. Choisis une disposition pour revenir à un modèle.`
          : active !== preferred
            ? `Affichage modifié depuis la conversation. Au prochain chargement : « ${preferredLabel} ».`
            : "Choisir une disposition l'applique tout de suite et la garde par défaut."}
      </p>
    </div>
  );
}

/** Miniature of the real desktop layout: header, conversation on the left, then statistics and cameras. */
function LayoutPreview({ preset }: { preset: LayoutPreset }) {
  return (
    <span className={`lp lp--${preset}`} aria-hidden="true">
      <span className="lp__bar" />
      <span className="lp__body">
        <span className="lp__chat">
          <span className="lp__line" />
          <span className="lp__line lp__line--short" />
          <span className="lp__input" />
        </span>
        {preset === "full" && (
          <span className="lp__stats">
            <span className="lp__card" />
            <span className="lp__card" />
            <span className="lp__card" />
          </span>
        )}
        {preset !== "chat" && (
          <span className="lp__cams">
            <span className="lp__cam" />
          </span>
        )}
      </span>
    </span>
  );
}

/* ---------- object selection: compact segmented control ---------- */

function SelectionPicker({ value, onChange }: { value: SelectionMode; onChange: (mode: SelectionMode) => void }) {
  const keys = useRadioKeys(SELECTION_MODES.map((m) => m.id), onChange);
  const current = SELECTION_MODES.find((m) => m.id === value) ?? SELECTION_MODES[0];
  return (
    <div className="settings__field">
      <div className="segmented" role="radiogroup" aria-labelledby="settings-selection" aria-describedby="settings-selection-help">
        {SELECTION_MODES.map((m, i) => {
          const on = m.id === value;
          return (
            <button
              key={m.id}
              ref={keys.ref(i)}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={on ? 0 : -1}
              className={`segmented__opt ${on ? "segmented__opt--on" : ""}`}
              onClick={() => onChange(m.id)}
              onKeyDown={(e) => keys.onKeyDown(e, i)}
            >
              {m.id === "bypass" && <BoltIcon />}
              {m.label}
            </button>
          );
        })}
      </div>
      <p id="settings-selection-help" className="settings__hint">
        {current.help}
      </p>
    </div>
  );
}

/* ---------- onboarding replays: one line of description, one action ---------- */

function ReplayEntry({ text, action, onReplay }: { text: string; action: string; onReplay: () => void }) {
  return (
    <div className="settings__replay">
      <p className="settings__hint">{text}</p>
      <button type="button" className="btn" onClick={onReplay}>
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M5 3.5v9l7.5-4.5Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
        </svg>
        {action}
      </button>
    </div>
  );
}

/* ---------- AI agent: read-only, the provider and its secrets stay on the server ---------- */

function AgentInfo({ understanding }: { understanding: "oreus" | "rules" | null }) {
  return (
    <>
      <div className="settings__kv">
        <span className="settings__label">Compréhension des consignes</span>
        <span>
          {understanding === "oreus" ? "Agent Oreus" : understanding === "rules" ? "Mots-clés (aucun agent configuré)" : "—"}
        </span>
      </div>

      <aside className="note" aria-labelledby="settings-advanced">
        <svg className="note__icon" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.3" />
          <path d="M8 7.25v3.5M8 5.1v.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
        <div className="note__body">
          <h4 id="settings-advanced">Configuration avancée</h4>
          <p>
            Pour des raisons de sécurité et de conformité légale, les informations sensibles telles que les clés API et
            les secrets d'authentification ne peuvent pas être modifiées depuis cette interface.
          </p>
          <p>
            Pour changer de fournisseur ou d'agent IA, veuillez modifier les variables correspondantes dans le fichier{" "}
            <code>.env</code>, puis redémarrer le service concerné.
          </p>
          <details className="note__more">
            <summary>Pourquoi ?</summary>
            <ul>
              <li>Ne jamais faire apparaître une clé ou un secret dans le navigateur (code, requêtes, outils de développement).</li>
              <li>Empêcher leur interception ou leur réutilisation par une personne non autorisée.</li>
              <li>
                Respecter les engagements de confidentialité, les conditions d'utilisation des fournisseurs d'IA et, le
                cas échéant, les règles de protection des données applicables (RGPD notamment).
              </li>
            </ul>
          </details>
        </div>
      </aside>
    </>
  );
}
