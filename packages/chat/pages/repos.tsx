import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Lock, Globe, Plus, RefreshCw } from "lucide-react";
import { AppShell } from "../src/components/app-shell.js";
import { Button } from "../src/components/ui/button.js";
import { Input } from "../src/components/ui/input.js";
import { Label } from "../src/components/ui/label.js";
import { Badge } from "../src/components/ui/badge.js";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../src/components/ui/card.js";
import {
  listRepos,
  createRepo,
  listInstallations,
  ApiError,
  type UserRepo,
  type OrgInstallation,
} from "../src/lib/control-plane.js";

type Load = { state: "loading" } | { state: "ready"; repos: UserRepo[] } | { state: "error"; message: string; status?: number };
type InstallLoad =
  | { state: "loading" }
  | { state: "ready"; installations: OrgInstallation[] }
  | { state: "error"; message: string };

export default function ReposPage() {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [installs, setInstalls] = useState<InstallLoad>({ state: "loading" });
  const [name, setName] = useState("");
  const [isPrivate, setIsPrivate] = useState(true);
  const [description, setDescription] = useState("");
  const [creating, setCreating] = useState(false);

  function refresh() {
    setLoad({ state: "loading" });
    listRepos()
      .then(({ repos }) => setLoad({ state: "ready", repos }))
      .catch((e) =>
        setLoad({
          state: "error",
          message: e instanceof Error ? e.message : String(e),
          status: e instanceof ApiError ? e.status : undefined,
        }),
      );
    setInstalls({ state: "loading" });
    listInstallations()
      .then(({ installations }) => setInstalls({ state: "ready", installations }))
      .catch((e) => setInstalls({ state: "error", message: e instanceof Error ? e.message : String(e) }));
  }

  useEffect(refresh, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    try {
      const { repo } = await createRepo({ name, private: isPrivate, description: description || undefined });
      toast.success(`Created ${repo.fullName}`);
      setName("");
      setDescription("");
      refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not create the repo.");
    } finally {
      setCreating(false);
    }
  }

  const notLinked = load.state === "error" && (load.status === 404 || load.status === 401);

  return (
    <AppShell active="repos" title="Repositories">
      <div className="mx-auto flex max-w-3xl flex-col gap-6 px-6 py-12">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Plus className="size-4" /> Create a repository
            </CardTitle>
            <CardDescription>Created on GitHub under your account, using your stored token.</CardDescription>
          </CardHeader>
          <CardContent>
            <form className="flex flex-col gap-4" onSubmit={handleCreate}>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="repo-name">Name</Label>
                <Input
                  id="repo-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="my-new-repo"
                  pattern="[A-Za-z0-9._-]{1,100}"
                  required
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="repo-desc">Description (optional)</Label>
                <Input
                  id="repo-desc"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="What is it?"
                />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={isPrivate} onChange={(e) => setIsPrivate(e.target.checked)} />
                Private repository
              </label>
              <Button type="submit" disabled={creating || notLinked} className="w-fit">
                {creating ? "Creating…" : "Create repository"}
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Connected repositories</CardTitle>
            <CardDescription>
              Repos your organization's GitHub App installation can run agents against.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {installs.state === "loading" && (
              <p className="text-sm text-muted-foreground">Loading connected repositories…</p>
            )}
            {installs.state === "error" && (
              <p className="text-sm text-destructive">{installs.message}</p>
            )}
            {installs.state === "ready" && installs.installations.length === 0 && (
              <p className="text-sm text-muted-foreground">
                No GitHub App installation yet. Install the app to connect repositories.
              </p>
            )}
            {installs.state === "ready" &&
              installs.installations.flatMap((inst) =>
                inst.repositorySelection === "all" && inst.repos.length === 0
                  ? [
                      <div
                        key={`all-${inst.installationId}`}
                        className="flex items-center justify-between rounded-md border border-border/60 px-3 py-2"
                      >
                        <span className="flex items-center gap-2 font-medium">
                          <Globe className="size-3.5" /> {inst.accountLogin}/*
                        </span>
                        <Badge variant="secondary">all repos</Badge>
                      </div>,
                    ]
                  : inst.repos.map((repo) => (
                      <a
                        key={`${inst.installationId}-${repo.fullName}`}
                        href={`https://github.com/${repo.fullName}`}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center justify-between rounded-md border border-border/60 px-3 py-2 hover:bg-secondary/50"
                      >
                        <span className="flex items-center gap-2 font-medium">
                          <Globe className="size-3.5" /> {repo.fullName}
                        </span>
                        <Badge variant="secondary">{inst.repositorySelection}</Badge>
                      </a>
                    )),
              )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>Your repositories</CardTitle>
              <CardDescription>Owned repos, most recently updated first.</CardDescription>
            </div>
            <Button variant="ghost" size="icon" onClick={refresh} aria-label="Refresh">
              <RefreshCw className="size-4" />
            </Button>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {load.state === "loading" && <p className="text-sm text-muted-foreground">Loading repositories…</p>}

            {notLinked && (
              <p className="text-sm text-muted-foreground">
                No GitHub account linked yet. <a href="/account" className="underline">Link GitHub</a> first.
              </p>
            )}

            {load.state === "error" && !notLinked && (
              <p className="text-sm text-destructive">{load.message}</p>
            )}

            {load.state === "ready" && load.repos.length === 0 && (
              <p className="text-sm text-muted-foreground">No repositories yet — create one above.</p>
            )}

            {load.state === "ready" &&
              load.repos.map((repo) => (
                <a
                  key={repo.id}
                  href={repo.htmlUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-between rounded-md border border-border/60 px-3 py-2 hover:bg-secondary/50"
                >
                  <div className="flex flex-col">
                    <span className="flex items-center gap-2 font-medium">
                      {repo.private ? <Lock className="size-3.5" /> : <Globe className="size-3.5" />}
                      {repo.name}
                    </span>
                    {repo.description && (
                      <span className="text-xs text-muted-foreground">{repo.description}</span>
                    )}
                  </div>
                  <Badge variant="secondary">{repo.defaultBranch}</Badge>
                </a>
              ))}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
