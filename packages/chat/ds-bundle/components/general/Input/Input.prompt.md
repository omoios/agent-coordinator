Input from @agent-coordinator/chat. Use via `window.AgentPlatformUI.Input` (bundle loaded from the root `_ds_bundle.js`).

## Examples

### Default

```jsx
() => (
  <div className="grid max-w-sm gap-2">
    <Label htmlFor="repo">Repository</Label>
    <Input id="repo" placeholder="owner/name" defaultValue="autoworkz/agent-coordinator" />
  </div>
)
```

### States

```jsx
() => (
  <div className="grid max-w-sm gap-3">
    <Input placeholder="Default" />
    <Input placeholder="Disabled" disabled />
    <Input aria-invalid placeholder="Invalid value" defaultValue="bad input" />
  </div>
)
```

## Related

`InputGroup`, `InputOTP`
