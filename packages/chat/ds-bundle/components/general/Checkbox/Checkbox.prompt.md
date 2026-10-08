Checkbox from @agent-coordinator/chat. Use via `window.AgentPlatformUI.Checkbox` (bundle loaded from the root `_ds_bundle.js`).

## Examples

### Default

```jsx
() => (
  <div className="flex flex-col gap-4">
    <div className="flex items-center gap-3"><Checkbox id="x" defaultChecked /><Label htmlFor="x">Run tests before push</Label></div>
    <div className="flex items-center gap-3"><Checkbox id="y" /><Label htmlFor="y">Create a draft PR</Label></div>
    <div className="flex items-center gap-3"><Checkbox id="z" disabled /><Label htmlFor="z">Require approval (locked)</Label></div>
  </div>
)
```
