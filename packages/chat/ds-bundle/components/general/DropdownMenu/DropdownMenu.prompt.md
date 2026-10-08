DropdownMenu from @agent-coordinator/chat. Use via `window.AgentPlatformUI.DropdownMenu` (bundle loaded from the root `_ds_bundle.js`).

## Examples

### Default

```jsx
() => (
  <DropdownMenu defaultOpen>
    <DropdownMenuTrigger asChild>
      <Button variant="outline" size="icon" aria-label="Open menu"><MoreHorizontal /></Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" className="w-48">
      <DropdownMenuLabel>Run actions</DropdownMenuLabel>
      <DropdownMenuSeparator />
      <DropdownMenuItem>Re-run</DropdownMenuItem>
      <DropdownMenuItem>Open PR</DropdownMenuItem>
      <DropdownMenuCheckboxItem checked>Auto-merge</DropdownMenuCheckboxItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive">Cancel run</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
)
```
