import { useCallback, useEffect, useState } from "react";

import type { LeagueCred, LeagueSummary } from "./league.functions";

import type { ScoringFormat } from "./ranking";
import { DEFAULT_LEAGUE, type LeagueConfig, type RosterEntry } from "./weakness";

export interface LeagueProfile {
  name: string;
  format: ScoringFormat;
  config: LeagueConfig;
  roster: RosterEntry[];
}

const KEY = "wiretap.league.v1";
const LICENSE_KEY = "wiretap.license.v1";
/** How long a verified-Pro result is trusted client-side before re-checking. */
const PRO_CACHE_MS = 1000 * 60 * 60 * 12;
const PRO_CACHE_KEY = "wiretap.license.verified-at.v1";

export const EMPTY_PROFILE: LeagueProfile = {
  name: "My League",
  format: "ppr",
  config: DEFAULT_LEAGUE,
  roster: [],
};

/** Server-side caps for leagueConfig (see validation.ts) — analyzeTeam rejects anything above these. */
export const LEAGUE_CONFIG_CAPS: Record<keyof LeagueConfig, number> = {
  QB: 4,
  RB: 6,
  WR: 6,
  TE: 4,
  FLEX: 4,
  DST: 3,
  K: 3,
  bench: 30,
};

function read(): LeagueProfile {
  if (typeof window === "undefined") return EMPTY_PROFILE;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return EMPTY_PROFILE;
    const parsed = JSON.parse(raw) as Partial<LeagueProfile>;
    // Stored JSON is untrusted (older app versions, manual edits, partial
    // writes): a non-array roster or bogus format would crash the Analyzer
    // on every load with no way to recover short of clearing site data.
    // Validate each field and fall back to defaults per-field.
    const config = { ...EMPTY_PROFILE.config };
    (Object.keys(LEAGUE_CONFIG_CAPS) as (keyof LeagueConfig)[]).forEach((slot) => {
      const value = parsed.config?.[slot];
      if (typeof value === "number" && Number.isFinite(value)) {
        // Self-heal profiles saved before the steppers knew the caps: clamp
        // each slot so analyzeTeam's server validation can no longer reject it.
        config[slot] = Math.max(0, Math.min(LEAGUE_CONFIG_CAPS[slot], Math.round(value)));
      }
    });
    const positions = ["QB", "RB", "WR", "TE", "DEF", "K"];
    const roster = Array.isArray(parsed.roster)
      ? parsed.roster.filter(
          (r): r is RosterEntry =>
            !!r &&
            typeof r.id === "string" &&
            typeof r.name === "string" &&
            positions.includes(r.position) &&
            typeof r.starter === "boolean",
        )
      : [];
    return {
      name:
        typeof parsed.name === "string" && parsed.name.trim() ? parsed.name : EMPTY_PROFILE.name,
      format:
        parsed.format === "std" || parsed.format === "half" || parsed.format === "ppr"
          ? parsed.format
          : EMPTY_PROFILE.format,
      config,
      roster,
    };
  } catch {
    return EMPTY_PROFILE;
  }
}

const PROFILE_EVENT = "wiretap:league-profile";

/** Reusable league profile so returning users never re-enter settings weekly. */
export function useLeagueProfile() {
  const [profile, setProfile] = useState<LeagueProfile>(EMPTY_PROFILE);
  const [loaded, setLoaded] = useState(false);

  // Settings mounts this hook twice (the page and LeagueConnect), and the
  // Analyzer mounts it again: without sync, a connect/sync through one
  // instance left the others holding the pre-connect profile, and their
  // next edit spread that stale copy over localStorage — silently
  // reverting the just-synced roster/format/config. Mirror the watchlist
  // store: every write broadcasts, every instance re-reads (storage event
  // covers other tabs).
  useEffect(() => {
    const sync = () => setProfile(read());
    sync();
    setLoaded(true);
    window.addEventListener(PROFILE_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(PROFILE_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const update = useCallback((patch: Partial<LeagueProfile>) => {
    setProfile((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.localStorage.setItem(KEY, JSON.stringify(next));
        // After this update settles, not inside the updater: listeners
        // setState on sibling instances. Only on a successful write — if
        // storage threw, re-reading would revert this in-memory change.
        queueMicrotask(() => window.dispatchEvent(new Event(PROFILE_EVENT)));
      } catch {
        /* storage unavailable */
      }
      return next;
    });
  }, []);

  return { profile, update, loaded };
}

/**
 * Pro gate for the Team Analyzer.
 *
 * The client only ever caches whether a key has *already been verified* by
 * the server, and re-checks periodically. The real authority lives in
 * license.server.ts / requireValidLicense, which `analyzeTeam` calls on
 * every request — the client state below is UI convenience only and is
 * never trusted by the server function itself.
 */
export function usePro() {
  const [key, setKey] = useState<string | null>(null);
  const [isPro, setIsPro] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const recheck = useCallback(async (candidate: string) => {
    setChecking(true);
    setError(null);
    try {
      // Dynamic import keeps license.server (and its raw process.env access)
      // out of the client bundle — see license-guard.server.ts's header.
      const { verifyLicense } = await import("./license.server");
      const result = await verifyLicense({ data: { licenseKey: candidate } });
      if (result.valid) {
        // A throwing localStorage (private browsing, quota) must not undo a
        // server-verified key: keep Pro for this session, just unsaved.
        try {
          window.localStorage.setItem(LICENSE_KEY, candidate.trim());
          window.localStorage.setItem(PRO_CACHE_KEY, String(Date.now()));
        } catch (err) {
          console.warn("wiretap: could not save the license locally", err);
        }
        setKey(candidate.trim());
        setIsPro(true);
      } else {
        try {
          window.localStorage.removeItem(LICENSE_KEY);
          window.localStorage.removeItem(PRO_CACHE_KEY);
        } catch (err) {
          console.warn("wiretap: could not clear the license locally", err);
        }
        setKey(null);
        setIsPro(false);
        setError(result.reason ?? "That key doesn't look right.");
      }
      return result.valid;
    } catch {
      setError("Could not reach the license server, try again shortly.");
      return false;
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    let stored: string | null = null;
    let verifiedAt = 0;
    try {
      stored = window.localStorage.getItem(LICENSE_KEY);
      verifiedAt = Number(window.localStorage.getItem(PRO_CACHE_KEY) ?? 0);
    } catch (err) {
      console.warn("wiretap: license storage unavailable", err);
    }
    const fresh = Date.now() - verifiedAt < PRO_CACHE_MS;

    if (!stored) {
      setLoaded(true);
      return;
    }

    setKey(stored);
    if (fresh) {
      // Trust the cache short-term so we're not hitting Gumroad on every
      // page load, but every real analyzeTeam call is still re-verified
      // server-side regardless of this flag.
      setIsPro(true);
      setLoaded(true);
    } else {
      recheck(stored).finally(() => setLoaded(true));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const activate = useCallback((candidate: string) => recheck(candidate), [recheck]);

  const clearError = useCallback(() => setError(null), []);

  const deactivate = useCallback(() => {
    try {
      window.localStorage.removeItem(LICENSE_KEY);
      window.localStorage.removeItem(PRO_CACHE_KEY);
    } catch (err) {
      console.warn("wiretap: could not clear the license locally", err);
    }
    setKey(null);
    setIsPro(false);
  }, []);

  return { isPro, key, activate, deactivate, loaded, checking, error, clearError };
}

/* ------------------------------------------------------------------ *
 * Connected ESPN league
 *
 * Stores the league id and the user's own ESPN session cookies in
 * sessionStorage (they die with the tab), plus the last league snapshot
 * summary and which team is theirs. Every server call passes the cookies
 * through per request; they are never persisted server-side.
 * ------------------------------------------------------------------ */

const ESPN_KEY = "wiretap.espn-league.v1";

export interface EspnConnection {
  leagueId: string;
  espnS2: string;
  swid: string;
  teamId: number | null;
  summary: LeagueSummary | null;
}

export const EMPTY_CONNECTION: EspnConnection = {
  leagueId: "",
  espnS2: "",
  swid: "",
  teamId: null,
  summary: null,
};

export function useEspnConnection() {
  const [connection, setConnection] = useState<EspnConnection>(EMPTY_CONNECTION);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    try {
      // ESPN session cookies live in sessionStorage so they die with the tab
      // (defense in depth against XSS exfiltration). Migrate once from the
      // older localStorage location.
      const legacy = window.localStorage.getItem(ESPN_KEY);
      const raw = window.sessionStorage.getItem(ESPN_KEY) ?? legacy;
      if (raw) {
        setConnection({ ...EMPTY_CONNECTION, ...(JSON.parse(raw) as Partial<EspnConnection>) });
        if (legacy) {
          window.sessionStorage.setItem(ESPN_KEY, legacy);
          window.localStorage.removeItem(ESPN_KEY);
        }
      }
    } catch {
      /* ignore unreadable storage */
    }
    setLoaded(true);
  }, []);

  const save = useCallback((patch: Partial<EspnConnection>) => {
    setConnection((prev) => {
      const next = { ...prev, ...patch };
      try {
        window.sessionStorage.setItem(ESPN_KEY, JSON.stringify(next));
      } catch {
        /* storage unavailable */
      }
      return next;
    });
  }, []);

  const clear = useCallback(() => {
    try {
      window.sessionStorage.removeItem(ESPN_KEY);
      window.localStorage.removeItem(ESPN_KEY);
    } catch {
      /* storage unavailable */
    }
    setConnection(EMPTY_CONNECTION);
  }, []);

  /** Credentials to hand to server functions, or null when not connected. */
  const cred: LeagueCred | null =
    connection.summary && connection.leagueId
      ? { leagueId: connection.leagueId, espnS2: connection.espnS2, swid: connection.swid }
      : null;

  return { connection, cred, save, clear, loaded };
}
