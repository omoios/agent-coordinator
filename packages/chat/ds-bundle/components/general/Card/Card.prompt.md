Card from @agent-coordinator/chat. Use via `window.AgentPlatformUI.Card` (bundle loaded from the root `_ds_bundle.js`).

## Examples

### Default

```jsx
() => (
  <Card className="max-w-sm">
    <CardHeader>
      <CardTitle>Repository indexer</CardTitle>
      <CardDescription>Builds a searchable map of your codebase.</CardDescription>
      <CardAction><Badge variant="secondary">Active</Badge></CardAction>
    </CardHeader>
    <CardContent className="text-muted-foreground text-sm">
      Last run completed 4 minutes ago across 1,284 files with no errors.
    </CardContent>
    <CardFooter className="gap-2">
      <Button size="sm">Open</Button>
      <Button size="sm" variant="outline">Re-run</Button>
    </CardFooter>
  </Card>
)
```
