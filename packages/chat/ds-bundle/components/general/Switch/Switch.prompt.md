Switch from @agent-coordinator/chat. Use via `window.AgentPlatformUI.Switch` (bundle loaded from the root `_ds_bundle.js`).

## Examples

### Default

```jsx
() => (
  <div className="flex flex-col gap-4">
    <div className="flex items-center gap-3"><Switch id="a" defaultChecked /><Label htmlFor="a">Auto-merge passing runs</Label></div>
    <div className="flex items-center gap-3"><Switch id="b" /><Label htmlFor="b">Notify on failure</Label></div>
    <div className="flex items-center gap-3"><Switch id="c" disabled /><Label htmlFor="c">Beta features (locked)</Label></div>
  </div>
)
```
