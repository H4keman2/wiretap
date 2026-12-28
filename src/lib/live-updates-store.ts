import { useCallback, useEffect, useState } from "react";

/**
 * Live waiver-watch preference. On by default — the waiver browser should
 * just be live without asking the user to opt in every visit — persisted so
 * a user who explicitly turns it off in Settings stays off across visits.
 * Mirrors use-theme.ts's read/apply/persist shape.
 */

const KEY = "wiretap.live-updates.v1";
const EVENT = "wiretap:live-updates";

function read(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const stored = window.localStorage.getItem(KEY);
    if (stored === "0") return false;
    if (stored === "1") return true;
  } catch {
    /* storage unavailable, fall through to the default */
  }
  return true;
}

export function useLiveUpdates() {
  const [enabled, setEnabledState] = useState(true);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const sync = () => setEnabledState(read());
    sync();
    setLoaded(true);
    // Turning live updates off in another tab (or another hook instance
    // in this tab) must stop this tab's polling too, not just future
    // visits — otherwise the Settings toggle lies about what's running.
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEY || e.key === null) sync();
    };
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const setEnabled = useCallback((next: boolean) => {
    setEnabledState(next);
    try {
      window.localStorage.setItem(KEY, next ? "1" : "0");
    } catch {
      /* storage unavailable */
    }
    window.dispatchEvent(new Event(EVENT));
  }, []);

  return { enabled, setEnabled, loaded };
}
