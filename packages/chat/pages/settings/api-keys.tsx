import { useState, useEffect } from "react";
import { toast } from "sonner";
import { Check, X, Plus, Copy } from "lucide-react";
import { AppShell, PageBody } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Separator } from "@/components/ui/separator";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { DEMO_REPOS } from "@/lib/demo-data";
import {
  useApiKeysStore,
  type ApiKeyEntry,
} from "@/store/api-keys-store";

const PURPOSES = [
  { value: "analysis", label: "Read-only analysis", mode: "read_only" as const },
  { value: "draft-pr", label: "Draft PR agent", mode: "draft_pr" as const },
  { value: "ci-repair", label: "CI repair", mode: "draft_pr" as const },
  { value: "eval", label: "Eval runner", mode: "full_access" as const },
  { value: "env-setup", label: "Environment setup", mode: "full_access" as const },
  { value: "custom", label: "Custom", mode: "full_access" as const },
];

const ENVIRONMENTS = [
  { id: "dev", label: "dev", checked: true },
  { id: "staging", label: "staging", checked: true },
  { id: "production", label: "production", checked: false },
];

// Visual-only for now: the mint route takes environments + agentMode + limits.
// Per-mode capability flags and repo allowlists are a follow-up (repos need
// owner/name slugs from the live repo list).
const MODES = [
  { id: "read-only", label: "read-only", checked: true },
  { id: "suggest-patch", label: "suggest patch", checked: true },
  { id: "draft-pr", label: "draft PR", checked: true },
  { id: "ready-pr", label: "ready PR", checked: false },
  { id: "auto-merge", label: "auto-merge", checked: false },
];

const CAN = [
  "Open draft pull requests",
  "Read repository contents",
  "Run tests in the sandbox",
  "Use injected secrets for allowed repos",
];

const CANNOT = [
  "Merge pull requests",
  "Push directly to protected branches",
  "Access production environment",
  "Rotate or read raw secret values",
];

function StatusBadge({ status }: { status: ApiKeyEntry["status"] }) {
  if (status === "active") {
    return (
      <Badge variant="secondary" className="text-emerald-500">
        active
      </Badge>
    );
  }
  return <Badge variant="outline">revoked</Badge>;
}

export default function ApiKeysPage() {
  const { keys, loading, error, fetchKeys, createKey, revokeKey, clearError } =
    useApiKeysStore();

  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"form" | "created">("form");
  const [submitting, setSubmitting] = useState(false);
  const [createdKey, setCreatedKey] = useState("");
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState<string | null>(null);

  // Form state.
  const [purpose, setPurpose] = useState("draft-pr");
  const [envChecked, setEnvChecked] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(ENVIRONMENTS.map((e) => [e.id, e.checked])),
  );
  const [concurrency, setConcurrency] = useState("2");
  const [spend, setSpend] = useState("5");
  const [expires, setExpires] = useState("90");

  useEffect(() => {
    void fetchKeys();
  }, [fetchKeys]);

  useEffect(() => {
    if (error) {
      toast.error(error);
      clearError();
    }
  }, [error, clearError]);

  function close() {
    setOpen(false);
    setStep("form");
    setCreatedKey("");
  }

  function copyKey() {
    if (!createdKey) return;
    navigator.clipboard
      .writeText(createdKey)
      .then(() => toast.success("API key copied to clipboard"))
      .catch(() => toast.error("Could not copy the key"));
  }

  async function handleRevoke(id: string) {
    setRevokingId(id);
    try {
      await revokeKey(id);
      // revokeKey swallows failures into the store's `error` (no throw), so the
      // toast is shown by the error effect above. Only confirm success when the
      // store did not record an error during this call.
      if (!useApiKeysStore.getState().error) {
        toast.success("API key revoked");
      }
    } finally {
      setRevokingId(null);
      setConfirmRevoke(null);
    }
  }

  async function submit() {
    const selected = PURPOSES.find((p) => p.value === purpose) ?? PURPOSES[1];
    const environments = Object.entries(envChecked)
      .filter(([, v]) => v)
      .map(([id]) => id);
    const restrictions = { environments, agentMode: selected.mode };
    const limits = {
      concurrency: Number(concurrency) > 0 ? Number(concurrency) : null,
      perRunBudget: Number(spend) > 0 ? Math.round(Number(spend) * 100) : null,
    };

    setSubmitting(true);
    try {
      const { key } = await createKey({
        name: selected.label,
        expiresInDays: Number(expires) > 0 ? Number(expires) : 90,
        restrictions,
        limits,
      });
      setCreatedKey(key);
      setStep("created");
    } catch {
      // store sets error -> toast via effect; keep dialog on the form.
    } finally {
      setSubmitting(false);
    }
  }

  const actions = (
    <Button onClick={() => { setStep("form"); setOpen(true); }}>
      <Plus className="size-4" />
      Create
    </Button>
  );

  return (
    <AppShell active="api-keys" title="API Keys" actions={actions}>
      <PageBody>
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Scope</TableHead>
                <TableHead>Last Used</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && keys.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-muted-foreground">
                    Loading API keys…
                  </TableCell>
                </TableRow>
              ) : keys.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="text-muted-foreground">
                    No API keys yet. Create one to call the platform API.
                  </TableCell>
                </TableRow>
              ) : (
                keys.map((key) => (
                  <TableRow key={key.id}>
                    <TableCell className="font-medium">{key.name}</TableCell>
                    <TableCell className="font-mono text-muted-foreground">
                      {key.scope ?? key.prefix ?? "—"}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {key.lastUsedAt ?? "never"}
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={key.status} />
                    </TableCell>
                    <TableCell className="text-right">
                      {key.status === "active" && (
                        <Button
                          variant="destructive"
                          size="sm"
                          onClick={() => setConfirmRevoke(key.id)}
                          disabled={revokingId === key.id}
                        >
                          {revokingId === key.id ? "Revoking…" : "Revoke"}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </div>
      </PageBody>

      <Dialog open={open} onOpenChange={(o) => (o ? setOpen(true) : close())}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          {step === "form" ? (
            <>
              <DialogHeader>
                <DialogTitle>Create API Key</DialogTitle>
                <DialogDescription>
                  Scope a key to the work an agent is allowed to do.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-6 py-2">
                <section className="space-y-3">
                  <h3 className="text-sm font-medium">What is this key for?</h3>
                  <RadioGroup
                    value={purpose}
                    onValueChange={setPurpose}
                    className="grid grid-cols-1 gap-2 sm:grid-cols-2"
                  >
                    {PURPOSES.map((p) => (
                      <Label
                        key={p.value}
                        htmlFor={`purpose-${p.value}`}
                        className="flex items-center gap-2 rounded-md border p-2.5 text-sm font-normal"
                      >
                        <RadioGroupItem value={p.value} id={`purpose-${p.value}`} />
                        {p.label}
                      </Label>
                    ))}
                  </RadioGroup>
                </section>

                <Separator />

                <section className="grid grid-cols-1 gap-6 sm:grid-cols-3">
                  <div className="space-y-3">
                    <h3 className="text-sm font-medium">
                      Repositories{" "}
                      <span className="text-xs text-muted-foreground">(soon)</span>
                    </h3>
                    {DEMO_REPOS.map((repo, i) => (
                      <Label
                        key={repo.id}
                        htmlFor={`repo-${repo.id}`}
                        className="flex items-center gap-2 text-sm font-normal text-muted-foreground"
                      >
                        <Checkbox id={`repo-${repo.id}`} defaultChecked={i === 0} disabled />
                        {repo.id}
                      </Label>
                    ))}
                  </div>

                  <div className="space-y-3">
                    <h3 className="text-sm font-medium">Environments</h3>
                    {ENVIRONMENTS.map((env) => (
                      <Label
                        key={env.id}
                        htmlFor={`env-${env.id}`}
                        className="flex items-center gap-2 text-sm font-normal"
                      >
                        <Checkbox
                          id={`env-${env.id}`}
                          checked={envChecked[env.id]}
                          onCheckedChange={(v) =>
                            setEnvChecked((prev) => ({ ...prev, [env.id]: v === true }))
                          }
                        />
                        {env.label}
                      </Label>
                    ))}
                  </div>

                  <div className="space-y-3">
                    <h3 className="text-sm font-medium">
                      Allowed modes{" "}
                      <span className="text-xs text-muted-foreground">(soon)</span>
                    </h3>
                    {MODES.map((mode) => (
                      <Label
                        key={mode.id}
                        htmlFor={`mode-${mode.id}`}
                        className="flex items-center gap-2 text-sm font-normal text-muted-foreground"
                      >
                        <Checkbox id={`mode-${mode.id}`} defaultChecked={mode.checked} disabled />
                        {mode.label}
                      </Label>
                    ))}
                  </div>
                </section>

                <Separator />

                <section className="space-y-3">
                  <h3 className="text-sm font-medium">Limits</h3>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="limit-concurrent">Max concurrent runs</Label>
                      <Input
                        id="limit-concurrent"
                        type="number"
                        value={concurrency}
                        onChange={(e) => setConcurrency(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="limit-spend">Max spend per run ($)</Label>
                      <Input
                        id="limit-spend"
                        type="number"
                        value={spend}
                        onChange={(e) => setSpend(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="limit-expires">Expires (days)</Label>
                      <Input
                        id="limit-expires"
                        type="number"
                        value={expires}
                        onChange={(e) => setExpires(e.target.value)}
                      />
                    </div>
                  </div>
                </section>

                <Separator />

                <section className="grid grid-cols-1 gap-6 sm:grid-cols-2">
                  <div className="space-y-2">
                    <h3 className="text-sm font-medium">This key can</h3>
                    <ul className="space-y-1.5 text-sm">
                      {CAN.map((item) => (
                        <li key={item} className="flex items-center gap-2">
                          <Check className="size-4 shrink-0 text-emerald-500" />
                          <span className="text-muted-foreground">{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="space-y-2">
                    <h3 className="text-sm font-medium">This key cannot</h3>
                    <ul className="space-y-1.5 text-sm">
                      {CANNOT.map((item) => (
                        <li key={item} className="flex items-center gap-2">
                          <X className="size-4 shrink-0 text-destructive" />
                          <span className="text-muted-foreground">{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </section>
              </div>

              <DialogFooter>
                <Button variant="outline" onClick={close} disabled={submitting}>
                  Cancel
                </Button>
                <Button onClick={submit} disabled={submitting}>
                  {submitting ? "Creating…" : "Create key"}
                </Button>
              </DialogFooter>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>API key created</DialogTitle>
                <DialogDescription>
                  Copy this key now — it will not be shown again.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-3 py-2">
                <div className="flex items-center gap-2">
                  <Input
                    readOnly
                    value={createdKey}
                    className="font-mono text-xs"
                    onFocus={(e) => e.currentTarget.select()}
                  />
                  <Button variant="outline" size="icon" onClick={copyKey}>
                    <Copy className="size-4" />
                  </Button>
                </div>
                <p className="text-sm text-muted-foreground">
                  Store it in your secret manager. Anyone with this key can act
                  within the scope you defined.
                </p>
              </div>

              <DialogFooter>
                <Button variant="outline" onClick={copyKey}>
                  <Copy className="size-4" />
                  Copy key
                </Button>
                <Button onClick={close}>I have saved it</Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={confirmRevoke !== null}
        onOpenChange={(o) => {
          if (!o) setConfirmRevoke(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Revoke API Key</DialogTitle>
            <DialogDescription>
              This permanently revokes the key. Agents using it lose access
              immediately. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setConfirmRevoke(null)}
              disabled={revokingId !== null}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (confirmRevoke) void handleRevoke(confirmRevoke);
              }}
              disabled={revokingId !== null}
            >
              {revokingId !== null ? "Revoking…" : "Revoke"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}
