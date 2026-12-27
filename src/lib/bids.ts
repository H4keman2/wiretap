import { useCallback, useEffect, useState } from "react";

import type { RankedPlayer } from "./ranking";

/**
 * Suggested FAAB bid as a share of the season budget, driven by the Wire Tap
 * score, nudged up for rising players and down for injured ones, and never
 * more than what's left.
 */
const MIN_BID = 1;
/** Score -> budget share. Higher-scored targets are worth a bigger slice. */
const SHARE_BY_SCORE: Array<[minScore: number, share: number]> = [
  [8.5, 0.2], // elite target: a fifth of the budget
  [7.5, 0.13], // strong target
  [6.5, 0.08], // solid starter-quality
  [5.5, 0.04], // streamer / upside stash
  [4.5, 0.02], // deep dart throw
  [0, 0.01], // everyone else: token bid
];
/** Rising players get bid up; injured ones get discounted. */
const RISING_MULTIPLIER = 1.25;
const INJURED_MULTIPLIER = 0.6;

export function suggestBid(p: RankedPlayer, total: number, remaining: number): number {
  if (remaining <= 0) return 0;
  const share = SHARE_BY_SCORE.find(([min]) => p.score >= min)?.[1] ?? 0.01;
  let adjusted = share;
  if (p.trendLabel === "rising") adjusted *= RISING_MULTIPLIER;
  if (p.injury) adjusted *= INJURED_MULTIPLIER;
  return Math.max(MIN_BID, Math.min(remaining, Math.round(total * adjusted)));
}

export interface PlannedBid {
  id: string;
  name: string;
  position: string;
  team: string | null;
  amount: number;
  suggested: number;
  at: number;
}

const KEY = "wiretap.bids.v1";
const EVENT = "wiretap:bids";

function read(): PlannedBid[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    // Corrupted storage (valid JSON, wrong shape) must not brick the
    // Bids page — bids.tsx reduces over this array, so a non-array or a
    // malformed entry would throw at render. Drop malformed entries
    // individually: one bad entry (e.g. an amount that serialized as
    // null) must not take every other saved bid down with it.
    if (!Array.isArray(parsed)) return [];
    // Name/position are rendered verbatim (and in the copy-for-ESPN text),
    // so an entry missing them showed up as "undefined (undefined · FA)"
    // instead of being dropped like other malformed entries. Duplicate
    // ids would also collide as React keys; first one wins, matching
    // upsert's newest-first order.
    const seen = new Set<string>();
    return parsed
      .filter(
        (b): b is PlannedBid =>
          !!b &&
          typeof b === "object" &&
          typeof (b as PlannedBid).id === "string" &&
          (b as PlannedBid).id.length > 0 &&
          typeof (b as PlannedBid).name === "string" &&
          (b as PlannedBid).name.length > 0 &&
          typeof (b as PlannedBid).position === "string" &&
          (b as PlannedBid).position.length > 0 &&
          Number.isFinite((b as PlannedBid).amount) &&
          (b as PlannedBid).amount >= 0 &&
          (b as PlannedBid).amount <= 999_999_999,
      )
      .filter((b) => (seen.has(b.id) ? false : (seen.add(b.id), true)))
      .map((b) => ({
        ...b,
        team: typeof b.team === "string" ? b.team : null,
        suggested: Number.isFinite(b.suggested) ? b.suggested : b.amount,
        at: Number.isFinite(b.at) ? b.at : 0,
      }));
  } catch {
    /* corrupted or unavailable storage — start empty */
    return [];
  }
}

function write(bids: PlannedBid[]) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(bids));
  } catch {
    /* storage unavailable */
  }
  window.dispatchEvent(new Event(EVENT));
}

/** Bids you plan to enter in ESPN, saved on this device only. */
export function useBids() {
  const [bids, setBids] = useState<PlannedBid[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const sync = () => setBids(read());
    sync();
    setLoaded(true);
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  // Mutations re-read storage instead of building on this instance's state:
  // a second tab (or instance) may have saved bids since this one mounted,
  // and writing from the stale list wiped those bids from storage.
  const upsert = useCallback((bid: PlannedBid) => {
    write([bid, ...read().filter((b) => b.id !== bid.id)]);
  }, []);

  const remove = useCallback((id: string) => {
    write(read().filter((b) => b.id !== id));
  }, []);

  const clear = useCallback(() => write([]), []);

  return { bids, loaded, upsert, remove, clear };
}
