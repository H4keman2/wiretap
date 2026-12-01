import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";

import { FormatSelector, OwnershipSlider, PositionSelector } from "@/components/wire/Controls";
import { LIVE_REFRESH_MS, LiveStatusNote, useLiveWatch } from "@/components/wire/LiveWatch";
import { PlayerRow } from "@/components/wire/PlayerRow";

import { Hero, HowItWorks } from "@/components/wire/Hero";
import { OwnershipCompare } from "@/components/wire/OwnershipCompare";
import { Page, ProxyNote, SectionLabel } from "@/components/wire/Shell";
import { SosWarning } from "@/components/wire/SosWarning";
import { Skeleton } from "@/components/ui/skeleton";
import { useEspnConnection, usePro } from "@/lib/league-store";
import { useLiveUpdates } from "@/lib/live-updates-store";

import { FORMAT_LABEL, type ScoringFormat, type SlotPosition } from "@/lib/ranking";
import { getRecommendations } from "@/lib/waivers.functions";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Wire Tap — Fantasy Football Waiver Wire Targets" },
      {
        name: "description",
        content:
          "Browse ranked fantasy football waiver wire pickups by position and scoring format, filtered by how widely rostered each player is. No league login required.",
      },
      { property: "og:title", content: "Wire Tap — Waiver Wire Targets by Position" },
      {
        property: "og:description",
        content:
          "Ranked waiver pickups by position, scoring format, and availability threshold. Works with Sleeper, ESPN, Yahoo and NFL.com leagues.",
      },
    ],
  }),
  component: WaiverBrowser,
});

function WaiverBrowser() {
  const [format, setFormat] = useState<ScoringFormat>("ppr");
  const [slot, setSlot] = useState<SlotPosition>("RB");
  const [maxOwnership, setMaxOwnership] = useState(40);
  const { enabled: live } = useLiveUpdates();
  const { connection, cred, loaded: connectionLoaded } = useEspnConnection();
  const { isPro, key, loaded: proLoaded } = usePro();

  // A connected league dictates scoring — its own settings beat a guess.
  const leagueFormat = cred ? connection.summary?.format : null;
  const activeFormat = leagueFormat ?? format;

  const { data, isPending, isError, isFetching, dataUpdatedAt, refetch } = useQuery({
    queryKey: [
      "waivers",
      activeFormat,
      slot,
      maxOwnership,
      cred?.leagueId ?? "national",
      key ?? "",
    ],
    queryFn: () =>
      getRecommendations({
        data: { format: activeFormat, slot, maxOwnership, league: cred, licenseKey: key ?? "" },
      }),
    // Wait for the stored league to load: without this the first fetch runs
    // in the national PPR fallback and flashes wrong-format targets for a
    // connected league before the real query fires.
    enabled: connectionLoaded,
    staleTime: live ? 0 : 1000 * 60 * 10,
    refetchInterval: live ? LIVE_REFRESH_MS : false,
    refetchIntervalInBackground: false,
    retry: (count, err) => !(err as Error)?.message?.includes("PRO_REQUIRED") && count < 2,
  });

  const { newIds, lastUpdate } = useLiveWatch(
    data,
    `${activeFormat}|${slot}|${maxOwnership}|${cred?.leagueId ?? ""}`,
    live,
  );

  // The schedule week the SOS window currently opens on — the honest answer to
  // "is this current?", read off the data itself rather than a second fetch.
  const week = data?.find((p) => p.sos?.matchups?.length)?.sos?.matchups?.[0]?.week ?? null;

  // Hold the page on skeletons until the stored league is read, so connected
  // users never see the national pickers and Hero flip to the league banner.
  if (!connectionLoaded)
    return (
      <Page format={activeFormat}>
        <span className="sr-only" role="status">
          Loading waiver targets…
        </span>
        <Skeleton className="h-40 w-full" aria-hidden="true" />
        <div className="space-y-4">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-28 rounded-xl" aria-hidden="true" />
          ))}
        </div>
      </Page>
    );

  return (
    <Page format={activeFormat}>
      <SosWarning />

      <Hero
        week={week}
        poolSize={data?.length ?? null}
        updatedAt={dataUpdatedAt}
        connected={!!cred}
        isPro={proLoaded && isPro}
      />

      <section className="space-y-5" aria-label="Filters">
        {cred && connection.summary ? (
          <div className="rounded-xl border border-action/50 bg-card p-4">
            <p className="text-sm font-bold">{connection.summary.name}</p>
            <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
              Showing only players free in your league, scored with your league's{" "}
              {connection.summary.size}-team {FORMAT_LABEL[activeFormat]}{" "}
              settings.{" "}
              <Link to="/settings" className="font-bold text-turf underline">
                Change league
              </Link>
            </p>
          </div>
        ) : (
          <>
            <FormatSelector value={format} onChange={setFormat} />
            <OwnershipSlider value={maxOwnership} onChange={setMaxOwnership} />
          </>
        )}
        <PositionSelector value={slot} onChange={setSlot} />
        <LiveStatusNote
          enabled={live}
          isFetching={isFetching}
          lastUpdate={lastUpdate}
          newCount={newIds.size}
        />
      </section>

      <HowItWorks connected={!!cred} />

      <section id="targets" className="scroll-mt-32 space-y-4" aria-label="Waiver targets">
        <SectionLabel>
          {cred
            ? `${slot} free agents in your league`
            : `All ${slot} targets under ${maxOwnership}% owned`}
        </SectionLabel>

        {isPending && (
          <div className="space-y-4">
            <span className="sr-only" role="status">Loading waiver targets…</span>
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-28 rounded-xl" aria-hidden="true" />
            ))}
          </div>
        )}

        {isError && !data && (
          <div role="status" className="rounded-xl border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground">
              {cred
                ? "Couldn't read your league just now — check your league details in Settings, or try again in a moment."
                : "Player data is unavailable right now. Try again in a moment."}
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

        {!isError && data?.length === 0 && (
          <div className="rounded-xl border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground">
              {cred
                ? `Every ${slot} is already rostered in your league right now.`
                : `No ${slot} options under ${maxOwnership}% rostered. Raise the threshold to widen the pool.`}
            </p>
            {!cred && maxOwnership < 100 && (
              <button
                type="button"
                onClick={() => setMaxOwnership((v) => Math.min(100, v + 20))}
                className="mt-3 rounded bg-action px-4 py-2 text-xs font-bold uppercase text-action-foreground"
              >
                Widen pool
              </button>
            )}
          </div>
        )}

        {isError && data && (
          <div role="status" className="rounded-xl border border-border bg-card p-3">
            <p className="text-xs text-muted-foreground">
              Couldn&apos;t refresh just now — showing the last loaded targets.{" "}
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

        {data && data.length > 0 && (
          <div className="thin-scroll max-h-[640px] space-y-3 overflow-y-auto rounded-xl border border-border bg-card/40 p-3">
            {data.map((player, i) => (
              <PlayerRow
                key={player.id}
                player={player}
                rank={i + 1}
                format={activeFormat}
                isNew={newIds.has(player.id)}
              />
            ))}
          </div>
        )}

        <OwnershipCompare
          players={data}
          connected={!!cred}
          leagueName={connection.summary?.name ?? null}
        />
      </section>


      <ProxyNote />
    </Page>
  );
}
