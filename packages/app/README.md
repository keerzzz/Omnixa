# Omnixa App

The shared Solid Web workspace used by the browser and Electron renderer. Package ownership and UI contracts are in [ARCHITECTURE.md](../../ARCHITECTURE.md), [DESIGN.md](../../DESIGN.md), and [AGENTS.md](AGENTS.md).

## Development

Use Bun 1.4.2 from the root `packageManager` and install workspace dependencies with `bun install` from the repository root. Start the source server and frontend in separate terminals:

```bash
# Repository root, terminal 1
bun run --cwd packages/cli dev serve --port 4196

# Repository root, terminal 2
VITE_OMNIXA_SERVER_PORT=4196 bun run dev:web
```

Open the Vite address, connect to the server, and choose a provider and default model in Settings. Enter the server password in the connection form when required, or use `omnixa pair` to generate a pairing link. Custom is disabled by default; set `OMNIXA_CUSTOM_MODE=true` on the server process to enable it.

`bun run build` from this package creates production assets in `dist`; `bun run serve` previews them. For Electron development, use `bun run dev:desktop` from the repository root with Node.js installed. See the [Desktop guide](../desktop/README.md) for packaging.

## Verification

Follow the [local verification protocol](../../docs/testing.md#本机智能体验证) before running package checks. The package has separate `test:unit`, `test:browser`, `typecheck`, and `typecheck:e2e` scripts. E2E type checking is required independently of the app type check.

## E2E Testing

Locally, Playwright starts the Vite dev server automatically via `webServer`, or reuses one already running at the configured address. The browser suite uses isolated API fixtures rather than a live omnixa backend.

```bash
bunx playwright install chromium
bun run test:e2e:local
bun run test:e2e:local -- --grep "settings"
```

CI builds the app once and runs the same suite against Vite preview, serving production assets from `dist`. Managed built runs never reuse an existing server, so a running dev server cannot silently replace the production build. To run this mode locally:

```bash
bun run test:e2e:built
bun run test:e2e:built -- --grep "settings"
```

To test an already-running dev server without starting or building a server:

```bash
PLAYWRIGHT_BASE_URL=http://127.0.0.1:4444 bun run test:e2e
```

For an already-running production build, also set `PLAYWRIGHT_BUILD=1` so the fixture API uses the app's origin:

```bash
PLAYWRIGHT_BUILD=1 PLAYWRIGHT_BASE_URL=http://127.0.0.1:4444 bun run test:e2e
```

External targets must use HTTP because fixture URLs use HTTP. `PLAYWRIGHT_BASE_URL` skips server startup and building in either mode.

Compiled CLI startup and service lifecycle coverage runs separately in CI via `packages/cli/script/service-smoke.ts`.

Environment options:

- `PLAYWRIGHT_BUILD=1` (build and preview locally; always enabled when `CI` is set)
- `PLAYWRIGHT_SERVER_HOST` / `PLAYWRIGHT_SERVER_PORT` (dev fixture API address, default: `127.0.0.1:4196`; built runs use the app's origin, matching production)
- `PLAYWRIGHT_PORT` (managed dev or preview server port, default: `3000`)
- `PLAYWRIGHT_BASE_URL` (use an externally managed app instead of starting a server; otherwise defaults to `http://127.0.0.1:<PLAYWRIGHT_PORT>`)

## Serving the app

Build the app with `bun run build` and preview it with `bun run serve` from `packages/app`.
The CLI serves the bundled app through `omnixa serve`. Static hosting can use this package's `dist` output
and connect to a separately configured server.

`VITE_OMNIXA_SERVER_MODE` controls which server the web build provides at startup:

| Mode               | Initial server                                                                     |
| ------------------ | ---------------------------------------------------------------------------------- |
| `none`             | No initial server.                                                                 |
| `origin` (default) | The current page's origin. CLI builds explicitly use this mode for `omnixa serve`. |

In Vite development mode, `origin` uses `VITE_OMNIXA_SERVER_HOST` / `VITE_OMNIXA_SERVER_PORT`
(default: `http://localhost:4196`) instead of the frontend origin. Both modes restore user-added servers
from storage. Desktop provides the local server it discovers or starts through native initialization.

With no configured servers, or when the only server rejects the saved credentials, the app shows a full-screen
connection form. Enter a server address and password, paste a link from `omnixa pair`, or choose
**Scan QR code** to read its QR code. Pairing links are single-use; the app exchanges them for a session token
and immediately attempts to connect. Failed connections leave the details available
to edit and retry with **Connect**. Credentials are checked before saving the server. Camera access requires
HTTPS (or localhost) and browser permission. Saved offline servers continue to use the normal app UI.

When the service is exposed through an HTTPS reverse proxy, advertise its external address at runtime:

```bash
omnixa pair --url https://omnixa.example.com
```

This replaces the addresses in the printed links and QR code.
The proxy URL must reach the Omnixa API, not just the frontend. For separate frontend and API processes,
route `/api` to the service while preserving the `/api` prefix. No machine-specific app or CLI build is required.

When an HTTPS page fails to connect to a non-loopback HTTP server, the connection forms show a specific
HTTPS-to-HTTP error instead of the generic connection failure. HTTP servers on `localhost`, `*.localhost`,
`127.0.0.0/8`, or `::1` are treated as trustworthy loopback targets. Connection attempts still run, since
browser local-network permissions can allow some HTTP LAN connections.
QR scanning is enabled only in a browser-reported secure context with camera support and an available
video input; insecure pages and unavailable cameras show an explanation beside the disabled action.

### A separate model for Meta's CLI tasks

In **Settings → Providers → Default model for delegated CLIs**, choose the provider, model and saved API key account together. The same choice is available beside eligible models in **Settings → Models**. **Use CLI defaults** clears this preference without changing the primary conversation's model. Older servers do not advertise this setting.

For the first supported route, save a global **Messages** provider with a `/v1` base URL, a model and a stored key. Configure the `claude-code` CLI target with `command: "claude"` and `transport: "sdk"`. The endpoint must use HTTPS, or HTTP on loopback. Request header/body overrides, project-only sources, OAuth, background execution, and resuming a completed isolated CLI session are not supported by this route. A configured but unavailable selection fails instead of falling back to the CLI account.

A new foreground Meta delegation uses a fresh Claude profile and passes only the selected API key to that process. Exiting or cancelling the invocation releases the profile. No normal Claude configuration or model list needs to be restored. A hard kill of the Omnixa server can leave its temporary directory; the feature does not delete other processes' directories on restart.
