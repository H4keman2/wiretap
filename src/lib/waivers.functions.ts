import { createServerFn } from "@tanstack/react-start";

import { findHandcuffs, type HandcuffSuggestion } from "./handcuffs";
import { findInjuredStarters, type InjuryAlert } from "./injuries";
import { requireValidLicense } from "./license.server";
import { suggestLineup } from "./lineup";
import {
  projectPoints,
  rankWaiverPool,
  replacementBaseline,
  type RankedPlayer,
  type RealPosition,
  type ScoringFormat,
  type SlotPosition,
} from "./ranking";
import {
  analyzeRoster,
  type LeagueConfig,
  type PositionVerdict,
  type RosterEntry,
} from "./weakness";

import type { LeagueCred } from "./league.functions";
import type { PlayerStat } from "./ranking";
import type { InjuryFeed } from "./espn-injuries.server";
import type { LeagueSnapshot } from "./espn-league.server";
import {
  analyzeInput,
  matchRosterInput,
  recommendationInput,
  searchInput,
  watchlistInput,
} from "./validation";
import { normalizePlayerName as normalizeName } from "./names";

export interface RecommendationInput {
  format: ScoringFormat;
  slot: SlotPosition;
  maxOwnership: number;
  /** When present, availability comes from this ESPN league instead of national ownership. */
  league?: LeagueCred | null;
  /** Required when `league` is set — league-scoped filtering is a Pro feature. */
  licenseKey?: string;
}

/**
 * Swap national ownership for the user's own league: drop everyone rostered
 * by any team in that league, and mark the rest as genuinely free there.
 * National ownership is kept alongside as an interest signal.
 */
async function applyLeagueAvailability(
  pool: PlayerStat[],
  league: LeagueCred,
  /** Pre-fetched snapshot — pass it when the caller already fetched in parallel. */
  snap?: LeagueSnapshot,
): Promise<PlayerStat[]> {
  const { getLeagueSnapshot, playerKey } = await import("./espn-league.server");
  const s = snap ?? (await getLeagueSnapshot(league));
  const rostered = new Set(s.rosteredKeys);
  return pool
    .filter((p) => !rostered.has(playerKey(p.name, p.position)))
    .map((p) => ({
      ...p,
      nationalOwnership: p.ownership,
      ownership: 0,
      ownershipSource: "league" as const,
    }));
}

/**
 * Overlay live injury tags onto the (long-cached) player pool so a player
 * ruled out — or cleared to play — changes rankings and injury alerts on the
 * next refresh instead of at the next pool rebuild.
 */
async function withLiveInjuries(
  pool: PlayerStat[],
  /** Pre-fetched feed — pass it when the caller already fetched in parallel. */
  feed?: InjuryFeed,
): Promise<{ pool: PlayerStat[]; injuryUpdatedAt: number }> {
  const { getInjuryFeed, injuryKey } = await import("./espn-injuries.server");
  const f = feed ?? (await getInjuryFeed());
  if (f.byKey.size === 0) return { pool, injuryUpdatedAt: f.fetchedAt };
  const fresh = pool.map((p) => {
    const k = injuryKey(p.name, p.position);
    if (!f.byKey.has(k)) return p;
    const injury = f.byKey.get(k) ?? null;
    return injury === p.injury ? p : { ...p, injury };
  });
  return { pool: fresh, injuryUpdatedAt: f.fetchedAt };
}

/** Throttle the free read endpoints so this app can't be scripted as a free ESPN/Sleeper proxy. */
async function checkReadRateLimit(): Promise<void> {
  const { isReadRateLimited } = await import("./license-guard.server");
  if (isReadRateLimited()) {
    throw new Error("Too many requests — slow down and try again in a minute.");
  }
}

export const getRecommendations = createServerFn({ method: "GET" })
  .inputValidator((data: unknown) => recommendationInput.parse(data))
  .handler(async ({ data }): Promise<RankedPlayer[]> => {
    await checkReadRateLimit();
    // League-scoped availability is a Pro feature — anonymous callers only get
    // the national pool.
    if (data.league?.leagueId) await requireValidLicense(data.licenseKey ?? "");
    const league = data.league?.leagueId ? data.league : null;
    const { getPlayerPool } = await import("./players.server");
    const { getInjuryFeed } = await import("./espn-injuries.server");
    // Pool, injury feed, and league snapshot are independent — fetch them in
    // parallel, then overlay synchronously. A cold cache costs the max of the
    // three latencies, not the sum.
    const [pool, feed, snap] = await Promise.all([
      getPlayerPool(),
      getInjuryFeed(),
      league
        ? import("./espn-league.server").then((m) => m.getLeagueSnapshot(league))
        : Promise.resolve(null),
    ]);
    const { pool: base } = await withLiveInjuries(pool, feed);
    const finalPool = snap && league ? await applyLeagueAvailability(base, league, snap) : base;
    // No `limit` here — show every eligible player under the threshold, not
    // just a top handful. rankWaiverPool still applies its own hard ceiling.
    return rankWaiverPool(finalPool, {
      format: data.format,
      slot: data.slot,
      maxOwnership: data.league?.leagueId ? 101 : data.maxOwnership,
    });
  });

export const getWatchlistPlayers = createServerFn({ method: "GET" })
  .inputValidator((data: unknown) => watchlistInput.parse(data))
  .handler(async ({ data }): Promise<RankedPlayer[]> => {
    await checkReadRateLimit();
    if (data.requirePro) await requireValidLicense(data.licenseKey ?? "");
    if (data.ids.length === 0) return [];
    const { getPlayerPool } = await import("./players.server");
    const { scorePlayer } = await import("./ranking");
    const pool = await getPlayerPool();
    // Same live-injury overlay as the home page and team analyzer — without
    // it a player ruled OUT after the pool build shows no tag (and an
    // undiscounted projection) here while the home page shows the tag.
    const { pool: livePool } = await withLiveInjuries(pool);
    const wanted = new Set(data.ids);
    const order = new Map(data.ids.map((id, i) => [id, i]));
    return livePool
      .filter((p) => wanted.has(p.id))
      .map((p) => scorePlayer(p, data.format))
      .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  });

export const searchPlayers = createServerFn({ method: "GET" })
  .inputValidator((data: unknown) => searchInput.parse(data))
  .handler(
    async ({
      data,
    }): Promise<Array<{ id: string; name: string; team: string | null; position: string }>> => {
      await checkReadRateLimit();
      // Player search powers the Pro-only trade analyzer and team analyzer.
      await requireValidLicense(data.licenseKey ?? "");
      const q = data.query.trim().toLowerCase();
      if (q.length < 2) return [];
      const { getPlayerPool } = await import("./players.server");
      const pool = await getPlayerPool();
      return pool
        .filter((p) => p.name.toLowerCase().includes(q))
        .sort((a, b) => b.ownership - a.ownership)
        .slice(0, 8)
        .map((p) => ({ id: p.id, name: p.name, team: p.team, position: p.position }));
    },
  );

/** Recognized trailing position hints a pasted roster line might carry (e.g. "David Montgomery RB"). */
const POSITION_HINTS: Record<string, RealPosition> = {
  QB: "QB",
  RB: "RB",
  WR: "WR",
  TE: "TE",
  K: "K",
  PK: "K",
  DST: "DEF",
  DEF: "DEF",
  DE: "DEF",
};

function parseImportLine(raw: string): { name: string; hint: RealPosition | null } {
  // Bulk-import lines commonly look like "Name", "Name, RB", "Name - RB", or
  // "Name (RB)" when pasted straight out of another platform's roster page.
  const cleaned = raw.replace(/[,()]/g, " ").trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length > 1) {
    const last = parts[parts.length - 1]!.toUpperCase();
    const hint = POSITION_HINTS[last];
    if (hint) return { name: parts.slice(0, -1).join(" "), hint };
  }
  return { name: cleaned, hint: null };
}

export interface RosterMatchResult {
  /** The original pasted line, so the UI can show what it was matched from. */
  query: string;
  /** False when we couldn't confidently match a real player record. */
  matched: boolean;
  /** A real player id when matched; a stable `manual-*` fallback id otherwise. */
  id: string;
  name: string;
  team: string | null;
  /** Best-guess position — from the matched record, or a parsed hint. Null when we truly can't tell. */
  position: RealPosition | null;
}

/**
 * Bulk-import matcher for the "paste your roster" flow. Each non-empty line
 * is matched independently against the player pool by name (with an
 * optional trailing position hint to disambiguate, e.g. "David Montgomery
 * RB"). A line that can't be confidently matched still comes back as a
 * usable roster entry — `matched: false` with a manual fallback id — so the
 * caller can add it (flagged for review) instead of silently dropping it.
 */
export const matchRosterPlayers = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) => matchRosterInput.parse(data))
  .handler(async ({ data }): Promise<RosterMatchResult[]> => {
    const { getPlayerPool } = await import("./players.server");
    const pool = await getPlayerPool();

    return data.lines
      .map((raw) => raw.trim())
      .filter(Boolean)
      .map((raw) => {
        const { name, hint } = parseImportLine(raw);
        const q = normalizeName(name);
        const candidates = hint ? pool.filter((p) => p.position === hint) : pool;

        const exact = q ? candidates.find((p) => normalizeName(p.name) === q) : undefined;
        const chosen =
          exact ??
          (q
            ? candidates
                .filter((p) => {
                  const n = normalizeName(p.name);
                  return n.includes(q) || q.includes(n);
                })
                .sort((a, b) => b.ownership - a.ownership)[0]
            : undefined);

        if (chosen) {
          return {
            query: raw,
            matched: true,
            id: chosen.id,
            name: chosen.name,
            team: chosen.team,
            position: chosen.position,
          };
        }

        return {
          query: raw,
          matched: false,
          id: `manual-${(name || raw).trim().toLowerCase()}`,
          name: name || raw,
          team: null,
          position: hint,
        };
      });
  });

export interface AnalyzeInput {
  format: ScoringFormat;
  config: LeagueConfig;
  roster: RosterEntry[];
  maxOwnership: number;
  overrideSlot?: SlotPosition | null;
  /** When present, waiver targets come from this ESPN league's free agents. */
  league?: LeagueCred | null;
  /** Required. Verified server-side on every call — this is the real paywall. */
  licenseKey: string;
}

/** Projected weekly points for one roster entry, and whether it came from a real matched player record. */
export interface RosterPoint {
  id: string;
  projection: number;
  matched: boolean;
}

export interface AnalyzeOutput {
  verdicts: PositionVerdict[];
  targetSlot: SlotPosition;
  recommendations: RankedPlayer[];
  /** Per-roster-entry projection, for the "team average" stat and lineup tools. */
  rosterPoints: RosterPoint[];
  /** The point-optimal starter set given the league's slots — feeds "Auto-set lineup". */
  suggestedStarterIds: string[];
  /** Direct backups to rostered starters, available on the wire. */
  handcuffs: HandcuffSuggestion[];
  /** Starters carrying an injury tag, with the best substitution for each. */
  injuryAlerts: InjuryAlert[];
  /** When the injury tags behind these alerts were last read from ESPN. */
  injuryUpdatedAt: number;
}

export const analyzeTeam = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) => analyzeInput.parse(data))
  .handler(async ({ data }): Promise<AnalyzeOutput> => {
    // Gate here, not just in the UI. A direct call to this function with no
    // or bad license bypassed the paywall entirely before this check existed.
    await requireValidLicense(data.licenseKey);

    const { getPlayerPool } = await import("./players.server");
    const { getInjuryFeed } = await import("./espn-injuries.server");
    const [freshPool, feed] = await Promise.all([getPlayerPool(), getInjuryFeed()]);
    const { pool, injuryUpdatedAt } = await withLiveInjuries(freshPool, feed);
    const stats = new Map(pool.map((p) => [p.id, p]));

    const verdicts = analyzeRoster(data.roster, stats, data.config, data.format);
    const targetSlot = data.overrideSlot ?? verdicts[0]?.slot ?? "RB";

    const rosterPoints: RosterPoint[] = data.roster.map((r) => {
      const s = stats.get(r.id);
      return {
        id: r.id,
        projection: s
          ? projectPoints(s, data.format)
          : replacementBaseline(r.position, data.format) * 0.9,
        matched: !!s,
      };
    });

    const suggestedStarterIds = suggestLineup(data.roster, stats, data.config, data.format);
    const handcuffs = findHandcuffs(data.roster, pool);
    const handcuffOfById = new Map(handcuffs.map((h) => [h.handcuff.id, h.starterName]));

    const rosterIds = new Set(data.roster.map((r) => r.id));
    const available = pool.filter((p) => !rosterIds.has(p.id));
    const wire = data.league?.leagueId
      ? await applyLeagueAvailability(available, data.league)
      : available;
    // Handcuffs are computed from the full pool (starter lookup needs it),
    // but a backup already rostered in the connected league isn't pickable.
    const wireIds = new Set(wire.map((p) => p.id));
    const availableHandcuffs = handcuffs.filter((h) => wireIds.has(h.handcuff.id));
    const recommendations = rankWaiverPool(wire, {
      format: data.format,
      slot: targetSlot,
      maxOwnership: data.league?.leagueId ? 101 : data.maxOwnership,
    }).map((p) => ({ ...p, handcuffOf: handcuffOfById.get(p.id) ?? null }));

    // Wire substitutes must respect connected-league availability, like
    // recommendations and handcuffs — a player rostered in your league
    // isn't pickable even if nationally unowned.
    const injuryAlerts = findInjuredStarters(
      data.roster,
      stats,
      wire,
      data.config,
      data.format,
      Math.max(data.maxOwnership, 60),
    );

    return {
      verdicts,
      targetSlot,
      recommendations,
      rosterPoints,
      suggestedStarterIds,
      handcuffs: availableHandcuffs,
      injuryAlerts,
      injuryUpdatedAt,
    };
  });
