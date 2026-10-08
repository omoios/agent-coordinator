Badge from @agent-coordinator/chat. Use via `window.AgentPlatformUI.Badge` (bundle loaded from the root `_ds_bundle.js`).

## Examples

### Variants

```jsx
() => (
  <div className="flex flex-wrap items-center gap-2">
    <Badge>Running</Badge>
    <Badge variant="secondary">Queued</Badge>
    <Badge variant="destructive">Failed</Badge>
    <Badge variant="outline">Draft</Badge>
  </div>
)
```

### WithIcon

```jsx
() => (
  <div className="flex flex-wrap items-center gap-2">
    <Badge><Check /> Passed</Badge>
    <Badge variant="outline">v1.0.0</Badge>
  </div>
)
```
