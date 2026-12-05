import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Eye, EyeOff } from "lucide-react";

import { Page } from "@/components/wire/Shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { lovable } from "@/integrations/lovable/index";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/auth")({
  head: () => ({
    meta: [
      { title: "Sign in — Wire Tap" },
      {
        name: "description",
        content: "Sign in to your Wire Tap account.",
      },
      { property: "og:title", content: "Sign in to Wire Tap" },
      {
        property: "og:description",
        content: "Sign in to Wire Tap.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) navigate({ to: "/" });
    });
  }, [navigate]);

  /** Supabase surfaces raw API strings; map the common ones to plain language. */
  function friendlyAuthError(err: unknown): string {
    const message = err instanceof Error ? err.message : "";
    if (message.includes("Invalid login credentials"))
      return "That email and password don't match — check them and try again.";
    if (message.includes("User already registered"))
      return "An account with that email already exists — sign in instead.";
    if (message.includes("Email not confirmed"))
      return "Check your email for the confirmation link, then sign in.";
    if (message.includes("only request this after") || message.includes("Too many requests"))
      return "Too many tries — wait a minute and try again.";
    return "That didn't work — try again.";
  }

  async function handleEmail(e: React.FormEvent) {
    e.preventDefault();
    const cleanEmail = email.trim();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (mode === "signup") {
        const { data, error: err } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: { emailRedirectTo: `${window.location.origin}/` },
        });
        if (err) throw err;
        if (!data.session) {
          setNotice("Check your email for a confirmation link, then come back and sign in.");
          return;
        }
      } else {
        const { error: err } = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
        if (err) throw err;
      }
      navigate({ to: "/" });
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleGoogle() {
    setBusy(true);
    setError(null);
    try {
      const result = await lovable.auth.signInWithOAuth("google", {
        redirect_uri: window.location.origin,
      });
      if (result.error) {
        setError("Google sign-in didn't complete. Try again.");
        return;
      }
      if (result.redirected) return;
      navigate({ to: "/" });
    } catch {
      // A throw (network failure, blocked popup/redirect) used to leave the
      // button disabled forever with no error shown — same shape as
      // handleEmail's catch, so the form stays usable.
      setError("Google sign-in didn't complete. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page format="ppr">
      <section className="mx-auto max-w-sm space-y-5 rounded-xl border border-border bg-card p-5">
        <div>
          <h1 className="font-display text-2xl uppercase leading-none">
            {mode === "signin" ? "Sign in" : "Create an account"}
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            One account for Wire Tap — sign in to get started.
          </p>
        </div>

        <Button
          type="button"
          onClick={handleGoogle}
          disabled={busy}
          className="w-full font-bold uppercase tracking-tight"
        >
          Continue with Google
        </Button>

        <div className="flex items-center gap-3 text-[10px] font-black uppercase tracking-widest text-muted-foreground">
          <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
        </div>

        <form onSubmit={handleEmail} className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="email" className="text-[11px] font-black uppercase tracking-wide">
              Email
            </Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              inputMode="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="password" className="text-[11px] font-black uppercase tracking-wide">
              Password
            </Label>
            <div className="relative">
              <Input
                id="password"
                type={showPassword ? "text" : "password"}
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="pr-10"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="absolute right-1 top-1/2 h-8 w-8 -translate-y-1/2"
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
                onClick={() => setShowPassword((v) => !v)}
              >
                {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </Button>
            </div>
            {mode === "signup" && (
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                At least 6 characters
              </p>
            )}
          </div>
          <Button
            type="submit"
            variant="secondary"
            disabled={busy}
            className="w-full font-bold uppercase tracking-tight"
          >
            {mode === "signin" ? "Sign in with email" : "Sign up with email"}
          </Button>
        </form>

        {error && (
          <p role="alert" className="text-xs font-bold text-destructive">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="text-xs text-muted-foreground">
            {notice}
          </p>
        )}

        <button
          type="button"
          className="w-full text-[11px] font-bold uppercase tracking-wide text-turf underline"
          onClick={() => {
            setMode(mode === "signin" ? "signup" : "signin");
            setError(null);
            setNotice(null);
          }}
        >
          {mode === "signin" ? "Need an account? Sign up" : "Already have an account? Sign in"}
        </button>
      </section>
    </Page>
  );
}
