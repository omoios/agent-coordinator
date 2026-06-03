import { useState } from "react";
import { Check, Plus, AlertTriangle } from "lucide-react";
import { AppShell, PageBody } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { Separator } from "@/components/ui/separator";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from "@/components/ui/sheet";
import { DEMO_SECRETS, type DemoSecret, type SecretScope } from "@/lib/demo-data";

const SCOPE_LABEL: Record<SecretScope, string> = {
  org: "organization",
  team: "team",
  repo: "repo",
  staging: "environment / staging",
  environment: "environment",
};

function StatusBadge({ status }: { status: DemoSecret["status"] }) {
  if (status === "active") {
    return (
      <Badge variant="secondary" className="text-emerald-500">
        active
      </Badge>
    );
  }
  return <Badge variant="destructive">missing</Badge>;
}

// Static "used by" detail for the drawer — environment profile plus a couple of
// agent runs. Placeholder only.
const USED_BY_DETAIL = [
  "environment profile: staging",
  "agent run run_1024",
  "agent run run_1019",
];

export default function SecretsPage() {
  const [selected, setSelected] = useState<DemoSecret | null>(null);
  const missing = DEMO_SECRETS.find((s) => s.status === "missing");

  const actions = (
    <div className="flex flex-wrap items-center gap-2">
      <Select defaultValue="org">
        <SelectTrigger className="w-[160px]">
          <SelectValue placeholder="Scope" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="org">Organization</SelectItem>
          <SelectItem value="team">Team</SelectItem>
          <SelectItem value="repo">Repo</SelectItem>
          <SelectItem value="environment">Environment</SelectItem>
        </SelectContent>
      </Select>
      <Input placeholder="Search secrets..." className="w-[180px]" />
      <Button>
        <Plus className="size-4" />
        Add
      </Button>
    </div>
  );

  return (
    <AppShell active="secrets" title="Secrets" actions={actions}>
      <PageBody className="space-y-6">
        {missing ? (
          <Alert>
            <AlertTriangle className="size-4" />
            <AlertTitle>Missing Secret</AlertTitle>
            <AlertDescription>
              <span>
                The staging environment requires{" "}
                <code className="font-mono text-foreground">{missing.name}</code>{" "}
                but it has not been added yet. Runs that touch Stripe will fail
                until this secret is provided.
              </span>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm">Add secret</Button>
                <Button size="sm" variant="outline">
                  Use mock for this run
                </Button>
                <Button size="sm" variant="ghost">
                  Skip Stripe tests
                </Button>
              </div>
            </AlertDescription>
          </Alert>
        ) : null}

        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Scope</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Last Used</TableHead>
                <TableHead>Used By</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {DEMO_SECRETS.map((secret) => (
                <TableRow
                  key={secret.name}
                  className="cursor-pointer"
                  onClick={() => setSelected(secret)}
                >
                  <TableCell className="font-mono font-medium">
                    {secret.name}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {SCOPE_LABEL[secret.scope]}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={secret.status} />
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {secret.lastUsed}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {secret.usedBy}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </PageBody>

      <Sheet open={selected !== null} onOpenChange={(open) => !open && setSelected(null)}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-md">
          {selected ? (
            <>
              <SheetHeader>
                <SheetTitle className="font-mono">{selected.name}</SheetTitle>
                <SheetDescription>Secret detail</SheetDescription>
              </SheetHeader>

              <div className="space-y-4 px-4">
                <dl className="space-y-2 text-sm">
                  <Row label="Scope" value={SCOPE_LABEL[selected.scope]} />
                  <Row
                    label="Status"
                    value={<StatusBadge status={selected.status} />}
                  />
                  <Row label="Version" value={selected.version ?? "-"} />
                  <Row label="Last rotated" value={selected.lastRotated ?? "-"} />
                </dl>

                <Separator />

                <section className="space-y-2">
                  <h3 className="text-sm font-medium">Allowed repos</h3>
                  {selected.allowedRepos && selected.allowedRepos.length > 0 ? (
                    <ul className="space-y-1 text-sm text-muted-foreground">
                      {selected.allowedRepos.map((repo) => (
                        <li key={repo} className="flex items-center gap-2">
                          <Check className="size-4 text-emerald-500" />
                          {repo}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-muted-foreground">-</p>
                  )}
                </section>

                <Separator />

                <section className="space-y-2">
                  <h3 className="text-sm font-medium">Used by</h3>
                  <ul className="space-y-1 text-sm text-muted-foreground">
                    {USED_BY_DETAIL.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </section>

                <Separator />

                <section className="space-y-1">
                  <h3 className="text-sm font-medium">Raw value</h3>
                  <p className="text-sm text-muted-foreground italic">
                    hidden after creation
                  </p>
                </section>
              </div>

              <SheetFooter>
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="outline" size="sm">
                    Update value
                  </Button>
                  <Button variant="outline" size="sm">
                    Rotate
                  </Button>
                  <Button variant="outline" size="sm">
                    Disable
                  </Button>
                  <Button variant="destructive" size="sm">
                    Delete
                  </Button>
                  <Button variant="outline" size="sm">
                    Test connection
                  </Button>
                  <Button variant="outline" size="sm">
                    View usage
                  </Button>
                </div>
              </SheetFooter>
            </>
          ) : null}
        </SheetContent>
      </Sheet>
    </AppShell>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right">{value}</dd>
    </div>
  );
}
