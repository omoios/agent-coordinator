# Learnings - Wave 1: Scaffold chat package

## Key Findings

### Void Package Versions
- `void` and `@void/react` latest version: `0.9.0` (not `^0.1.0` as guessed)
- `voidPlugin()` is exported from `"void"` (the main entry), not `"void/vite"`
- `voidReact()` from `"@void/react/plugin"` works as documented
- `void` requires `@void/md` as a peer dependency at matching version

### Void CLI
- `void` CLI does NOT have `build`, `dev`, or `preview` commands
- `void` CLI is for: `init`, `deploy`, `auth`, `project`, `secrets`, `domain`, `database`, `env`, `codegen`, `agent`
- Actual Vite commands (dev/build/preview) are the standard `vite` CLI commands: `vite`, `vite build`, `vite preview`
- Scripts should use `vite` not `void` for dev/build/preview

### Native Build Issues
- `sharp` (dependency of wrangler, which void depends on) fails native build on macOS when node-gyp can't find `node-addon-api`
- Workaround: `npm install --ignore-scripts` works cleanly
- The `sharp` native build failure doesn't affect the actual vite build output

### Void React Pages Mode
- With `pages/` directory present, Void automatically activates Pages mode
- Build output includes both `client` and `ssr` (worker) environments
- Void handles SSR entry generation automatically — no manual entry points needed
- Void generates `wrangler.json` in the SSR dist output automatically
- Tailwind v4 with `@tailwindcss/vite` plugin composes cleanly with Void plugins
