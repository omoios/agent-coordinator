import { useState } from "react";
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
import { DEMO_API_KEYS, DEMO_REPOS, type DemoApiKey } from "@/lib/demo-data";

const FAKE_KEY = "aw_live_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx";

const PURPOSES = [
  { value: "analysis", label: "Read-only analysis" },
  { value: "draft-pr", label: "Draft PR agent" },
  { value: "ci-repair", label: "CI repair" },
  { value: "eval", label: "Eval runner" },
  { value: "env-setup", label: "Environment setup" },
  { value: "custom", label: "Custom" },
];

const ENVIRONMENTS = [
  { id: "dev", label: "dev", checked: true },
  { id: "staging", label: "staging", checked: true },
  { id: "production", label: "production", checked: false },
];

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

function StatusBadge({ status }: { status: DemoApiKey["status"] }) {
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
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"form" | "created">("form");

  function close() {
    setOpen(false);
    // Reset for next open once the dialog has dismissed.
    setStep("form");
  }

  function copyKey() {
    navigator.clipboard
      .writeText(FAKE_KEY)
      .then(() => toast.success("API key copied to clipboard"))
      .catch(() => toast.error("Could not copy the key"));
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
                <TableHead>Template</TableHead>
                <TableHead>Scope</TableHead>
                <TableHead>Last Used</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {DEMO_API_KEYS.map((key) => (
                <TableRow key={key.name}>
                  <TableCell className="font-medium">{key.name}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {key.template}
                  </TableCell>
                  <TableCell className="font-mono text-muted-foreground">
                    {key.scope}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {key.lastUsed}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={key.status} />
                  </TableCell>
                </TableRow>
              ))}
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
                  <RadioGroup defaultValue="draft-pr" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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
                    <h3 className="text-sm font-medium">Repositories</h3>
                    {DEMO_REPOS.map((repo, i) => (
                      <Label
                        key={repo.id}
                        htmlFor={`repo-${repo.id}`}
                        className="flex items-center gap-2 text-sm font-normal"
                      >
                        <Checkbox id={`repo-${repo.id}`} defaultChecked={i === 0} />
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
                        <Checkbox id={`env-${env.id}`} defaultChecked={env.checked} />
                        {env.label}
                      </Label>
                    ))}
                  </div>

                  <div className="space-y-3">
                    <h3 className="text-sm font-medium">Allowed modes</h3>
                    {MODES.map((mode) => (
                      <Label
                        key={mode.id}
                        htmlFor={`mode-${mode.id}`}
                        className="flex items-center gap-2 text-sm font-normal"
                      >
                        <Checkbox id={`mode-${mode.id}`} defaultChecked={mode.checked} />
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
                      <Input id="limit-concurrent" type="number" defaultValue={2} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="limit-runtime">Max runtime per run (minutes)</Label>
                      <Input id="limit-runtime" type="number" defaultValue={30} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="limit-spend">Max spend per run ($)</Label>
                      <Input id="limit-spend" type="number" defaultValue={5} />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="limit-expires">Expires (days)</Label>
                      <Input id="limit-expires" type="number" defaultValue={90} />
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
                <Button variant="outline" onClick={close}>
                  Cancel
                </Button>
                <Button onClick={() => setStep("created")}>Create key</Button>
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
                    value={FAKE_KEY}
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
    </AppShell>
  );
}
