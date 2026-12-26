import { useCallback, useEffect, useState } from "react";

const KEY = "wiretap.watchlist.v1";
const EVENT = "wiretap:watchlist";

export interface WatchlistEntry {
  id: string;
  name: string;
  team: string | null;
  position: string;
  addedAt: number;
}

function read(): WatchlistEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as WatchlistEntry[];
    if (!Array.isArray(parsed)) return [];
    // Storage is untrusted (older app versions, partial writes, manual
    // edits): one entry with an empty or >100-char id fails the server's
    // watchlistInput validation for its whole 500-id chunk, so up to 500
    // legit saved players would fail to load with a Try-again that can
    // never succeed. Drop malformed entries individually, dedupe by id
    // (first wins), and normalize a non-finite addedAt so the Saved sort
    // comparator never returns NaN. Entries with a valid id are kept even
    // if name/position are missing — nothing renders those from storage.
    const seen = new Set<string>();
    const entries: WatchlistEntry[] = [];
    for (const e of parsed) {
      if (!e || typeof e.id !== "string" || e.id.length === 0 || e.id.length > 100) continue;
      if (seen.has(e.id)) continue;
      seen.add(e.id);
      entries.push({ ...e, addedAt: Number.isFinite(e.addedAt) ? e.addedAt : 0 });
    }
    return entries;
  } catch {
    return [];
  }
}

function write(entries: WatchlistEntry[]) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(entries));
  } catch {
    /* storage unavailable */
  }
  window.dispatchEvent(new Event(EVENT));
}

/** Saved players, persisted locally so no login is needed. */
export function useWatchlist() {
  const [entries, setEntries] = useState<WatchlistEntry[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const sync = () => setEntries(read());
    sync();
    setLoaded(true);
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const has = useCallback((id: string) => entries.some((e) => e.id === id), [entries]);

  const add = useCallback((entry: Omit<WatchlistEntry, "addedAt">) => {
    const next = read().filter((e) => e.id !== entry.id);
    write([{ ...entry, addedAt: Date.now() }, ...next]);
  }, []);

  const remove = useCallback((id: string) => {
    write(read().filter((e) => e.id !== id));
  }, []);

  const toggle = useCallback(
    (entry: Omit<WatchlistEntry, "addedAt">) => {
      if (read().some((e) => e.id === entry.id)) remove(entry.id);
      else add(entry);
    },
    [add, remove],
  );

  const clear = useCallback(() => write([]), []);

  /**
   * Undo for Clear-all / Remove-missing: merge the snapshot back into the
   * current list instead of writing it verbatim. A verbatim restore wiped
   * any player added while the Undo toast was up (and resurrected the
   * snapshot's copy over a fresher re-add). Current entries win and keep
   * their place; snapshot entries still missing return after them in
   * their original relative order.
   */
  const restore = useCallback((snapshot: WatchlistEntry[]) => {
    const current = read();
    const present = new Set(current.map((e) => e.id));
    write([...current, ...snapshot.filter((e) => !present.has(e.id))]);
  }, []);

  return { entries, loaded, has, add, remove, toggle, clear, restore };
}
