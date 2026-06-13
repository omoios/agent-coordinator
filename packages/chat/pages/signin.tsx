import { useEffect, useState } from "react";
import { toast } from "sonner";
import { GithubIcon } from "@/components/github-icon";
import { AppShell } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  getConfig,
  getSession,
  signInEmail,
  signUpEmail,
  signInGithubUrl,
  type AppConfig,
  type SessionUser,
} from "@/lib/control-plane";

type Mode = "signin" | "signup";

// Read the `?return=` query param, validated as a same-origin path to avoid an
// open redirect. Must start with a single "/" — "//foo" is a protocol-relative
// external URL and is rejected. Anything else falls back to "/".
function safeReturnPath(): string {
  const raw = new URLSearchParams(window.location.search).get("return");
  if (raw && raw.startsWith("/") && !raw.startsWith("//")) return raw;
  return "/";
}

// Better Auth returns terse/opaque messages — a duplicate email is just
// "Failed to create user". Map the common cases to something actionable.
function friendlyAuthError(err: unknown, mode: Mode): string {
  const raw = err instanceof Error ? err.message : "";
  const lower = raw.toLowerCase();
  if (mode === "signup" && /failed to create user|already|exists|duplicate/.test(lower)) {
    return "That email is already registered — try signing in instead.";
  }
  if (lower.includes("password too short")) {
    return "Password must be at least 8 characters.";
  }
  if (mode === "signin" && /invalid|incorrect|not found|unauthor/.test(lower)) {
    return "Wrong email or password.";
  }
  return raw || (mode === "signup" ? "Could not create the account." : "Sign-in failed.");
}

export default function SignInPage() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [mode, setMode] = useState<Mode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Client-only: probe capabilities + current session. Failures degrade
  // gracefully so the page stays usable even if the worker is unreachable.
  useEffect(() => {
    getConfig().then(setConfig).catch((e) => setConfigError(String(e.message ?? e)));
    getSession().then((s) => setUser(s?.user ?? null)).catch(() => {});
  }, []);

  async function handleEmailSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      if (mode === "signup") {
        await signUpEmail({ email, password, name: name || email });
        toast.success("Account created — you're signed in.");
      } else {
        await signInEmail({ email, password });
        toast.success("Signed in.");
      }
      const s = await getSession();
      setUser(s?.user ?? null);
      if (s?.user) window.location.href = safeReturnPath();
    } catch (err) {
      const msg = friendlyAuthError(err, mode);
      setFormError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  }

  async function handleGithub() {
    setBusy(true);
    try {
      const url = await signInGithubUrl(window.location.origin + safeReturnPath());
      window.location.href = url;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not start GitHub sign-in.");
      setBusy(false);
    }
  }

  const githubReady = config?.githubConfigured ?? false;

  return (
    <AppShell title="Sign in">
      <div className="mx-auto flex max-w-md flex-col gap-6 px-6 py-12">
        {user ? (
          <Card>
            <CardHeader>
              <CardTitle>Already signed in</CardTitle>
              <CardDescription>{user.email}</CardDescription>
            </CardHeader>
            <CardContent>
              <Button asChild>
                <a href="/account">Go to your account →</a>
              </Button>
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>{mode === "signin" ? "Sign in to Workz" : "Create your Workz account"}</CardTitle>
              <CardDescription>
                Email &amp; password works right now. Connect GitHub to view and create your
                repositories once OAuth credentials are configured.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              <form className="flex flex-col gap-4" onSubmit={handleEmailSubmit}>
                {mode === "signup" && (
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="name">Name</Label>
                    <Input
                      id="name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Ada Lovelace"
                      autoComplete="name"
                    />
                  </div>
                )}
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="email">Email</Label>
                  <Input
                    id="email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    autoComplete="email"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="password">Password</Label>
                  <Input
                    id="password"
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete={mode === "signup" ? "new-password" : "current-password"}
                  />
                </div>
                <Button type="submit" disabled={busy}>
                  {mode === "signin" ? "Sign in" : "Create account"}
                </Button>
                {formError && (
                  <p className="text-sm text-destructive" role="alert">
                    {formError}
                  </p>
                )}
              </form>

              <div className="flex items-center gap-3 text-xs text-muted-foreground">
                <span className="h-px flex-1 bg-border" />
                or
                <span className="h-px flex-1 bg-border" />
              </div>

              <div className="flex flex-col gap-2">
                <Button variant="outline" onClick={handleGithub} disabled={busy || !githubReady}>
                  <GithubIcon className="size-4" />
                  Continue with GitHub
                </Button>
                {!githubReady && (
                  <p className="text-xs text-muted-foreground">
                    GitHub sign-in is not configured yet. Follow the setup sheet
                    (<code>docs/github-workz-auth-setup.md</code>) to add OAuth credentials.
                  </p>
                )}
              </div>

              <button
                type="button"
                className="text-sm text-muted-foreground underline-offset-4 hover:underline"
                onClick={() => {
                  setFormError(null);
                  setMode(mode === "signin" ? "signup" : "signin");
                }}
              >
                {mode === "signin"
                  ? "Need an account? Create one"
                  : "Already have an account? Sign in"}
              </button>
            </CardContent>
          </Card>
        )}

        {configError && (
          <p className="text-xs text-destructive">
            Could not reach the control plane ({configError}). The page still works; sign-in
            actions will retry against <code>{import.meta.env.VITE_BASE_URL ?? "the default worker URL"}</code>.
          </p>
        )}
      </div>
    </AppShell>
  );
}
