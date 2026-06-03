import { AppShell, PageBody } from "@/components/app-shell";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { DEMO_PROVIDER_KEYS, DEMO_MODEL_DEFAULTS } from "@/lib/demo-data";

export default function ModelsPage() {
  return (
    <AppShell active="models" title="Models and Providers">
      <PageBody className="space-y-6">
        <p className="text-sm text-muted-foreground">
          Mode: Direct provider keys&nbsp;&nbsp;·&nbsp;&nbsp;Gateway: planned later
        </p>

        <Card>
          <CardHeader>
            <CardTitle>Provider Keys</CardTitle>
            <CardDescription>
              API keys used to reach each model provider directly.
            </CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-border">
            {DEMO_PROVIDER_KEYS.map((key) => (
              <div
                key={`${key.provider}-${key.label}`}
                className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{key.provider}</span>
                    <span className="text-sm text-muted-foreground">{key.label}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">{key.detail}</p>
                </div>
                {key.status === "active" ? (
                  <Badge variant="secondary" className="w-fit text-emerald-500">
                    active
                  </Badge>
                ) : (
                  <Badge variant="outline" className="w-fit">
                    inactive
                  </Badge>
                )}
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Model Defaults</CardTitle>
            <CardDescription>Models assigned to each agent role.</CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-border">
            {DEMO_MODEL_DEFAULTS.map((def) => (
              <div
                key={def.role}
                className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
              >
                <span className="text-sm text-muted-foreground">{def.role}</span>
                <span className="font-medium">{def.value}</span>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Future Gateway</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">
              Planned: one gateway URL, run-scoped model tokens, routing, budgets,
              fallback, and usage tracking.
            </p>
          </CardContent>
        </Card>

        <div className="flex flex-wrap gap-3">
          <Button>Add provider key</Button>
          <Button variant="outline">Save defaults</Button>
        </div>
      </PageBody>
    </AppShell>
  );
}
