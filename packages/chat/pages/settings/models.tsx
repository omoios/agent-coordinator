import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AppShell, PageBody } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { DEMO_MODEL_DEFAULTS } from "@/lib/demo-data";
import { useModelsStore } from "@/store/models-store";

// Provider-neutral picklist. No provider is pre-selected or implied as a
// default — the user must choose. (See .opencode/rules/provider-neutrality.md.)
const PROVIDER_OPTIONS = [
  "openai",
  "anthropic",
  "openrouter",
  "google",
  "groq",
  "fireworks-ai",
  "zai-coding-plan",
];

function readProviderKeyField(
  key: Record<string, unknown>,
  field: string,
): string | undefined {
  const value = key[field];
  return typeof value === "string" ? value : undefined;
}

export default function ModelsPage() {
  const {
    models,
    providerKeys,
    defaults,
    loading,
    error,
    fetchAll,
    addProviderKey,
    saveDefaultModel,
  } = useModelsStore();

  const [addOpen, setAddOpen] = useState(false);
  const [newProvider, setNewProvider] = useState("");
  const [newApiKey, setNewApiKey] = useState("");
  const [selectedModel, setSelectedModel] = useState("");

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  // Keep the default-model selector in sync once defaults load.
  useEffect(() => {
    if (defaults?.defaultModel) setSelectedModel(defaults.defaultModel);
  }, [defaults?.defaultModel]);

  const modelOptions = useMemo(() => {
    return models.map((model) => ({
      id: model.id,
      label: model.label ? `${model.label} (${model.id})` : model.id,
    }));
  }, [models]);

  const submitNewKey = async () => {
    if (!newProvider || !newApiKey.trim()) {
      toast.error("Provider and API key are required.");
      return;
    }
    await addProviderKey({ provider: newProvider, apiKey: newApiKey.trim() });
    if (!useModelsStore.getState().error) {
      toast.success(`Provider key added for ${newProvider}.`);
      setNewProvider("");
      setNewApiKey("");
      setAddOpen(false);
    }
  };

  const saveDefaults = async () => {
    if (!selectedModel) {
      toast.error("Pick a default model first.");
      return;
    }
    await saveDefaultModel(selectedModel);
    if (!useModelsStore.getState().error) {
      toast.success("Model defaults saved.");
    }
  };

  return (
    <AppShell active="models" title="Models and Providers">
      <PageBody className="space-y-6">
        <p className="text-sm text-muted-foreground">
          Mode: Direct provider keys&nbsp;&nbsp;·&nbsp;&nbsp;Gateway: planned later
        </p>

        {error && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Provider Keys</CardTitle>
            <CardDescription>
              API keys used to reach each model provider directly.
            </CardDescription>
          </CardHeader>
          <CardContent className="divide-y divide-border">
            {providerKeys.length === 0 ? (
              <p className="py-3 text-sm text-muted-foreground">
                {loading
                  ? "Loading provider keys…"
                  : "No provider keys configured. Add one to get started."}
              </p>
            ) : (
              providerKeys.map((key, index) => {
                const record = key as Record<string, unknown>;
                const label = readProviderKeyField(record, "label");
                const detail = readProviderKeyField(record, "detail");
                const status = readProviderKeyField(record, "status");
                return (
                  <div
                    key={`${key.provider}-${label ?? index}`}
                    className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{key.provider}</span>
                        {label && (
                          <span className="text-sm text-muted-foreground">
                            {label}
                          </span>
                        )}
                      </div>
                      {detail && (
                        <p className="text-xs text-muted-foreground">{detail}</p>
                      )}
                    </div>
                    {status === "inactive" ? (
                      <Badge variant="outline" className="w-fit">
                        inactive
                      </Badge>
                    ) : (
                      <Badge variant="secondary" className="w-fit text-emerald-500">
                        {status ?? "active"}
                      </Badge>
                    )}
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Model Defaults</CardTitle>
            <CardDescription>Default model for new agent runs.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="default-model">Default model</Label>
              {modelOptions.length > 0 ? (
                <NativeSelect
                  id="default-model"
                  className="w-full"
                  value={selectedModel}
                  onChange={(e) => setSelectedModel(e.target.value)}
                >
                  <NativeSelectOption value="">
                    Select a model…
                  </NativeSelectOption>
                  {modelOptions.map((model) => (
                    <NativeSelectOption key={model.id} value={model.id}>
                      {model.label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              ) : (
                <Input
                  id="default-model"
                  value={selectedModel}
                  onChange={(e) => setSelectedModel(e.target.value)}
                  placeholder="provider/model (e.g. openai/gpt-5.5)"
                />
              )}
              <p className="text-xs text-muted-foreground">
                {defaults?.defaultModel
                  ? `Current: ${defaults.defaultModel}`
                  : "No default model set."}
              </p>
            </div>

            <div className="divide-y divide-border border-t border-border pt-2">
              {DEMO_MODEL_DEFAULTS.map((def) => (
                <div
                  key={def.role}
                  className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                >
                  <span className="text-sm text-muted-foreground">{def.role}</span>
                  <span className="font-medium">{def.value}</span>
                </div>
              ))}
            </div>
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
          <Dialog open={addOpen} onOpenChange={setAddOpen}>
            <DialogTrigger asChild>
              <Button>Add provider key</Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Add provider key</DialogTitle>
                <DialogDescription>
                  Stored encrypted per organization. The key value is never shown
                  again after saving.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="provider">Provider</Label>
                  <NativeSelect
                    id="provider"
                    className="w-full"
                    value={newProvider}
                    onChange={(e) => setNewProvider(e.target.value)}
                  >
                    <NativeSelectOption value="">
                      Select a provider…
                    </NativeSelectOption>
                    {PROVIDER_OPTIONS.map((provider) => (
                      <NativeSelectOption key={provider} value={provider}>
                        {provider}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="api-key">API key</Label>
                  <Input
                    id="api-key"
                    type="password"
                    value={newApiKey}
                    onChange={(e) => setNewApiKey(e.target.value)}
                    placeholder="sk-…"
                    autoComplete="off"
                  />
                </div>
              </div>
              <DialogFooter>
                <Button onClick={submitNewKey} disabled={loading}>
                  Add key
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <Button variant="outline" onClick={saveDefaults} disabled={loading}>
            Save defaults
          </Button>
        </div>
      </PageBody>
    </AppShell>
  );
}
