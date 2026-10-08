Toggle from @agent-coordinator/chat. Use via `window.AgentPlatformUI.Toggle` (bundle loaded from the root `_ds_bundle.js`).

## Examples

### Variants

```jsx
() => (
  <div className="flex items-center gap-2">
    <Toggle aria-label="Bold" defaultPressed><Bold /></Toggle>
    <Toggle aria-label="Italic"><Italic /></Toggle>
    <Toggle aria-label="Underline" variant="outline"><Underline /></Toggle>
  </div>
)
```

### WithText

```jsx
() => (
  <div className="flex items-center gap-2">
    <Toggle defaultPressed>Wrap lines</Toggle>
    <Toggle variant="outline">Show diff</Toggle>
  </div>
)
```

## Related

`ToggleGroup`
