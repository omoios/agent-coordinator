Avatar from @agent-coordinator/chat. Use via `window.AgentPlatformUI.Avatar` (bundle loaded from the root `_ds_bundle.js`).

## Examples

### Default

```jsx
() => (
  <div className="flex items-center gap-4">
    <Avatar>
      <AvatarImage src="https://github.com/shadcn.png" alt="KH" />
      <AvatarFallback>KH</AvatarFallback>
    </Avatar>
    <Avatar><AvatarFallback>AW</AvatarFallback></Avatar>
    <Avatar><AvatarFallback>+9</AvatarFallback></Avatar>
  </div>
)
```
