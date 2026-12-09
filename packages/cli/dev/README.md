# CLI and TUI development

From the repository root:

```sh
bun run dev /path/to/project
bun run dev:live /path/to/project
```

`dev` runs the source CLI and production TUI with the OpenTUI Solid preload. Its normal service discovery may start or replace a managed server when the source version differs. Use `bun run dev --server URL /path/to/project` for an explicit server, or `bun run dev --standalone /path/to/project` for a private server.

`dev:live` discovers the elected server using installed `omnixa service status`, reads `omnixa service get password` privately, then launches the source CLI with an explicit `--server`, `OMNIXA_PASSWORD`, and `OMNIXA_TUI_CHANNEL=dev`. It preserves the selected directory and `OMNIXA_STORY`. A stopped server or failed credential lookup exits with an actionable error. The credential is never printed by the launcher. An explicit server connection reports version mismatch and continues without replacing the server.

```sh
OMNIXA_STORY=<story-id> bun run dev:live /path/to/project
```

Read [the verification protocol](../../../docs/testing.md#本机智能体验证) before running tests or builds. The controlled launcher keeper is `packages/cli/test/dev-live.test.ts`; it supplies an installed-command fixture and isolated server.

## Internal Vite refresh hooks

This directory also contains the Vite + `solid-refresh` integration. It has no root launcher script. The following describes those internal hooks when explicitly wired by a development host:

- Component edits hot-update through the existing Solid refresh runtime.
- Full reloads await TUI cleanup and restore the current route: the selected session, Home workspace, or plugin page. They do not preserve composer drafts or other component-local state, and do not replay launch prompts, route prompts, `--continue`, or `--fork`.
- Correcting syntax errors retries a failed reload. The backend stays alive.
- Refreshable components get local error boundaries. A render failure during a hot update triggers one full UI reload. If the fresh render also fails, the error appears in the shared themed Dialog rather than causing a reload loop. Only the latest error is shown. Escape dismisses it; saving retries failed components. State within remounted components can still reset, especially when several components share an edited file.
- Launcher/config/dependency changes require restarting the development client.

`vite.ts` registers a Bun runtime module that supplies the Vite runner for the CLI's existing static `@omnixa/tui` import. This registration runs only in the dev launcher; production handlers and their import graph are unchanged. `tui.ts` owns Vite and the TUI lifecycle. `entry.ts` loads the real application source through Vite. `host.js` keeps lifecycle ownership outside Vite's reloadable module cache. No production CLI handler, TUI component, or route changes are needed.

`refresh.ts` delegates component replacement to stock `solid-refresh`, wrapping each returned component proxy in Solid's standard ErrorBoundary. It preserves registered context identities during module evaluation: Vite's native runner can re-evaluate cyclic dependencies without invoking their HMR accept callbacks, which is too late for stock context patching. `refresh-runtime.d.ts` supplies types for the package's existing deep runtime export.

Vite redirects imports of the TUI route context through `route.tsx`, a dev-only wrapper around the real provider. It saves plain route snapshots in the external `host.js`, including nested Home location and plugin page data. Production route code is unchanged. Recovery is armed only for a hot update, consumed before requesting a full reload, and disarmed when the update settles or the full reload starts.

The entry initializes the error overlay after loading the app graph because the shared dialog and theme modules themselves use the refresh runtime.

External native-loaded plugins remain experimental across full reloads because their process-lifetime runtime mappings can retain an older Solid generation.
