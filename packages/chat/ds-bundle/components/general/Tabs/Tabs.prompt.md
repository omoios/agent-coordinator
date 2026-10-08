Tabs from @agent-coordinator/chat. Use via `window.AgentPlatformUI.Tabs` (bundle loaded from the root `_ds_bundle.js`).

## Examples

### Default

```jsx
() => (
  <Tabs defaultValue="overview" className="w-96">
    <TabsList>
      <TabsTrigger value="overview">Overview</TabsTrigger>
      <TabsTrigger value="logs">Logs</TabsTrigger>
      <TabsTrigger value="diff">Diff</TabsTrigger>
    </TabsList>
    <TabsContent value="overview" className="text-muted-foreground text-sm pt-3">
      Run summary, status, and model spend at a glance.
    </TabsContent>
    <TabsContent value="logs" className="pt-3">Streaming logs…</TabsContent>
    <TabsContent value="diff" className="pt-3">Unified diff…</TabsContent>
  </Tabs>
)
```
