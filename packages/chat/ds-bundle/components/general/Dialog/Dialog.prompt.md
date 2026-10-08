Dialog from @agent-coordinator/chat. Use via `window.AgentPlatformUI.Dialog` (bundle loaded from the root `_ds_bundle.js`).

## Examples

### Default

```jsx
() => (
  <Dialog defaultOpen>
    <DialogContent className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>Start a new run</DialogTitle>
        <DialogDescription>Pick a branch and model, then dispatch the agent.</DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor="branch">Base branch</Label>
        <Input id="branch" defaultValue="main" />
      </div>
      <DialogFooter>
        <Button variant="outline">Cancel</Button>
        <Button>Dispatch</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
)
```
