import { useMutation } from "@tanstack/react-query";
import { Bookmark, Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Link } from "@tanstack/react-router";

import { SectionLabel } from "./Shell";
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
import { Input } from "@/components/ui/input";
import { connectLeague, importLeagueRoster } from "@/lib/league.functions";
import { useEspnConnection, useLeagueProfile, usePro } from "@/lib/league-store";
import { mergePulledRoster, undoRoster } from "@/lib/roster-merge";
import { FORMAT_LABEL } from "@/lib/ranking";
import { cn } from "@/lib/utils";

/**
 * Guided "connect my real league" walkthrough.
 *
 * Step 1 — league ID (accepts a pasted ESPN league URL too)
 * Step 2 — private-league sign-in values, only when ESPN asks for them
 * Step 3 — pick your team and sync its roster into the analyzer
 */
export function LeagueConnect() {
  const { connection, cred, save, clear, loaded } = useEspnConnection();
  const { profile, update } = useLeagueProfile();
  const { isPro, key, loaded: proLoaded } = usePro();

  const [leagueId, setLeagueId] = useState("");
  const [espnS2, setEspnS2] = useState("");
  const [swid, setSwid] = useState("");
  const [showCookies, setShowCookies] = useState(false);
  const [connectFailed, setConnectFailed] = useState(false);
  const [syncFailed, setSyncFailed] = useState(false);

  // What was actually submitted, captured at submit time: the inputs stay
  // editable while connecting, so onSuccess reading live form state could
  // pair edited cookies with the fetched league summary.
  const submittedRef = useRef<{ espnS2: string; swid: string } | null>(null);

  const connect = useMutation({
    mutationFn: connectLeague,
    onSuccess: (summary) => {
      setConnectFailed(false);
      const nextLeagueId = summary.leagueId || connection.leagueId;
      save({
        leagueId: nextLeagueId,
        espnS2: submittedRef.current?.espnS2 || connection.espnS2,
        swid: submittedRef.current?.swid || connection.swid,
        summary,
        // Team ids are small integers that collide across leagues, so a team
        // picked in the old league must not carry over to a different one —
        // it would silently sync another team's roster. Keep it only when
        // reconnecting the same league.
        teamId: nextLeagueId === connection.leagueId ? connection.teamId : null,
      });
      update({ name: summary.name, format: summary.format, config: summary.config });
      toast.success(`Connected to ${summary.name}`);
    },
    onError: () => {
      toast.error("Could not read that league — double-check the league ID and sign-in values.");
      setConnectFailed(true);
      setShowCookies(true);
    },
  });

  // Latest roster for the sync landing and its Undo toast, which outlive
  // the render that created them (the roster can be edited in the
  // Analyzer, or another tab, while either is pending).
  const rosterRef = useRef(profile.roster);
  rosterRef.current = profile.roster;
  const syncAtStartRef = useRef(profile.roster);

  const sync = useMutation({
    mutationFn: importLeagueRoster,
    onMutate: () => {
      syncAtStartRef.current = rosterRef.current;
    },
    onSuccess: ({ entries, unmatched }) => {
      setSyncFailed(false);
      if (entries.length === 0) {
        toast.info("That team has no players on ESPN right now — your roster is unchanged.");
        return;
      }
      // Merge instead of replacing verbatim, mirroring the Analyzer pull:
      // edits made while the sync ran survive, and Undo merges against
      // the live roster instead of restoring a stale snapshot over them.
      const before = rosterRef.current;
      const merged = mergePulledRoster(before, syncAtStartRef.current, entries);
      update({ roster: merged });
      toast.success(
        unmatched.length
          ? `Synced ${entries.length} players — ${unmatched.length} need a manual check`
          : `Synced ${entries.length} players from your team`,
        {
          action: {
            label: "Undo",
            onClick: () => update({ roster: undoRoster(rosterRef.current, before, merged) }),
          },
        },
      );
    },
    onError: () => {
      toast.error("Couldn't pull that roster — check your league details in Settings.");
      setSyncFailed(true);
    },
  });

  const summary = connection.summary;

  // Pick up values handed over by the "Grab my ESPN login" bookmark. They
  // arrive in the URL hash (never sent to any server) and are wiped at once.
  useEffect(() => {
    const hash = window.location.hash;
    if (!hash.startsWith("#espn=")) return;
    try {
      const params = new URLSearchParams(decodeURIComponent(hash.slice(6)));
      const id = params.get("leagueId") ?? "";
      const s2 = params.get("s2") ?? "";
      const sw = params.get("swid") ?? "";
      // Slice to the server caps (validation.ts): values set here bypass
      // the inputs' maxLength, so an oversized bookmarklet payload would
      // fail connect with a generic error instead of just working.
      if (id) setLeagueId(id.replace(/[^\d]/g, "").slice(0, 64));
      if (s2) setEspnS2(s2.slice(0, 2000));
      if (sw) setSwid(sw.slice(0, 200));
      setShowCookies(true);
      toast.success(
        s2 && sw
          ? "ESPN details filled in — press Connect league"
          : "League ID filled in. ESPN hid your sign-in values; add them below if the league is private.",
      );
    } catch {
      toast.error("Couldn't read what the bookmark sent over.");
    }
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }, []);

  if (!loaded || !proLoaded) return null;

  if (!isPro) {
    return (
      <section className="space-y-3">
        <SectionLabel>Your ESPN league</SectionLabel>
        <div className="space-y-3 rounded-xl border border-action/50 bg-card p-4">
          <p className="font-display text-xl uppercase leading-none">
            League sync is a Pro feature
          </p>
          <p className="text-sm text-muted-foreground">
            Connecting your ESPN league unlocks real-ownership waiver data, roster sync and your
            live FAAB budget.
          </p>
          <Button asChild className="h-9 w-full">
            <Link to="/pro">Get Pro — $4.99</Link>
          </Button>
          <p className="text-[11px] text-muted-foreground">
            Already bought it? Enter your key in the Pro access section below.
          </p>
        </div>
      </section>
    );
  }

  /** ESPN league URLs carry the id as ?leagueId=123456 — accept a full paste. */
  const handleLeagueInput = (raw: string) => {
    const fromUrl = raw.match(/leagueId=(\d+)/i)?.[1];
    setLeagueId((fromUrl ?? raw.replace(/[^\d]/g, "")).slice(0, 64));
    setConnectFailed(false);
  };

  return (
    <section className="space-y-3">
      <SectionLabel>Your ESPN league</SectionLabel>

      {summary ? (
        <div className="space-y-4 rounded-xl border border-action/50 bg-card p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-display text-xl uppercase leading-none">{summary.name}</p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {summary.size} teams · {FORMAT_LABEL[summary.format]} · {summary.season} season ·{" "}
                {summary.rosteredCount} players rostered
                {summary.faabBudget ? ` · $${summary.faabBudget.toLocaleString()} FAAB` : ""}
              </p>
            </div>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="outline" size="sm" disabled={sync.isPending}>
                  Disconnect
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Disconnect your league?</AlertDialogTitle>
                  <AlertDialogDescription>
                    You will need to re-enter your league ID and ESPN sign-in values to sync again.
                    Your league profile settings stay saved.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    className={cn(buttonVariants({ variant: "destructive" }))}
                    onClick={() => {
                      clear();
                      // The dialog promises re-entry, so the form must come
                      // back empty — otherwise the typed league ID and ESPN
                      // sign-in values linger in the same component instance.
                      setLeagueId("");
                      setEspnS2("");
                      setSwid("");
                      setShowCookies(false);
                      setConnectFailed(false);
                      setSyncFailed(false);
                      toast.success("Back to league-wide numbers");
                    }}
                  >
                    Disconnect
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>

          <Step n={3} title="Pick your team and sync it" done={connection.teamId !== null}>
            {/* Locked while a sync runs: switching team (or disconnecting)
                mid-flight would let the old team's roster land afterward. */}
            <select
              id="my-team"
              aria-label="Which team is yours?"
              value={connection.teamId ?? ""}
              disabled={sync.isPending}
              onChange={(e) => {
                setSyncFailed(false);
                const nextTeamId = e.target.value === "" ? null : Number(e.target.value);
                if (nextTeamId !== null && nextTeamId !== connection.teamId) {
                  toast.info("Team changed — tap Sync my roster to pull the new team's players.");
                }
                save({ teamId: nextTeamId });
              }}
              className="h-9 w-full rounded-md border border-input bg-card px-2 text-sm font-bold"
            >
              <option value="">Choose your team…</option>
              {summary.teams.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.playerCount})
                </option>
              ))}
            </select>

            <Button
              className="mt-2 h-9 w-full"
              disabled={connection.teamId === null || sync.isPending || !cred}
              onClick={() => {
                if (!cred || connection.teamId === null) return;
                sync.mutate({
                  data: { ...cred, teamId: connection.teamId, licenseKey: key ?? "" },
                });
              }}
            >
              {sync.isPending ? "Syncing your roster…" : "Sync my roster into Wire Tap"}
            </Button>

            {syncFailed && (
              <p
                role="alert"
                className="mt-2 text-[11px] font-bold leading-relaxed text-destructive"
              >
                Couldn't pull that roster — try syncing again.
              </p>
            )}

            <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
              Waiver targets now show only players nobody in this league has rostered, scored with
              your league's own settings.
            </p>
          </Step>
        </div>
      ) : (
        <form
          className="space-y-4 rounded-xl border border-border bg-card p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (connect.isPending || !leagueId.trim()) return;
            submittedRef.current = { espnS2: espnS2.trim(), swid: swid.trim() };
            connect.mutate({
              data: {
                leagueId: leagueId.trim(),
                espnS2: espnS2.trim(),
                swid: swid.trim(),
                licenseKey: key ?? "",
              },
            });
          }}
        >
          <GrabBookmark />
          <Step n={1} title="Find your league ID" done={leagueId.trim().length > 0}>
            <Input
              id="league-id"
              aria-label="ESPN league ID"
              value={leagueId}
              onChange={(e) => handleLeagueInput(e.target.value)}
              placeholder="90273659"
              inputMode="numeric"
              className="h-9 text-sm"
            />
            <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
              Open your league on ESPN and copy the <span className="font-bold">leagueId</span>{" "}
              number from the address bar — or paste the whole link here and we'll pull it out.
            </p>
          </Step>

          <Step
            n={2}
            title="Private league? Add your sign-in values"
            done={Boolean(espnS2 && swid)}
          >
            {showCookies ? (
              <div className="space-y-3">
                <ol className="space-y-1 text-[11px] leading-relaxed text-muted-foreground">
                  <li>1. Sign in to ESPN in this browser.</li>
                  <li>2. Open developer tools → Application → Cookies → fantasy.espn.com.</li>
                  <li>
                    3. Copy <span className="font-bold">espn_s2</span> and{" "}
                    <span className="font-bold">SWID</span> below. They stay on this device only and
                    are never stored on our side.
                  </li>
                </ol>
                <Input
                  id="s2"
                  aria-label="espn_s2"
                  value={espnS2}
                  onChange={(e) => {
                    setEspnS2(e.target.value);
                    setConnectFailed(false);
                  }}
                  placeholder="espn_s2 — AEB..."
                  maxLength={2000}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  className="h-9 text-sm"
                />
                <Input
                  id="swid"
                  aria-label="SWID"
                  value={swid}
                  onChange={(e) => {
                    setSwid(e.target.value);
                    setConnectFailed(false);
                  }}
                  placeholder="SWID — {XXXXXXXX-XXXX-...}"
                  maxLength={200}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  className="h-9 text-sm"
                />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowCookies(true)}
                className="text-[11px] font-bold text-turf underline"
              >
                My league is private — show me how
              </button>
            )}
          </Step>

          <Step n={3} title="Connect and sync" done={false}>
            <Button
              type="submit"
              className="h-9 w-full"
              disabled={connect.isPending || !leagueId.trim()}
            >
              {connect.isPending ? "Reading your league…" : "Connect league"}
            </Button>
            {connectFailed && (
              <p
                role="alert"
                className="mt-2 text-[11px] font-bold leading-relaxed text-destructive"
              >
                Could not read that league — double-check the league ID and sign-in values.
              </p>
            )}
            <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
              Next you'll pick which team is yours, then pull its roster straight into the analyzer.
            </p>
          </Step>
        </form>
      )}
    </section>
  );
}

function Step({
  n,
  title,
  done,
  children,
}: {
  n: number;
  title: string;
  done: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="flex gap-3">
      <span
        className={cn(
          "mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border text-[11px] font-black",
          done
            ? "border-action bg-action text-action-foreground"
            : "border-border text-muted-foreground",
        )}
        aria-hidden
      >
        {done ? <Check className="size-3.5" /> : n}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-bold uppercase tracking-tight">
          <span className="sr-only">Step {n}: </span>
          {title}
          {done && <span className="sr-only"> (done)</span>}
        </p>
        <div className="mt-2">{children}</div>
      </div>
    </div>
  );
}

/** Builds the bookmarklet that reads ESPN values on fantasy.espn.com and sends them here. */
function bookmarkletCode(target: string) {
  const js = `(function(){var h=location.hostname;if(!/espn\\.com$/.test(h)){alert('Open your ESPN fantasy league page first, then click this bookmark.');return;}var c={};document.cookie.split(';').forEach(function(p){var i=p.indexOf('=');if(i>0)c[p.slice(0,i).trim()]=p.slice(i+1).trim();});var m=location.href.match(/leagueId=(\\d+)/i);var id=m?m[1]:'';if(!id){id=prompt('Wire Tap: what is your league ID?')||'';}var q=new URLSearchParams({leagueId:id,s2:decodeURIComponent(c.espn_s2||''),swid:decodeURIComponent(c.SWID||'')}).toString();location.href=${JSON.stringify(target)}+'#espn='+encodeURIComponent(q);})();`;
  return `javascript:${js}`;
}

function GrabBookmark() {
  const ref = useRef<HTMLAnchorElement>(null);
  const [code, setCode] = useState("");

  useEffect(() => {
    const c = bookmarkletCode(`${window.location.origin}/settings`);
    setCode(c);
    // React blocks javascript: links in JSX, so attach it directly.
    ref.current?.setAttribute("href", c);
  }, []);

  return (
    <div className="rounded-lg border border-action/40 bg-action/5 p-3">
      <p className="text-xs font-bold uppercase tracking-tight">Fastest way: grab it from ESPN</p>
      <ol className="mt-2 space-y-1 text-[11px] leading-relaxed text-muted-foreground">
        <li>1. Drag the button below onto your bookmarks bar (once).</li>
        <li>2. Open your league on fantasy.espn.com while signed in.</li>
        <li>3. Click the bookmark — you'll land back here with everything filled in.</li>
      </ol>
      <div className="mt-3 flex flex-wrap gap-2">
        <a
          ref={ref}
          onClick={(e) => {
            e.preventDefault();
            toast.info("Drag this button to your bookmarks bar instead of clicking it.");
          }}
          className="inline-flex h-9 cursor-grab items-center gap-1.5 rounded-md bg-action px-3 text-xs font-black uppercase text-action-foreground"
        >
          <Bookmark aria-hidden="true" className="size-3.5" /> Grab my ESPN login
        </a>
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(code);
              toast.success("Copied — make a new bookmark and paste this as its address.");
            } catch {
              toast.error("Couldn't copy. Drag the button instead.");
            }
          }}
          className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border px-3 text-xs font-bold"
        >
          <Copy aria-hidden="true" className="size-3.5" /> Copy instead
        </button>
      </div>
      <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
        On a phone, use "Copy instead" and save it as a bookmark. Values go straight to this device
        and are never stored on our side.
      </p>
    </div>
  );
}
