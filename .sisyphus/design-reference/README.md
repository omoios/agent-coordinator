# Chat Design Reference — SOURCE OF TRUTH for the `packages/chat` look

These two files are the **canonical target design** the user provided for the
`@agent-coordinator/chat` UI. The running package must match them. Do NOT lose
or paraphrase these — port from them verbatim.

| File | What it is |
|------|------------|
| `Thread.tsx` | The assistant-ui shadcn-starter Thread shell: warm layout, turn dividers (`border-t border-border/50`, no assistant bubble), user `.surface` bubble, action bars (copy/export/reload, edit), branch picker, attachment-aware composer (`.surface-elevated`), `ThreadScrollToBottom` pill, `ThreadWelcome`. Uses `@/components/ui/*` + `@/components/assistant-ui/*` + `@/lib/utils`. |
| `theme.css` | The brown-red theme ("Vertical sheen" surface system). Full shadcn token set (light + `.dark`), `@theme inline` mappings, `body` glow/vignette/grain, and the component classes `.surface` / `.surface-elevated` / `.recessed-well` / `.code-pill`. **`--primary` = `oklch(0.5150 0.1650 28)` (warm red) in dark.** |

## How the package adopts these
- `theme.css` → becomes `packages/chat/src/styles.css` (keep the streamdown `@source` lines; add `@import "tw-animate-css";` for `animate-in`/`fade-in`).
- `Thread.tsx` → becomes `packages/chat/src/components/thread.tsx` (+ message wiring). The custom `MessageRenderer` (streamdown prose + `@pierre/diffs` code + the 16 cards) is kept and wired into `AssistantMessage` so the rich cards survive; the 16 cards are **rethemed** from `neutral-*`/`zinc-*`/blue to the warm token system (`.surface`, `.recessed-well`, `.code-pill`, `--card`, `--muted-foreground`, `--primary`, `--border`).
- Reference screenshots of the target look: `.sisyphus/evidence/reference/target-look-*.png`.

## Surface-system usage rule (from theme.css header)
`.surface` → cards & user bubbles · `.surface-elevated` → composer/input · `.recessed-well` → code blocks, tool args/results · `.code-pill` → inline code.
Needs an oklch-relative-color engine (Chrome 111+/Safari 16.4+/Firefox 113+). App root needs `position: relative; z-index: 1;` so content sits above the `body::before` grain.
