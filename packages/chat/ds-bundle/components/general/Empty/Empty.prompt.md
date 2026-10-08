Empty from @agent-coordinator/chat. Use via `window.AgentPlatformUI.Empty` (bundle loaded from the root `_ds_bundle.js`).

## Examples

### Default

```jsx
() => (
  <Empty className="max-w-md">
    <EmptyHeader>
      <EmptyMedia variant="icon"><FolderGit2 /></EmptyMedia>
      <EmptyTitle>No repositories yet</EmptyTitle>
      <EmptyDescription>Connect a GitHub repository to start running background agents against it.</EmptyDescription>
    </EmptyHeader>
    <EmptyContent>
      <Button size="sm">Connect repository</Button>
    </EmptyContent>
  </Empty>
)
```
