/**
 * Command history of the chat input, terminal style: ↑ recalls the previous instruction, ↓ goes back towards the
 * newest one, then to the text the operator was typing. Pure functions, kept apart from React so they are testable.
 *
 * Only instructions the operator sent are recorded (never ClawBot's answers), oldest first, without duplicates,
 * capped, and remembered by the browser like the theme and the layout (localStorage).
 */

export const HISTORY_KEY = "clawbot:history:v1";
/** enough to find the instructions of a demo session, small enough to never weigh on localStorage */
export const HISTORY_LIMIT = 50;
/** an instruction longer than this is pasted material rather than a command: not worth recalling */
const MAX_ENTRY_LENGTH = 2000;

/**
 * Text that looks like a secret is not recorded: API keys and tokens (sk-…, Bearer …), addresses carrying a
 * password (https://user:pass@host) or long unbroken key-like strings. The operator types instructions to an arm,
 * so this should never trigger, but a pasted key must not end up in the browser storage.
 */
export function looksSensitive(text: string): boolean {
  return (
    /\b(sk|pk|rk)[-_][A-Za-z0-9_-]{12,}/.test(text) ||
    /\bbearer\s+[A-Za-z0-9._~+/-]{12,}/i.test(text) ||
    /\b(api[-_ ]?key|apikey|token|secret|password|mot de passe|mdp)\s*[:=]\s*\S+/i.test(text) ||
    /[a-z][a-z0-9+.-]*:\/\/[^\s/@:]+:[^\s/@]+@/i.test(text) ||
    /[A-Za-z0-9+/_-]{32,}/.test(text)
  );
}

/**
 * Adds a sent instruction at the end of the history. An identical earlier entry is removed (the instruction moves
 * to the newest place), so ↑ never shows the same command twice; the oldest entries go beyond the limit.
 */
export function pushHistory(history: readonly string[], command: string, limit = HISTORY_LIMIT): string[] {
  const entry = command.trim();
  if (!entry || entry.length > MAX_ENTRY_LENGTH || looksSensitive(entry)) return [...history];
  const next = history.filter((h) => h !== entry);
  next.push(entry);
  return next.slice(Math.max(0, next.length - limit));
}

/** Reads the saved history; anything unexpected (old format, manual edit, storage refused) gives an empty one. */
export function loadHistory(storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): string[] {
  try {
    const saved: unknown = JSON.parse(storage?.getItem(HISTORY_KEY) ?? "null");
    if (!Array.isArray(saved)) return [];
    return saved
      .filter((h): h is string => typeof h === "string")
      .reduce<string[]>((list, h) => pushHistory(list, h), []);
  } catch {
    return [];
  }
}

export function saveHistory(history: readonly string[], storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage): void {
  try {
    storage?.setItem(HISTORY_KEY, JSON.stringify(history));
  } catch {
    /* storage full or refused (private browsing): the history simply lasts for the session */
  }
}

/**
 * Where the operator is in the history: `index` null means "on their own draft"; `stash` keeps that draft while
 * they browse, so ↓ past the newest command gives it back, even if it was never sent.
 */
export interface HistoryNav {
  index: number | null;
  stash: string;
}

export const IDLE_NAV: HistoryNav = { index: null, stash: "" };

export interface HistoryMove {
  nav: HistoryNav;
  /** text to put in the input */
  text: string;
}

/** ↑: one command further back. null when there is nothing older (the key then keeps its usual effect). */
export function historyUp(history: readonly string[], nav: HistoryNav, draft: string): HistoryMove | null {
  if (history.length === 0) return null;
  if (nav.index === null) {
    const index = history.length - 1;
    return { nav: { index, stash: draft }, text: history[index] };
  }
  if (nav.index <= 0) return null;
  const index = Math.min(nav.index, history.length) - 1;
  return { nav: { index, stash: nav.stash }, text: history[index] };
}

/** ↓: one command more recent, then the operator's own draft. null when not browsing the history. */
export function historyDown(history: readonly string[], nav: HistoryNav): HistoryMove | null {
  if (nav.index === null) return null;
  if (nav.index < history.length - 1) {
    const index = nav.index + 1;
    return { nav: { index, stash: nav.stash }, text: history[index] };
  }
  return { nav: IDLE_NAV, text: nav.stash };
}

/**
 * In a multi-line instruction the arrows first move the caret between lines, as usual: the history only takes
 * ↑ on the first line and ↓ on the last one, with no text selected.
 */
export function caretOnFirstLine(value: string, start: number, end: number): boolean {
  return start === end && !value.slice(0, start).includes("\n");
}

export function caretOnLastLine(value: string, start: number, end: number): boolean {
  return start === end && !value.slice(end).includes("\n");
}
