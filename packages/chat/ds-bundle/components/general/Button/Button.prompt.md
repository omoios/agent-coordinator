Button from @agent-coordinator/chat. Use via `window.AgentPlatformUI.Button` (bundle loaded from the root `_ds_bundle.js`).

## Examples

### Variants

```jsx
() => (
  <div className="flex flex-wrap items-center gap-3">
    <Button>Save changes</Button>
    <Button variant="secondary">Secondary</Button>
    <Button variant="outline">Outline</Button>
    <Button variant="ghost">Ghost</Button>
    <Button variant="destructive">Delete</Button>
    <Button variant="link">Learn more</Button>
  </div>
)
```

### Sizes

```jsx
() => (
  <div className="flex flex-wrap items-center gap-3">
    <Button size="sm">Small</Button>
    <Button>Default</Button>
    <Button size="lg">Large</Button>
    <Button size="icon" aria-label="Add"><Plus /></Button>
  </div>
)
```

### WithIcon

```jsx
() => (
  <div className="flex flex-wrap items-center gap-3">
    <Button>Continue <ArrowRight /></Button>
    <Button variant="outline"><Plus /> New run</Button>
    <Button disabled>Disabled</Button>
  </div>
)
```

## Related

`ButtonGroup`
