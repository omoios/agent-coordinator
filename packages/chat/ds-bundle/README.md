# Agent Platform UI — conventions

A warm, near-monochrome design system: cream paper / near-black, with a **single
honey-gold accent**. Built on shadcn/ui (Radix + Tailwind v4). Components are
exported from `window.AgentPlatformUI.*`.

## Theming & setup

- **No theme provider needed.** All design tokens are CSS custom properties defined
  in the bound `styles.css` (`:root` = light "honey on cream", `.dark` = "champagne
  on near-black"). To render dark, put `class="dark"` on an ancestor (e.g. `<html>`);
  otherwise the light theme applies.
- **Color is rare and earned.** The honey accent (`--primary`) is the only chromatic
  note — use it for the one primary action per view. Destructive is **copper, never
  pure red**. Everything else is warm grayscale.
- **Context wrappers, only when composing these:** `Tooltip` → wrap in
  `TooltipProvider`; `Sidebar*` → `SidebarProvider`; `Form` → a react-hook-form
  `useForm()` + `Form`. Mount `<Toaster />` once at the app root for `sonner` toasts.

## Styling idiom — Tailwind v4 utilities over semantic tokens

Style layout with Tailwind utilities bound to the design tokens. **Use these token
utilities, not raw hex** — they track the theme automatically:

| Family | Real utilities |
|---|---|
| Surfaces | `bg-background`, `bg-card`, `bg-muted`, `bg-secondary`, `bg-accent`, `bg-popover` |
| Surface ramp | `bg-surface-0` `bg-surface-1` `bg-surface-2` `bg-surface-3` (0 = recessed, 3 = floating) |
| Text | `text-foreground`, `text-muted-foreground` (the de-emphasis tier) |
| Accent | `bg-primary` + `text-primary-foreground`, `bg-destructive` + `text-destructive-foreground` |
| Lines / focus | `border-border`, `ring-ring` |
| Radius | `rounded-md` `rounded-lg` `rounded-xl` (base radius is `1rem`) |

For real depth, prefer the **finish classes** over hand-rolled shadows: `.surface`
(default card), `.surface-elevated` (floating panel/composer), `.recessed-well`
(inputs/code wells), `.code-pill` (inline mono). They carry the genuine two-tone +
rim + elevation. Fonts: `font-sans` (Hanken Grotesk), `font-display` (Lora serif,
for headings/warm moments), `font-mono` (JetBrains Mono, for ids/costs/labels).

## Where the truth lives

Read the bound `styles.css` (and the `_ds_bundle.css` it `@import`s) for the full
token + finish vocabulary, and each component's `<Name>.prompt.md` + `<Name>.d.ts`
for its API before composing.

## Idiomatic example

```tsx
import { Card, CardHeader, CardTitle, CardDescription, CardContent, Button, Badge }
  from "window.AgentPlatformUI"; // (in designs, import from the library)

<Card className="max-w-sm">
  <CardHeader>
    <CardTitle>Repository indexer</CardTitle>
    <CardDescription className="text-muted-foreground">
      Builds a searchable map of your codebase.
    </CardDescription>
  </CardHeader>
  <CardContent className="flex items-center justify-between">
    <Badge variant="secondary">Active</Badge>
    <Button size="sm">Open</Button>
  </CardContent>
</Card>
```

# AgentPlatformUI (@agent-coordinator/chat@0.1.0)

This design system is the published @agent-coordinator/chat React library, bundled as a single
browser global. All 55 components are the real upstream code.

## Where things are

- `_ds_bundle.js` — the whole-DS bundle at the project root; loads every component to `window.AgentPlatformUI`. First line is a `/* @ds-bundle: … */` metadata header.
- `styles.css` — the single stylesheet entry: it `@import`s the tokens, fonts, and component styles (`_ds_bundle.css`). Link this one file.
- `components/<group>/<Name>/<Name>.prompt.md` (example JSX + variants), `<Name>.d.ts` (types), `<Name>.html` (variant grid).
- `tokens/*.css` — CSS custom properties, names verbatim from upstream.
- `fonts/` — `@font-face` files + `fonts.css` (when the package ships fonts).
- `guidelines/` — the design system's own usage guidance (1 doc(s), see `guidelines/index.md`). Read these before composing larger layouts.

For a specific component, `read_file("components/<group>/<Name>/<Name>.prompt.md")`.

## Loading

Add these two lines to your page once (React must be on the page first):

```html
<link rel="stylesheet" href="styles.css">
<script src="_ds_bundle.js"></script>
```

Components are then available at `window.AgentPlatformUI.*`. Mount into a dedicated child node (e.g. `<div id="ds-root">`), not the host page's own React root, so the two trees don't collide:

```jsx
const { Accordion } = window.AgentPlatformUI;
ReactDOM.createRoot(document.getElementById('ds-root')).render(<Accordion />);
```

## Tokens

220 CSS custom properties from @agent-coordinator/chat. Names are
preserved verbatim from upstream. They are declared inside `_ds_bundle.css` (this DS ships one compiled stylesheet rather than separate token files).

- **color** (50): `--color-red-50`, `--color-red-100`, `--color-red-200`, …
- **spacing** (6): `--tw-space-y-reverse`, `--tw-space-x-reverse`, `--tw-inset-shadow`, …
- **typography** (14): `--font-sans`, `--font-mono`, `--font-weight-normal`, …
- **radius** (8): `--radius-xs`, `--radius-md`, `--radius-lg`, …
- **shadow** (7): `--tw-shadow`, `--tw-ring-shadow`, `--tw-ring-offset-shadow`, …
- **other** (135): `--spacing`, `--container-xs`, `--container-sm`, …

## Components

### general
- `Accordion`
- `Alert`
- `AlertDialog`
- `AspectRatio`
- `Avatar`
- `Badge`
- `Breadcrumb`
- `Button`
- `ButtonGroup`
- `Calendar`
- `Card`
- `Carousel`
- `ChartContainer`
- `Checkbox`
- `Collapsible`
- `Combobox`
- `Command`
- `ContextMenu`
- `Dialog`
- `Drawer`
- `DropdownMenu`
- `Empty`
- `Field`
- `Form`
- `HoverCard`
- `Input`
- `InputGroup`
- `InputOTP`
- `Item`
- `Kbd`
- `Label`
- `Menubar`
- `NativeSelect`
- `NavigationMenu`
- `Pagination`
- `Popover`
- `Progress`
- `RadioGroup`
- `ResizablePanelGroup`
- `ScrollArea`
- `Select`
- `Separator`
- `Sheet`
- `Sidebar`
- `Skeleton`
- `Slider`
- `Spinner`
- `Switch`
- `Table`
- `Tabs`
- `Textarea`
- `Toaster`
- `Toggle`
- `ToggleGroup`
- `Tooltip`
