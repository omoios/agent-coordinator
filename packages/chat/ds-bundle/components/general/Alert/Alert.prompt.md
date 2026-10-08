Alert from @agent-coordinator/chat. Use via `window.AgentPlatformUI.Alert` (bundle loaded from the root `_ds_bundle.js`).

## Examples

### Default

```jsx
() => (
  <Alert className="max-w-md">
    <Terminal />
    <AlertTitle>Sandbox ready</AlertTitle>
    <AlertDescription>Your agent run has started and is connected to the bridge.</AlertDescription>
  </Alert>
)
```

### Destructive

```jsx
() => (
  <Alert variant="destructive" className="max-w-md">
    <TriangleAlert />
    <AlertTitle>Run failed</AlertTitle>
    <AlertDescription>The model returned a provider error. Check the run logs for the trace id.</AlertDescription>
  </Alert>
)
```

## Related

`AlertDialog`
