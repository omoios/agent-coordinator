import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Eye, EyeOff, Copy } from "lucide-react";
import { GithubIcon } from "../src/components/github-icon.js";
import { AppShell } from "../src/components/app-shell.js";
import { Button } from "../src/components/ui/button.js";
import { Badge } from "../src/components/ui/badge.js";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../src/components/ui/card.js";
import {
  getSession,
  getGithubStatus,
  getGithubToken,
  linkGithubUrl,
  signOut,
  type SessionUser,
  type GithubStatus,
} from "../src/lib/control-plane.js";

type Load<T> = { state: "loading" } | { state: "ready"; data: T } | { state: "error"; message: string };

export default function AccountPage() {
  const [user, setUser] = useState<Load<SessionUser | null>>({ state: "loading" });
  const [github, setGithub] = useState<Load<GithubStatus>>({ state: "loading" });
  const [token, setToken] = useState<{ accessToken: string; expiresAt: string | null } | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);

  function refresh() {
    getSession()
      .then((s) => setUser({ state: "ready", data: s?.user ?? null }))
      .catch((e) => setUser({ state: "error", message: String(e.message ?? e) }));
    getGithubStatus()
      .then((data) => setGithub({ state: "ready", data }))
      .catch((e) => setGithub({ state: "error", message: String(e.message ?? e) }));
  }

  useEffect(refresh, []);

  async function handleLink() {
    setBusy(true);
    try {
      const url = await linkGithubUrl(`${window.location.origin}/account`);
      window.location.href = url;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not start GitHub linking.");
      setBusy(false);
    }
  }

  async function handleRevealToken() {
    try {
      const t = await getGithubToken();
      setToken(t);
      setRevealed(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not load the token.");
    }
  }

  async function handleSignOut() {
    await signOut().catch(() => {});
    toast.success("Signed out.");
    window.location.href = "/signin";
  }

  const signedIn = user.state === "ready" && user.data;

  return (
    <AppShell active="account" title="Account">
      <div className="mx-auto flex max-w-2xl flex-col gap-6 px-6 py-12">
        {user.state === "loading" && <p className="text-sm text-muted-foreground">Loading your account…</p>}

        {user.state === "ready" && !user.data && (
          <Card>
            <CardHeader>
              <CardTitle>You're not signed in</CardTitle>
              <CardDescription>Sign in with Workz to manage your GitHub connection.</CardDescription>
            </CardHeader>
            <CardContent>
              <Button asChild>
                <a href="/signin">Go to sign in →</a>
              </Button>
            </CardContent>
          </Card>
        )}

        {signedIn && user.state === "ready" && user.data && (
          <>
            <Card>
              <CardHeader>
                <CardTitle>Workz account</CardTitle>
                <CardDescription>Your identity, stored by the control plane.</CardDescription>
              </CardHeader>
              <CardContent className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  {user.data.image && (
                    <img src={user.data.image} alt="" className="size-10 rounded-full" />
                  )}
                  <div>
                    <p className="font-medium">{user.data.name || user.data.email}</p>
                    <p className="text-sm text-muted-foreground">{user.data.email}</p>
                  </div>
                </div>
                <Button variant="outline" onClick={handleSignOut}>
                  Sign out
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <GithubIcon className="size-4" /> GitHub connection
                </CardTitle>
                <CardDescription>
                  Your GitHub token is stored <strong>encrypted</strong> (AES-256-GCM) by the control
                  plane — never in plain text. Reveal it below to confirm it was stored.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-4">
                {github.state === "loading" && (
                  <p className="text-sm text-muted-foreground">Checking GitHub link…</p>
                )}
                {github.state === "error" && (
                  <p className="text-sm text-destructive">{github.message}</p>
                )}
                {github.state === "ready" && github.data.installation && (
                  <div className="flex flex-wrap items-center gap-2 rounded-md border border-border/60 px-3 py-2">
                    <Badge className="w-fit">App installed</Badge>
                    <span className="text-xs text-muted-foreground">
                      {github.data.installation.accountLogin} ·{" "}
                      {github.data.installation.repositorySelection} ·{" "}
                      {github.data.installation.repoCount} repo
                      {github.data.installation.repoCount === 1 ? "" : "s"}
                    </span>
                  </div>
                )}
                {github.state === "ready" && !github.data.linked && (
                  <div className="flex flex-col gap-3">
                    <Badge variant="secondary" className="w-fit">
                      {github.data.installation ? "OAuth not linked" : "Not linked"}
                    </Badge>
                    <Button onClick={handleLink} disabled={busy} className="w-fit">
                      <GithubIcon className="size-4" /> Link GitHub
                    </Button>
                    {github.data.installation && (
                      <Button asChild variant="outline" className="w-fit">
                        <a href="/repos">View connected repositories →</a>
                      </Button>
                    )}
                  </div>
                )}
                {github.state === "ready" && github.data.linked && (
                  <div className="flex flex-col gap-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge className="w-fit">Linked</Badge>
                      {github.data.scope && (
                        <span className="text-xs text-muted-foreground">
                          scopes: <code>{github.data.scope}</code>
                        </span>
                      )}
                      {github.data.expiresAt && (
                        <span className="text-xs text-muted-foreground">
                          expires: {new Date(github.data.expiresAt).toLocaleString()}
                        </span>
                      )}
                    </div>

                    <TokenViewer
                      token={token}
                      revealed={revealed}
                      onReveal={handleRevealToken}
                      onHide={() => setRevealed(false)}
                    />

                    <Button asChild variant="outline" className="w-fit">
                      <a href="/repos">View &amp; create repositories →</a>
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          </>
        )}

        {user.state === "error" && (
          <p className="text-sm text-destructive">Could not load your session: {user.message}</p>
        )}
      </div>
    </AppShell>
  );
}

function TokenViewer({
  token,
  revealed,
  onReveal,
  onHide,
}: {
  token: { accessToken: string; expiresAt: string | null } | null;
  revealed: boolean;
  onReveal: () => void;
  onHide: () => void;
}) {
  if (!revealed || !token) {
    return (
      <Button variant="secondary" className="w-fit" onClick={onReveal}>
        <Eye className="size-4" /> Reveal stored token
      </Button>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <code className="flex-1 break-all rounded-md bg-muted px-3 py-2 font-mono text-xs">
          {token.accessToken}
        </code>
        <Button
          size="icon"
          variant="ghost"
          onClick={() => {
            navigator.clipboard?.writeText(token.accessToken);
            toast.success("Token copied.");
          }}
          aria-label="Copy token"
        >
          <Copy className="size-4" />
        </Button>
        <Button size="icon" variant="ghost" onClick={onHide} aria-label="Hide token">
          <EyeOff className="size-4" />
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        This is decrypted server-side on request and only returned to you, the owner.
      </p>
    </div>
  );
}
