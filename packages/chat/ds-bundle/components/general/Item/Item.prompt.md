Item from @agent-coordinator/chat. Use via `window.AgentPlatformUI.Item` (bundle loaded from the root `_ds_bundle.js`).

## Examples

### Default

```jsx
() => (
  <div className="flex w-96 flex-col gap-2">
    <Item variant="outline">
      <ItemMedia variant="icon"><GitBranch /></ItemMedia>
      <ItemContent>
        <ItemTitle>fix/cold-start-timeout</ItemTitle>
        <ItemDescription>Opened 2 hours ago · 3 files changed</ItemDescription>
      </ItemContent>
      <ItemActions><Badge variant="secondary">Open</Badge></ItemActions>
    </Item>
    <Item variant="outline">
      <ItemMedia variant="icon"><GitBranch /></ItemMedia>
      <ItemContent>
        <ItemTitle>feat/route-opencode-tools</ItemTitle>
        <ItemDescription>Merged yesterday</ItemDescription>
      </ItemContent>
      <ItemActions><Button size="sm" variant="ghost">View</Button></ItemActions>
    </Item>
  </div>
)
```
