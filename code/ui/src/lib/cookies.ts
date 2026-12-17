/**
 * First-party preference flags for the onboarding experiences (story presentation, tutorial).
 *
 * Each flag is a dedicated cookie holding only "1": no identifier, no tracking, never sent to a third party.
 * It only remembers a choice the user made in this interface, so it is a strictly functional cookie (no consent
 * banner needed under the CNIL guidelines), kept 13 months at most, SameSite=Lax, Secure over https.
 *
 * Degraded mode: when cookies are blocked, the flag falls back to localStorage, then to memory for the current page
 * only. Reading or writing never throws: at worst an experience is offered again on the next visit.
 */

const MAX_AGE = 60 * 60 * 24 * 395; // 13 months, the CNIL ceiling for a cookie
const memory = new Map<string, string>();

function readCookie(name: string): string | null {
  try {
    const prefix = `${name}=`;
    for (const part of document.cookie.split(";")) {
      const item = part.trim();
      if (item.startsWith(prefix)) return decodeURIComponent(item.slice(prefix.length));
    }
  } catch {
    /* cookies unavailable (sandboxed frame, privacy mode) */
  }
  return null;
}

function writeCookie(name: string, value: string | null): boolean {
  try {
    const secure = location.protocol === "https:" ? "; Secure" : "";
    const age = value === null ? 0 : MAX_AGE;
    document.cookie = `${name}=${encodeURIComponent(value ?? "")}; Max-Age=${age}; Path=/; SameSite=Lax${secure}`;
    return readCookie(name) === value;
  } catch {
    return false;
  }
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Reads a flag: cookie first, then the fallbacks. */
export function readFlag(name: string): boolean {
  if (readCookie(name) === "1") return true;
  try {
    if (storage()?.getItem(name) === "1") return true;
  } catch {
    /* storage blocked */
  }
  return memory.get(name) === "1";
}

/** Sets or clears a flag; returns where it was kept ("memory" means: lost at the next load). */
export function writeFlag(name: string, on: boolean): "cookie" | "storage" | "memory" {
  const value = on ? "1" : null;
  if (value === null) memory.delete(name);
  else memory.set(name, value);
  const inCookie = writeCookie(name, value);
  try {
    // the fallback copy is only kept when the cookie could not be written, and always cleared with it
    if (value === null || inCookie) storage()?.removeItem(name);
    else storage()?.setItem(name, value);
  } catch {
    if (!inCookie) return "memory";
  }
  if (inCookie) return "cookie";
  return storage() ? "storage" : "memory";
}
