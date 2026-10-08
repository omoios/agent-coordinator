Kbd from @agent-coordinator/chat. Use via `window.AgentPlatformUI.Kbd` (bundle loaded from the root `_ds_bundle.js`).

## Examples

### Default

```jsx
() => (
  <div className="flex flex-col items-start gap-4">
    <KbdGroup><Kbd>⌘</Kbd><Kbd>K</Kbd></KbdGroup>
    <KbdGroup><Kbd>⌘</Kbd><Kbd>⇧</Kbd><Kbd>P</Kbd></KbdGroup>
    <KbdGroup><Kbd>Esc</Kbd></KbdGroup>
  </div>
)
```
