import type { RosterEntry } from "./weakness";

// Undo for a roster-changing action, merged against the CURRENT roster
// instead of restoring the stale pre-action snapshot verbatim (which wiped
// any add/remove/starter-toggle made while the toast was up). Players the
// action added are dropped, players it removed come back in their old
// order, and interim edits win: interim adds stay, interim removals stay
// removed, and an interim starter toggle keeps its new value.
export function undoRoster(
  current: RosterEntry[],
  before: RosterEntry[],
  after: RosterEntry[],
): RosterEntry[] {
  const currentById = new Map(current.map((r) => [r.id, r]));
  const afterById = new Map(after.map((r) => [r.id, r]));
  const beforeIds = new Set(before.map((r) => r.id));
  const result: RosterEntry[] = [];
  for (const entry of before) {
    const cur = currentById.get(entry.id);
    const aft = afterById.get(entry.id);
    // Present after the action but gone now: removed in the interim.
    if (aft && !cur) continue;
    // Starter flipped in the interim: keep the user's newer choice.
    result.push(cur && aft && cur.starter !== aft.starter ? cur : entry);
  }
  for (const cur of current) {
    // Added in the interim (in neither snapshot): keep it.
    if (!afterById.has(cur.id) && !beforeIds.has(cur.id)) result.push(cur);
  }
  return result.slice(0, 40);
}

// A league pull replaces the roster, but the editor stays live while it
// runs: edits made in flight must survive the landing. Interim adds are
// kept after the pulled players, interim removals stay removed even if
// ESPN still lists them, and an interim starter toggle wins.
export function mergePulledRoster(
  current: RosterEntry[],
  atStart: RosterEntry[],
  pulled: RosterEntry[],
): RosterEntry[] {
  const currentById = new Map(current.map((r) => [r.id, r]));
  const atStartById = new Map(atStart.map((r) => [r.id, r]));
  const pulledIds = new Set(pulled.map((r) => r.id));
  const result: RosterEntry[] = [];
  for (const entry of pulled) {
    const start = atStartById.get(entry.id);
    const cur = currentById.get(entry.id);
    if (start && !cur) continue;
    result.push(
      start && cur && cur.starter !== start.starter ? { ...entry, starter: cur.starter } : entry,
    );
  }
  for (const cur of current) {
    if (!atStartById.has(cur.id) && !pulledIds.has(cur.id)) result.push(cur);
  }
  return result.slice(0, 40);
}
