import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { ArrowLeftRight, Plus, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { toast } from "sonner";

import { FormatSelector } from "@/components/wire/Controls";
import { Page, ProxyNote, SectionLabel } from "@/components/wire/Shell";
import { ProFeatureSection } from "@/components/wire/ProFeatureSection";
import { SosSection } from "@/components/wire/SosSection";
import { Skeleton } from "@/components/ui/skeleton";
import { FORMAT_LABEL, type ScoringFormat } from "@/lib/ranking";
import { useEspnConnection, usePro } from "@/lib/league-store";
import { teamColor } from "@/lib/team-colors";
import { analyzeTrade } from "@/lib/trade";
import { cn } from "@/lib/utils";
import { getWatchlistPlayers, searchPlayers } from "@/lib/waivers.functions";

export const Route = createFileRoute("/trade")({
  head: () => ({
    meta: [
      { title: "Trade Analyzer — Compare Multi-Player Fantasy Trades" },
      {
        name: "description",
        content:
          "Compare fantasy football trades of any size side by side on projections, rostered percentage, last-season production, trend and strength of schedule before you send the offer.",
      },
      { property: "og:title", content: "Wire Tap Trade Analyzer" },
      {
        property: "og:description",
        content:
          "Multi-player trade comparison with a clear verdict on which side of the deal wins.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: TradePage,
});

type Pick = { id: string; name: string; team: string | null; position: string };

const TRADE_KEY = "wiretap.trade.v1";

function PlayerSearch({
  slotLabel,
  exclude,
  onAdd,
}: {
  slotLabel: string;
  exclude: string[];
  onAdd: (p: Pick) => void;
}) {
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();
  const { key } = usePro();

  useEffect(() => {
    if (query.trim().length < 2) {
      setDebounced("");
      return;
    }
    const t = setTimeout(() => setDebounced(query), 200);
    return () => clearTimeout(t);
  }, [query]);

  const {
    data: results,
    isFetching,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["player-search", debounced, key ?? ""],
    queryFn: () => searchPlayers({ data: { query: debounced, licenseKey: key ?? "" } }),
    enabled: debounced.trim().length >= 2,
    staleTime: 1000 * 60 * 5,
  });

  // A failed search keeps the previous successful `results` in the cache,
  // so without this gate the stale listbox (and Enter-to-add) would stay
  // live under the error card, offering players for the wrong query.
  const visible = isError ? undefined : results?.filter((r) => !exclude.includes(r.id));
  // While the 200 ms debounce hasn't caught up (or the fresh search is
  // still in flight), `visible` still holds the previous query's players —
  // the same staleness the Enter handler already guards against.
  const stale = debounced.trim() !== query.trim() || isFetching;
  const open = query.trim().length >= 2;
  const hasResults = open && !!visible && visible.length > 0;

  useEffect(() => {
    setActive(0);
  }, [query, results]);

  const select = (p: NonNullable<typeof visible>[number]) => {
    onAdd(p);
    setQuery("");
  };

  const optionId = (index: number) => `${listId}-option-${index}`;
  const activeId =
    visible && visible.length > 0 ? optionId(Math.min(active, visible.length - 1)) : undefined;

  return (
    <div className="space-y-2">
      <div className="relative">
        <input
          type="search"
          inputMode="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            const count = visible?.length ?? 0;

            if (e.key === "Escape") {
              if (query.length === 0) return;
              e.preventDefault();
              setQuery("");
              return;
            }

            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              if (count === 0) return;
              e.preventDefault();
              setActive((i) => {
                const current = Math.min(i, count - 1);
                return e.key === "ArrowDown"
                  ? Math.min(current + 1, count - 1)
                  : Math.max(current - 1, 0);
              });
              return;
            }

            if (e.key !== "Enter" || query.trim().length === 0) return;
            // Don't add from a stale list: while the 200 ms debounce hasn't
            // caught up (or the fresh search is still in flight), `visible`
            // still holds the previous query's players.
            if (stale) return;
            const picked = visible?.[Math.min(active, count - 1)];
            if (picked) select(picked);
          }}
          placeholder="Add a player by name…"
          maxLength={100}
          role="combobox"
          aria-label={`${slotLabel} — add a player`}
          aria-autocomplete="list"
          aria-expanded={hasResults}
          aria-controls={hasResults ? listId : undefined}
          aria-activedescendant={hasResults ? activeId : undefined}
          className="w-full rounded-lg border border-border bg-background px-3 pr-9 py-2 text-xs font-medium outline-none placeholder:text-muted-foreground/70 focus:border-action"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery("")}
            aria-label="Clear search"
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" strokeWidth={2.5} aria-hidden="true" />
          </button>
        )}
      </div>
      {query.trim().length === 1 && (
        <p className="text-[11px] text-muted-foreground">Type at least 2 characters to search.</p>
      )}
      {query.trim().length >= 2 && (
        <div className="space-y-1">
          {isFetching && (
            <span className="sr-only" role="status">
              Searching players…
            </span>
          )}
          {isFetching && !results && <Skeleton className="h-8 rounded-lg" aria-hidden="true" />}
          {isError && !isFetching && (
            <div className="rounded-xl border border-border bg-card p-4">
              <p className="text-xs text-muted-foreground">
                Couldn't search players — check your connection.
              </p>
              <button
                type="button"
                onClick={() => refetch()}
                disabled={isFetching}
                className="mt-3 rounded bg-action px-4 py-2 text-xs font-bold uppercase text-action-foreground disabled:opacity-50"
              >
                Try again
              </button>
            </div>
          )}
          {visible?.length === 0 && (
            <p className="text-[11px] text-muted-foreground">
              {results && results.length > 0
                ? "Already on one side of the trade."
                : "No player matches that name — check the spelling."}
            </p>
          )}
          {visible && visible.length > 0 && (
            <div role="listbox" id={listId} className="space-y-1">
              {visible.map((r, i) => {
                const isActive = i === Math.min(active, visible.length - 1);
                return (
                  <button
                    key={r.id}
                    type="button"
                    role="option"
                    id={optionId(i)}
                    aria-selected={isActive}
                    onClick={() => {
                      // Same guard as Enter: a click on the stale listbox
                      // would add a player for the previous query.
                      if (stale) return;
                      select(r);
                    }}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-lg border border-border bg-background px-2.5 py-2 text-left",
                      isActive && "bg-secondary ring-1 ring-action",
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <Plus
                        aria-hidden="true"
                        className="size-3 shrink-0 text-action"
                        strokeWidth={3}
                      />
                      <span className="truncate text-xs font-bold">{r.name}</span>
                    </span>
                    <span className="shrink-0 text-[10px] font-bold uppercase text-muted-foreground">
                      {r.team ?? "FA"} • {r.position}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function SidePicker({
  slotLabel,
  players,
  exclude,
  onChange,
}: {
  slotLabel: string;
  players: Pick[];
  exclude: string[];
  onChange: Dispatch<SetStateAction<Pick[]>>;
}) {
  return (
    <div className="space-y-2 rounded-xl border border-border bg-card p-3">
      <div className="flex items-center justify-between">
        <p className="text-[9px] font-black uppercase tracking-wider text-muted-foreground">
          {slotLabel}
        </p>
        <div className="flex items-center gap-2">
          {players.length > 1 && (
            <button
              type="button"
              onClick={() => {
                const snapshot = players;
                onChange([]);
                toast.info(`Cleared ${players.length} players from the trade.`, {
                  action: {
                    label: "Undo",
                    // Merge the cleared players back into whatever is on the
                    // side now — restoring the snapshot verbatim would wipe
                    // any players added while the toast was up.
                    onClick: () =>
                      onChange((prev) => [
                        ...snapshot.filter((s) => !prev.some((x) => x.id === s.id)),
                        ...prev,
                      ]),
                  },
                });
              }}
              className="text-[9px] font-black uppercase text-muted-foreground underline"
            >
              Clear
            </button>
          )}
          <p className="text-[9px] font-bold uppercase text-muted-foreground">
            {players.length === 0
              ? "No players yet"
              : `${players.length} player${players.length === 1 ? "" : "s"}`}
          </p>
        </div>
      </div>

      {players.map((p, idx) => {
        const color = teamColor(p.team);
        return (
          <div
            key={p.id}
            className="flex items-center justify-between gap-2 rounded-lg border-2 bg-background p-2.5"
            style={{ borderColor: color, boxShadow: `0 0 0 1px ${color}44` }}
          >
            <div className="min-w-0">
              <p className="truncate font-display text-base uppercase leading-none">{p.name}</p>
              <p className="mt-0.5 text-[10px] font-bold uppercase text-muted-foreground">
                {p.team ?? "Free agent"} • {p.position}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                onChange((prev) => prev.filter((x) => x.id !== p.id));
                toast.info(`Removed ${p.name} from the trade.`, {
                  action: {
                    label: "Undo",
                    // Re-insert into the current side at the old position
                    // (clamped) instead of restoring the pre-removal list,
                    // which would undo any edits made since.
                    onClick: () =>
                      onChange((prev) => {
                        if (prev.some((x) => x.id === p.id)) return prev;
                        const at = Math.min(idx, prev.length);
                        return [...prev.slice(0, at), p, ...prev.slice(at)];
                      }),
                  },
                });
              }}
              aria-label={`Remove ${p.name}`}
              className="shrink-0 rounded-lg border border-border p-1.5 text-muted-foreground"
            >
              <X aria-hidden="true" className="size-4" strokeWidth={3} />
            </button>
          </div>
        );
      })}

      <PlayerSearch
        slotLabel={slotLabel}
        exclude={exclude}
        onAdd={(p) => onChange((prev) => (prev.some((x) => x.id === p.id) ? prev : [...prev, p]))}
      />
    </div>
  );
}

function TradePage() {
  const [format, setFormat] = useState<ScoringFormat>("ppr");
  const [a, setA] = useState<Pick[]>([]);
  const [b, setB] = useState<Pick[]>([]);
  // The two sides survive leaving the page — every other builder surface
  // in the app persists to localStorage, and the trade page was the one
  // that didn't, so a half-built comparison vanished on navigation.
  const [sidesLoaded, setSidesLoaded] = useState(false);
  useEffect(() => {
    const readSides = () => {
      try {
        const raw = window.localStorage.getItem(TRADE_KEY);
        if (!raw) {
          // Key removed (or storage cleared) in another tab — adopt the
          // empty trade instead of resurrecting this tab's stale sides
          // on its next write.
          setA([]);
          setB([]);
          return;
        }
        const parsed = JSON.parse(raw) as { a?: unknown; b?: unknown };
        // Storage is untrusted (older app versions, partial writes,
        // manual edits): the old all-or-nothing check let one malformed
        // entry wipe a whole side, while an empty or >100-char id passed
        // through and failed the server's watchlistInput validation for
        // the entire trade, and duplicates collided React keys and
        // double-counted in the analysis. Drop malformed entries
        // individually, dedupe across both sides (first side wins), cap
        // at the server's 500-id limit, and normalize team/position so
        // rows never render "undefined".
        const seen = new Set<string>();
        const sanitize = (v: unknown): Pick[] => {
          if (!Array.isArray(v)) return [];
          const picks: Pick[] = [];
          for (const p of v) {
            if (seen.size >= 500) break;
            if (!p || typeof p !== "object") continue;
            const { id, name, team, position } = p as Partial<Pick>;
            if (typeof id !== "string" || id.length === 0 || id.length > 100) continue;
            if (typeof name !== "string" || name.trim().length === 0) continue;
            if (typeof position !== "string" || position.trim().length === 0) continue;
            if (seen.has(id)) continue;
            seen.add(id);
            picks.push({
              id,
              name,
              team: typeof team === "string" && team.length > 0 ? team : null,
              position,
            });
          }
          return picks;
        };
        setA(sanitize(parsed?.a));
        setB(sanitize(parsed?.b));
      } catch {
        /* corrupted or unavailable storage — start empty */
      }
    };
    readSides();
    setSidesLoaded(true);
    // Another tab editing the trade must not be wiped by this tab's next
    // write from stale state — adopt its sides when storage changes.
    const onStorage = (e: StorageEvent) => {
      if (e.key === TRADE_KEY || e.key === null) readSides();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  useEffect(() => {
    if (!sidesLoaded) return;
    try {
      window.localStorage.setItem(TRADE_KEY, JSON.stringify({ a, b }));
    } catch {
      /* ignore */
    }
  }, [a, b, sidesLoaded]);
  const { isPro, key, loaded: proLoaded } = usePro();
  const { connection, loaded: connectionLoaded } = useEspnConnection();
  // Once a format is picked in the selector below, that choice wins.
  const [formatChosen, setFormatChosen] = useState(false);
  const appliedLeagueFormat = useRef(false);

  // A connected league dictates scoring, so start from its format rather than
  // the PPR fallback. Applied once as a default only — it never replaces a
  // format the user has already selected here.
  useEffect(() => {
    if (appliedLeagueFormat.current || formatChosen || !connectionLoaded) return;
    const leagueFormat = connection.summary?.format;
    if (!leagueFormat) return;
    appliedLeagueFormat.current = true;
    setFormat(leagueFormat);
  }, [connectionLoaded, connection.summary?.format, formatChosen]);

  const ids = [...a, ...b].map((p) => p.id);
  const both = a.length > 0 && b.length > 0;

  const { data, isPending, isError, error, refetch, isFetching } = useQuery({
    queryKey: ["trade", format, ids.join(","), key ?? ""],
    queryFn: () =>
      getWatchlistPlayers({ data: { ids, format, licenseKey: key ?? "", requirePro: true } }),
    enabled: both && isPro,
    staleTime: 1000 * 60 * 10,
    retry: (count, err) => !(err as Error)?.message?.includes("PRO_REQUIRED") && count < 2,
  });

  const sideA = a.map((p) => data?.find((d) => d.id === p.id)).filter((p) => !!p);
  const sideB = b.map((p) => data?.find((d) => d.id === p.id)).filter((p) => !!p);
  const ready = both && !!data && sideA.length === a.length && sideB.length === b.length;
  const analysis = ready ? analyzeTrade(sideA, sideB, format) : null;
  // A failed refresh keeps the last comparison on screen with its own stale
  // note above it, so the full error card only shows when there is no
  // comparison to fall back on — except a lapsed license, which stays visible
  // because it explains why the refresh failed.
  const showComparisonError = isError && (!data || String(error).includes("PRO_REQUIRED"));

  const colorA = teamColor(a[0]?.team ?? null);
  const colorB = teamColor(b[0]?.team ?? null);

  if (!proLoaded) {
    return (
      <Page format={format}>
        <span className="sr-only" role="status">
          Loading trade analyzer…
        </span>
        <Skeleton className="h-64 w-full" aria-hidden="true" />
      </Page>
    );
  }

  if (!isPro) {
    return (
      <Page format={format}>
        <ProFeatureSection
          icon={<ArrowLeftRight aria-hidden="true" className="size-7" strokeWidth={2.5} />}
          title="Trade Analyzer"
          description="Stack players on each side and get a data-backed verdict on any trade — projections, rostered %, proven production, momentum, and upcoming matchups compared side by side."
          benefits={[
            {
              title: "Verdict up front",
              body: "Win, lose, or even — with the math shown, not a gut feel.",
            },
            {
              title: "Side-by-side metrics",
              body: "Projections, rostered %, production, and momentum compared line by line.",
            },
            {
              title: "Schedule-aware",
              body: "Upcoming matchups factor into every comparison.",
            },
            {
              title: "Any package size",
              body: "1-for-1 swaps or full multi-player blockbusters.",
            },
          ]}
          preview={
            <>
              <p className="text-[10px] font-black uppercase tracking-wider">Verdict</p>
              <p className="font-display text-2xl uppercase leading-none">You win this trade</p>
              <p className="text-xs opacity-80">
                Your side outscores theirs by 4.2 pts/week on projections with the softer upcoming
                schedule.
              </p>
              <div className="space-y-1.5 pt-1">
                {["Projections", "Rostered %", "Momentum"].map((label) => (
                  <div key={label} className="flex items-center justify-between text-xs">
                    <span className="font-bold">{label}</span>
                    <span className="h-1.5 w-24 rounded-full bg-secondary" />
                  </div>
                ))}
              </div>
            </>
          }
          feature="Trade Analyzer"
        />
      </Page>
    );
  }

  return (
    <Page format={format}>
      <section className="space-y-1">
        <h1 className="flex items-center gap-2 font-display text-3xl uppercase leading-none">
          <ArrowLeftRight aria-hidden="true" className="size-7 text-action" strokeWidth={2.5} />
          Trade Analyzer
        </h1>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Stack any number of players on each side — 1-for-1 or a full package — and compare
          projections, rostered %, proven production, momentum and upcoming matchups.
        </p>
      </section>

      <FormatSelector
        value={format}
        onChange={(v) => {
          setFormatChosen(true);
          setFormat(v);
        }}
      />

      <section className="space-y-3">
        <SectionLabel>The two sides</SectionLabel>
        <SidePicker slotLabel="You give up" players={a} exclude={ids} onChange={setA} />
        <div className="flex items-center justify-center">
          <button
            type="button"
            aria-label="Swap sides"
            disabled={a.length === 0 && b.length === 0}
            onClick={() => {
              setA(b);
              setB(a);
            }}
            className="rounded-full border border-border bg-card p-2 text-muted-foreground disabled:opacity-40"
          >
            <ArrowLeftRight aria-hidden="true" className="size-4" strokeWidth={3} />
          </button>
        </div>
        <SidePicker slotLabel="You get back" players={b} exclude={ids} onChange={setB} />
      </section>

      {!both && (
        <p className="rounded-xl border border-border bg-card p-4 text-xs text-muted-foreground">
          Add at least one player to each side to see the comparison and a verdict.
        </p>
      )}

      {both && isPending && (
        <div className="space-y-3">
          <span className="sr-only" role="status">
            Loading comparison…
          </span>
          <Skeleton className="h-24 rounded-xl" aria-hidden="true" />
          <Skeleton className="h-64 rounded-xl" aria-hidden="true" />
        </div>
      )}

      {both && showComparisonError && (
        <div role="status" className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs text-muted-foreground">
            Player data is unavailable right now. Try again in a moment.
          </p>
          <button
            className="mt-2 rounded bg-action px-4 py-2 text-xs font-bold uppercase text-action-foreground disabled:opacity-50"
            onClick={() => refetch()}
            disabled={isFetching}
          >
            Try again
          </button>
        </div>
      )}

      {both && isError && data && !showComparisonError && (
        <div role="status" className="rounded-xl border border-border bg-card p-3">
          <p className="text-xs text-muted-foreground">
            Couldn&apos;t refresh just now — showing the last comparison.{" "}
            <button
              type="button"
              onClick={() => refetch()}
              disabled={isFetching}
              className="font-bold text-turf underline disabled:opacity-50"
            >
              Try again
            </button>
          </p>
        </div>
      )}

      {both &&
        data &&
        !showComparisonError &&
        !ready &&
        (() => {
          const missing = [...a, ...b].filter((p) => !data.find((d) => d.id === p.id));
          const names = missing.map((p) => p.name).join(", ");
          return (
            <div className="rounded-xl border border-border bg-card p-4">
              <p className="text-xs text-muted-foreground">
                No current data for {names} — swap them out to compare.
              </p>
              <button
                className="mt-2 rounded bg-action px-4 py-2 text-xs font-bold uppercase text-action-foreground disabled:opacity-50"
                onClick={() => refetch()}
                disabled={isFetching}
              >
                Try again
              </button>
            </div>
          );
        })()}

      {analysis && !showComparisonError && (
        <>
          <section
            role="status"
            className={cn(
              "rounded-xl border-2 p-4",
              analysis.verdict.side === "even"
                ? "border-border bg-card"
                : "bg-depth text-depth-foreground",
            )}
            style={
              analysis.verdict.side === "even"
                ? undefined
                : { borderColor: analysis.verdict.side === "a" ? colorA : colorB }
            }
          >
            <p className="text-[10px] font-black uppercase tracking-wider text-action">Verdict</p>
            <p className="mt-1 font-display text-2xl uppercase leading-none">
              {analysis.verdict.headline}
            </p>
            <p className="mt-2 text-xs leading-relaxed opacity-80">{analysis.verdict.detail}</p>
          </section>

          <section className="space-y-2">
            <SectionLabel>Side by side · {FORMAT_LABEL[format]}</SectionLabel>
            <div className="overflow-hidden rounded-xl border border-border bg-card">
              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 border-b border-border px-3 py-2">
                <p className="truncate text-[11px] font-black uppercase" style={{ color: colorA }}>
                  {sideA.map((p) => p.name).join(" + ")}
                </p>
                <span className="text-[9px] font-black uppercase text-muted-foreground">vs</span>
                <p
                  className="truncate text-right text-[11px] font-black uppercase"
                  style={{ color: colorB }}
                >
                  {sideB.map((p) => p.name).join(" + ")}
                </p>
              </div>
              {analysis.metrics.map((m) => (
                <div key={m.label} className="border-b border-border/60 px-3 py-2 last:border-b-0">
                  <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                    <p
                      className={cn(
                        "truncate font-display text-base uppercase leading-none tabular-nums",
                        m.winner === -1 ? "text-turf" : "text-muted-foreground",
                      )}
                    >
                      {m.aText}
                      {m.winner === -1 && <span className="sr-only">, wins this matchup</span>}
                    </p>
                    <p className="text-center text-[9px] font-black uppercase tracking-wider text-muted-foreground">
                      {m.label}
                    </p>
                    <p
                      className={cn(
                        "truncate text-right font-display text-base uppercase leading-none tabular-nums",
                        m.winner === 1 ? "text-turf" : "text-muted-foreground",
                      )}
                    >
                      {m.bText}
                      {m.winner === 1 && <span className="sr-only">, wins this matchup</span>}
                    </p>
                  </div>
                  <p className="mt-1 text-center text-[9px] leading-snug text-muted-foreground/80">
                    {m.hint}
                  </p>
                </div>
              ))}
            </div>
          </section>

          <section className="grid gap-3 sm:grid-cols-2">
            {[...sideA, ...sideB].map((p) => (
              <div key={p.id} className="rounded-xl border border-border bg-card p-3">
                <p className="font-display text-base uppercase leading-none">{p.name}</p>
                <p className="mt-1 text-[11px] leading-snug text-muted-foreground">{p.reason}</p>
                <SosSection sos={p.sos} />
              </div>
            ))}
          </section>

          <ProxyNote />
        </>
      )}
    </Page>
  );
}
