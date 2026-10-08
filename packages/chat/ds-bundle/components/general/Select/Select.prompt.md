Select from @agent-coordinator/chat. Use via `window.AgentPlatformUI.Select` (bundle loaded from the root `_ds_bundle.js`).

## Examples

### Default

```jsx
() => (
  <Select defaultValue="opus" defaultOpen>
    <SelectTrigger className="w-56">
      <SelectValue placeholder="Select a model" />
    </SelectTrigger>
    <SelectContent>
      <SelectGroup>
        <SelectLabel>Anthropic</SelectLabel>
        <SelectItem value="opus">Claude Opus 4.8</SelectItem>
        <SelectItem value="sonnet">Claude Sonnet 4.6</SelectItem>
      </SelectGroup>
      <SelectGroup>
        <SelectLabel>Z.ai</SelectLabel>
        <SelectItem value="glm">GLM-5.2</SelectItem>
      </SelectGroup>
    </SelectContent>
  </Select>
)
```
