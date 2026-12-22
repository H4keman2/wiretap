import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Copy, Gavel, Trophy, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { PositionSelector } from "@/components/wire/Controls";
import { Page, SectionLabel } from "@/components/wire/Shell";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { suggestBid, useBids } from "@/lib/bids";
import { getLeagueBudget } from "@/lib/league.functions";
import { useEspnConnection, usePro } from "@/lib/league-store";
import type { RankedPlayer, SlotPosition } from "@/lib/ranking";
import { teamColor } from "@/lib/team-colors";
import { cn } from "@/lib/utils";
import { getRecommendations } from "@/lib/waivers.functions";

export const Route = createFileRoute("/bids")({
  head: () => ({
    meta: [
      { title: "Waiver Bid Planner — FAAB Budget & Best Pickup | Wire Tap" },
      {
        name: "description",
        content:
          "See your ESPN league's remaining FAAB budget, the free agents available to you, the best pickup and a suggested bid for each player.",
      },
      { property: "og:title", content: "Wire Tap Waiver Bid Planner" },
      {
        property: "og:description",
        content:
          "Plan FAAB bids against your real league budget with a suggested amount for every free agent.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: BidsPage,
});

function BidsPage() {
  const { connection, cred, loaded } = useEspnConnection();
  const format = connection.summary?.format ?? "ppr";
  const teamId = connection.teamId;
  const [slot, setSlot] = useState<SlotPosition>("RB");
  const { bids, loaded: bidsLoaded, upsert, remove, clear } = useBids();
  const availableRef = useRef<HTMLElement>(null);
  const { isPro, key, loaded: proLoaded } = usePro();

  const budget = useQuery({
    queryKey: ["league-budget", cred?.leagueId, teamId, key],
    queryFn: () => getLeagueBudget({ data: { ...cred!, teamId: teamId!, licenseKey: key ?? "" } }),
    enabled: proLoaded && isPro && !!key && !!cred && teamId !== null,
    staleTime: 1000 * 60 * 3,
    retry: (count, err) => !(err as Error)?.message?.includes("PRO_REQUIRED") && count < 2,
  });

  const players = useQuery({
    queryKey: ["bid-players", cred?.leagueId, format, slot, key ?? ""],
    queryFn: () =>
      getRecommendations({
        data: { format, slot, maxOwnership: 101, league: cred, licenseKey: key ?? "" },
      }),
    enabled: !!cred,
    staleTime: 1000 * 60,
    retry: (count, err) => !(err as Error)?.message?.includes("PRO_REQUIRED") && count < 2,
  });

  const needsPro =
    (proLoaded && !isPro) ||
    (budget.isError && (budget.error as Error).message.includes("PRO_REQUIRED")) ||
    (players.isError && (players.error as Error).message.includes("PRO_REQUIRED"));

  // Wait for saved bids too: until localStorage hydrates, bids is [] and the
  // Planned stat would paint $0 before flipping to the real total.
  if (!loaded || !bidsLoaded)
    return (
      <Page format={format}>
        <span className="sr-only" role="status">
          Loading your bids…
        </span>
        <Skeleton className="h-40 w-full" aria-hidden="true" />
      </Page>
    );

  if (!cred || teamId === null) {
    const noCredential = !cred;
    return (
      <Page format={format}>
        <Header />
        <div className="rounded-2xl border border-border bg-card p-6 text-center">
          <p className="font-bold">
            {noCredential ? "Connect your ESPN league first" : "Pick your team first"}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            {noCredential
              ? "Wire Tap reads your budget and your league's free agents from ESPN. Connect your league and pick your team in Settings."
              : "Wire Tap reads your budget and your league's free agents for your team. Pick your team with the team picker in Settings."}
          </p>
          <Button asChild className="mt-4 bg-action text-action-foreground hover:bg-action/90">
            <Link to="/settings">Go to Settings</Link>
          </Button>
        </div>
      </Page>
    );
  }

  const b = budget.data;
  const total = b?.total ?? null;
  const remaining = b?.remaining ?? null;
  const planned = bids.reduce((s, x) => s + x.amount, 0);
  const left = remaining === null ? null : remaining - planned;
  /**
   * A successful budget load with no total means the league runs waivers by
   * priority order, so planned bids carry no dollars. Still-loading, errored and
   * not-yet-run loads stay treated as FAAB so a transient failure never hides
   * amounts the user already saved.
   */
  const hasFaab = !(budget.isSuccess && total === null);

  const list = (players.data ?? []).slice(0, 15);
  const best = list[0];

  const suggest = (p: RankedPlayer) =>
    total !== null && remaining !== null ? suggestBid(p, total, remaining) : 0;
  /** What's already planned for this player, so the form shows that instead of the guess. */
  const savedBid = (id: string) => bids.find((x) => x.id === id)?.amount ?? null;

  const copyAll = async () => {
    const text = bids
      .map((x) => `${x.name} (${x.position} · ${x.team ?? "FA"})${hasFaab ? ` — $${x.amount}` : ""}`)
      .join("\n");
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Bids copied — enter them in ESPN");
    } catch {
      toast.error("Couldn't copy. Select the list and copy it manually.");
    }
  };

  return (
    <Page format={format}>
      <Header />

      <section className="grid grid-cols-3 gap-3" aria-label="Your budget">
        {needsPro ? (
          <div className="col-span-3 rounded-xl border border-action/40 bg-action/5 p-4 text-sm">
            <p className="font-bold">Live league budget is a Pro feature</p>
            <p className="mt-1 text-muted-foreground">
              Upgrade to read your remaining FAAB straight from ESPN.
            </p>
            <Link to="/pro" className="mt-2 inline-block font-bold text-turf underline">
              Get Pro — $4.99
            </Link>
          </div>
        ) : budget.isLoading ? (
          <>
            <span className="sr-only" role="status">Loading budget…</span>
            <Skeleton className="col-span-3 h-20" aria-hidden="true" />
          </>
        ) : budget.isError && !budget.data ? (
          <div className="col-span-3 rounded-xl border border-destructive/40 p-4 text-sm text-destructive">
            <p>
              Couldn't load your league budget — check your connection, or try again in a moment.
            </p>
            <Button
              size="sm"
              className="mt-2 bg-action font-bold uppercase tracking-tight text-action-foreground"
              onClick={() => budget.refetch()}
              disabled={budget.isFetching}
            >
              Try again
            </Button>
          </div>
        ) : total === null ? (
          <p className="col-span-3 rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
            Your league doesn't use a waiver budget — waivers run by priority order. The best pickup
            below still applies.
          </p>
        ) : remaining === null ? (
          <div className="col-span-3 rounded-xl border border-destructive/40 p-4 text-sm text-destructive">
            <p>
              Couldn't load your league budget — check your connection, or try again in a moment.
            </p>
            <Button
              size="sm"
              className="mt-2 bg-action font-bold uppercase tracking-tight text-action-foreground"
              onClick={() => budget.refetch()}
              disabled={budget.isFetching}
            >
              Try again
            </Button>
          </div>
        ) : (
          <>
            <Stat label="Remaining" value={`$${remaining.toLocaleString()}`} strong />
            <Stat label="Planned" value={`$${planned.toLocaleString()}`} />
            <Stat
              label="After bids"
              value={left !== null && left < 0 ? `-$${Math.abs(left).toLocaleString()}` : `$${left?.toLocaleString()}`}
              warn={left !== null && left < 0}
            />
          </>
        )}
      </section>
      {/* A failed background refresh keeps the cached strip above; the note
          says so instead of letting the stale budget read as current. The
          PRO_REQUIRED case never reaches here — needsPro renders the Pro
          card above instead. */}
      {budget.isError && budget.data && (
        <div role="status" className="rounded-xl border border-border bg-card p-3">
          <p className="text-xs text-muted-foreground">
            Couldn&apos;t refresh just now — showing the last budget figures.{" "}
            <button
              type="button"
              onClick={() => budget.refetch()}
              disabled={budget.isFetching}
              className="font-bold text-turf underline disabled:opacity-50"
            >
              Try again
            </button>
          </p>
        </div>
      )}
      {left !== null && left < 0 && (
        <p role="status" className="px-1 text-xs font-bold text-destructive">
          You're ${Math.abs(left).toLocaleString()} over budget — lower some planned bids before waivers run.
        </p>
      )}
      {remaining === 0 && (
        <p role="status" className="px-1 text-xs text-muted-foreground">
          Your FAAB budget is fully spent — any new bid will go over budget.
        </p>
      )}
      {b && total !== null && (
        <p className="-mt-5 px-1 text-xs text-muted-foreground">
          {b.teamName} · spent ${b.spent.toLocaleString()} of ${total.toLocaleString()} this season
        </p>
      )}

      <div className="space-y-3">
        <SectionLabel>Position</SectionLabel>
        <PositionSelector value={slot} onChange={setSlot} />
      </div>

      {/* Best is drawn from players.data, which survives a failed background
          refetch — hide the callout while the query is in error so a stale
          "best pickup" never sits above the "data unavailable" card. */}
      {best && !players.isError && (
        <section
          className="rounded-xl border-2 bg-card p-5"
          style={{ borderColor: teamColor(best.team) }}
          aria-label="Best pickup"
        >
          <div className="flex items-center gap-2 text-xs font-black uppercase tracking-widest text-action">
            <Trophy aria-hidden="true" className="size-4" /> Best pickup
          </div>
          <p className="mt-2 font-display text-2xl uppercase">{best.name}</p>
          <p className="text-sm text-muted-foreground">
            {best.position} · {best.team ?? "FA"} · {best.projection.toFixed(1)} pts proj · score{" "}
            {best.score.toFixed(1)}
          </p>
          <p className="mt-2 text-sm">{best.reason}</p>
          <BidForm
            key={best.id}
            player={best}
            suggested={suggest(best)}
            existing={savedBid(best.id)}
            left={left}
            hasBudget={total !== null}
            budgetLoading={!budget.isSuccess}
            onSave={(amount) => {
              upsert({
                id: best.id,
                name: best.name,
                position: best.position,
                team: best.team,
                amount,
                suggested: suggest(best),
                at: Date.now(),
              });
              if (total === null) toast.success(`Added ${best.name} to your list`);
              else toast.success(`Planned $${amount} on ${best.name}`);
            }}
          />
        </section>
      )}

      {bids.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <SectionLabel>Your planned bids</SectionLabel>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={copyAll}>
                <Copy aria-hidden="true" className="size-4" /> Copy
              </Button>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button size="sm" variant="ghost">
                    Clear
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Clear all planned bids?</AlertDialogTitle>
                    <AlertDialogDescription>
                      This removes all {bids.length} planned bid{bids.length === 1 ? "" : "s"} from
                      this device. You can undo it from the confirmation that follows.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      className={cn(buttonVariants({ variant: "destructive" }))}
                      onClick={() => {
                        const snapshot = bids;
                        clear();
                        toast.info("Planned bids cleared.", {
                          action: {
                            label: "Undo",
                            onClick: () => {
                              // upsert prepends, so restore in reverse to keep the original order.
                              [...snapshot].reverse().forEach((b) => upsert(b));
                            },
                          },
                        });
                        requestAnimationFrame(() => availableRef.current?.focus());
                      }}
                    >
                      Clear all
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          </div>
          <ul className="space-y-2">
            {bids.map((x) => (
              <li
                key={x.id}
                className="flex items-center justify-between rounded-xl border border-border bg-card px-4 py-3"
              >
                <span className="text-sm font-bold">
                  {x.name}{" "}
                  <span className="font-normal text-muted-foreground">
                    {x.position} · {x.team ?? "FA"}
                  </span>
                </span>
                <span className="flex items-center gap-3">
                  {hasFaab && (
                    <span className="font-display text-lg">${x.amount.toLocaleString()}</span>
                  )}
                  <button
                    aria-label={`Remove bid on ${x.name}`}
                    onClick={() => {
                      remove(x.id);
                      toast.info(`Removed bid on ${x.name}.`, {
                        action: {
                          label: "Undo",
                          onClick: () => upsert(x),
                        },
                      });
                    }}
                    className="text-muted-foreground"
                  >
                    <X aria-hidden="true" className="size-4" />
                  </button>
                </span>
              </li>
            ))}
          </ul>
          <p className="px-1 text-xs text-muted-foreground">
            Wire Tap can't place bids for you — copy these and enter them on ESPN before waivers
            run.
          </p>
        </section>
      )}

      <section ref={availableRef} tabIndex={-1} className="space-y-3 outline-none">
        <SectionLabel>Available in your league</SectionLabel>
        {/* A failed background refresh keeps the cached list below; the note
            says so instead of letting the stale ranking read as current. The
            PRO_REQUIRED case never reaches here — needsPro renders the Pro
            card above instead. */}
        {players.isError && players.data && (
          <div role="status" className="rounded-xl border border-border bg-card p-3">
            <p className="text-xs text-muted-foreground">
              Couldn&apos;t refresh just now — showing the last free agents.{" "}
              <button
                type="button"
                onClick={() => players.refetch()}
                disabled={players.isFetching}
                className="font-bold text-turf underline disabled:opacity-50"
              >
                Try again
              </button>
            </p>
          </div>
        )}
        {needsPro ? (
          <div className="rounded-xl border border-action/40 bg-action/5 p-4 text-sm">
            <p className="font-bold">Live league free agents is a Pro feature</p>
            <p className="mt-1 text-muted-foreground">
              Upgrade to see who's actually free in your league, with a suggested bid for each.
            </p>
            <Link to="/pro" className="mt-2 inline-block font-bold text-turf underline">
              Get Pro — $4.99
            </Link>
          </div>
        ) : players.isLoading ? (
          <>
            <span className="sr-only" role="status">Loading players…</span>
            <Skeleton className="h-60 w-full" aria-hidden="true" />
          </>
        ) : players.isError && !players.data ? (
          <div className="rounded-xl border border-border bg-card p-4">
            <p role="alert" className="text-sm text-muted-foreground">
              Player data is unavailable right now. Try again in a moment.
            </p>
            <button
              className="mt-2 rounded bg-action px-4 py-2 text-xs font-bold uppercase text-action-foreground disabled:opacity-50"
              onClick={() => players.refetch()}
              disabled={players.isFetching}
            >
              Try again
            </button>
          </div>
        ) : !players.isError && list.length === 0 ? (
          <p className="text-sm text-muted-foreground">No free agents found at this position.</p>
        ) : !players.isError && list.length === 1 ? (
          <p className="text-sm text-muted-foreground">
            That is the only free agent at this position — it is the best pickup above.
          </p>
        ) : (
          <>
            {(players.data?.length ?? 0) > 15 && (
              <p className="text-xs text-muted-foreground">
                Showing the top 15 free agents at this position.
              </p>
            )}
            <ul className="space-y-2">
              {list.slice(1).map((p) => (
              <li
                key={p.id}
                className="rounded-xl border border-border bg-card p-4"
                style={{ borderLeft: `4px solid ${teamColor(p.team)}` }}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <p className="font-bold">{p.name}</p>
                  <p className="text-xs text-muted-foreground">score {p.score.toFixed(1)}</p>
                </div>
                <p className="text-xs text-muted-foreground">
                  {p.position} · {p.team ?? "FA"} · {p.projection.toFixed(1)} pts proj
                  {p.injury ? ` · ${p.injury}` : ""}
                </p>
                <BidForm
                  player={p}
                  suggested={suggest(p)}
                  existing={savedBid(p.id)}
                  left={left}
                  hasBudget={total !== null}
                    budgetLoading={!budget.isSuccess}
                  onSave={(amount) => {
                    upsert({
                      id: p.id,
                      name: p.name,
                      position: p.position,
                      team: p.team,
                      amount,
                      suggested: suggest(p),
                      at: Date.now(),
                    });
                    if (total === null) toast.success(`Added ${p.name} to your list`);
                    else toast.success(`Planned $${amount} on ${p.name}`);
                  }}
                />
              </li>
            ))}
          </ul>
          </>
        )}
      </section>
    </Page>
  );
}

function Header() {
  return (
    <div>
      <h1 className="flex items-center gap-2 font-display text-3xl uppercase">
        <Gavel aria-hidden="true" className="size-7 text-action" /> Waiver bids
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Your budget, who's free in your league, and what to bid.
      </p>
    </div>
  );
}

function Stat({
  label,
  value,
  strong,
  warn,
}: {
  label: string;
  value: string;
  strong?: boolean;
  warn?: boolean;
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-3 text-center">
      <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">
        {label}
      </p>
      <p
        className={`font-display text-2xl ${warn ? "text-destructive" : strong ? "text-action" : ""}`}
      >
        {value}
      </p>
    </div>
  );
}

function BidForm({
  player,
  suggested,
  existing,
  left,
  hasBudget,
  budgetLoading,
  onSave,
}: {
  player: RankedPlayer;
  suggested: number;
  /** Amount already planned for this player, or null when nothing is saved. */
  existing: number | null;
  /** Budget left after all planned bids (null while loading/errored). */
  left: number | null;
  hasBudget: boolean;
  /** True while the budget outcome is unknown (loading, or not yet enabled). */
  budgetLoading: boolean;
  onSave: (amount: number) => void;
}) {
  const saved = existing !== null && existing > 0 ? existing : null;
  const [value, setValue] = useState<string>(saved !== null ? String(saved) : "");
  const [touched, setTouched] = useState(false);
  // Saved bids arrive a beat after this form mounts (storage read), so catch up
  // once they land — unless the user has already started typing. Clearing works
  // the same way: removing the saved bid must not leave its amount in the field,
  // or "Plan bid" would silently re-save the bid that was just removed.
  useEffect(() => {
    if (!touched) setValue(saved !== null ? String(saved) : "");
  }, [saved, touched]);
  /**
   * While the budget outcome is unknown, show an inert placeholder instead of
   * the priority-league form: total is null both while loading and in a
   * priority league, so the "Add to list" form would flash and then flip to
   * "Plan bid" — and a tap during the flash would save a $0 bid. An errored
   * load is unknown too (total is null there as well), so without the
   * placeholder the form would render as "Add to list" and save a $0 bid.
   */
  if (budgetLoading) {
    return (
      <div className="mt-3 flex items-center gap-2" aria-hidden="true">
        <div className="relative w-24">
          <span
            aria-hidden="true"
            className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground"
          >
            $
          </span>
          <Input disabled placeholder="—" className="pl-6" />
        </div>
        <Button size="sm" disabled>
          Plan bid
        </Button>
      </div>
    );
  }
  const amount = value === "" ? (saved ?? suggested) : Math.max(0, Math.round(Number(value) || 0));
  /** A typed $0 is not a bid. Only the dollar field can produce one. */
  const tooLow = hasBudget && amount === 0;
  /**
   * Headroom for this player: what's left after planned bids, plus this
   * player's own saved amount (re-planning replaces it, so it isn't spent
   * twice). Warns at the point of entry; saving is never blocked.
   */
  const overBudget = hasBudget && !tooLow && left !== null && amount > left + (saved ?? 0);
  return (
    <form
      className="mt-3 flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (Number(value) % 1 !== 0) {
          toast.error("Bids are whole dollars — no cents.");
          return;
        }
        if (tooLow) return;
        onSave(amount);
        setValue("");
      }}
    >
      {hasBudget && (
        <div className="relative w-24">
          <span
            aria-hidden="true"
            className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground"
          >
            $
          </span>
          <Input
            aria-label={`Bid amount in dollars on ${player.name}`}
            inputMode="numeric"
            maxLength={9}
            className="pl-6"
            placeholder={String(saved ?? suggested)}
            value={value}
            onChange={(e) => {
              setTouched(true);
              const cleaned = e.target.value.replace(/[^0-9.]/g, "");
              const dot = cleaned.indexOf(".");
              setValue(
                dot === -1
                  ? cleaned
                  : cleaned.slice(0, dot + 1) + cleaned.slice(dot + 1).replace(/\./g, ""),
              );
            }}
          />
        </div>
      )}
      <Button type="submit" size="sm" disabled={tooLow}>
        {hasBudget ? "Plan bid" : "Add to list"}
      </Button>
      {hasBudget && tooLow && (
        <span role="status" className="text-xs font-bold text-destructive">
          {suggested === 0 && value === "" ? "Your FAAB budget is spent" : "Enter an amount above $0"}
        </span>
      )}
      {hasBudget && !tooLow && overBudget && (
        <span role="status" className="text-xs font-bold text-destructive">
          Over your remaining budget
        </span>
      )}
      {hasBudget && !tooLow && saved !== null && (
        <span className="text-xs text-muted-foreground">Saved ${saved.toLocaleString()}</span>
      )}
      {hasBudget && !tooLow && saved === null && (
        <span className="text-xs text-muted-foreground">Suggested ${suggested.toLocaleString()}</span>
      )}
    </form>
  );
}
