# Pluggable Substrate

This contract defines the cross-package rules and ownership boundaries for Omnixa V2's pluggable substrate across Core plugins, authored assets, GUI extensions, and Shell hosts. It complements [GUI extensions](../../packages/gui-extensions/README.md), [Plugin SDK](../../packages/plugin/README.md), [Session](./session.md), and [Tools](./tools.md) without duplicating their per-package APIs.

## 1. Authority and Layer Placement

The [V2 specification index](./README.md) determines authority when these cross-package rules overlap with an owner’s domain contract.

| Concern                                                                | Owning Layer                                        | What It Must Not Own                                      |
| ---------------------------------------------------------------------- | --------------------------------------------------- | --------------------------------------------------------- |
| Public wire/storage shapes, IDs, durable event payloads                | [Schema](../../packages/schema/src)                 | Runtime policy decisions or side-effectful I/O            |
| HTTP endpoints, transport errors, OpenAPI surface                      | [Protocol](../../packages/protocol/src)             | Business state or direct storage access                   |
| Request routing, authentication, transport encoding, and the EventFeed | [Server](../../packages/server/src)                 | A second owner of business rules or stored state          |
| Durable facts, permissions, Session/Task/Asset/Review owners           | [Core](../../packages/core/src)                     | Window layout, Solid UI state, or route tabs              |
| Generated Promise/Effect APIs and shared Solid Data cache              | [Client](../../packages/client/src)                 | Parallel truth stores or hand-edited generated files      |
| Shell, routes, Draft, Home, Session screen, extension host             | [App](../../packages/app/src)                       | Extension IDs, DOM selectors, or extension storage keys   |
| Pluggable panels, slots, commands, links, native main IPC              | [GUI extensions](../../packages/gui-extensions/src) | Direct Server/Core imports, `@/` app paths, or second SSE |

- **Dependency direction**: `Schema -> Core & Protocol -> Server`; `Client` consumes `Schema` and `Protocol` via formal codegen (`bun run generate` in `packages/client`). `App` consumes `Client`, `Schema`, `GUI extensions`, `Session UI`, and `UI`.
- **Asset inventory vs. Session adoption**: `AssetKindRegistry` describes the asset inventory and its operations; each asset kind’s owning service controls discovery, authoring, and persistence. a Session or `Composition.Snapshot` adopts explicit versioned references only at explicit user submission/start, never implicitly from browsing or previewing.

## 2. Control Plane vs. Data Plane (Revocation vs. Persistence)

- **UI and tool revocation never mutates durable user data**: Disabling or unloading a GUI extension withdraws its `Panel`, `Slot`, `Command`, `MenuItem`, `LinkHandler`, `SettingsPage`, `Server`, `TitlebarItem`, and `Style` contributions cleanly. Withdrawing a scoped Core tool registration changes subsequent Physical Attempt snapshots. An already captured snapshot can still use its registrations; this lifecycle alone does not revoke permissions or undo external effects.
- **No cascading deletion**: Unplugging an extension or plugin must never delete, overwrite, or silently cancel durable Sessions, authored assets, saved `WorkArtifact` files, `WorkReview` records, `Schedule` rules, or active backend runs. Re-enabling restores access to the preserved authoritative state.
- **Fail-closed on missing hard dependencies**: An extension declares hard requirements in `requires` (blocks activation while missing) and graceful degradation in `uses` (`Live<T>` transitions across `pending`, `active`, `inactive`, `blocked`). Missing required dependencies never silently fall back to an unverified substitute.

## 3. Public Events, Business Writes, and Native IPC

- **Single authoritative write path**: Client-initiated business mutations route through `Client` -> `Protocol` -> `Server` -> owning `Core` service. GUI extensions and `App` surfaces must not write business records through Electron IPC or browser local storage as a substitute for Server persistence.
- **Shared public event stream**: Live updates consume the single encoded Server EventFeed SSE stream (fed by Core `EventV2.listen()`) held by `Client` via `ServerRef.data` / `sdk.event`. Panels and slots reuse the existing connection for that Server. They must not open a private event stream or broadcast private user content at instance scope.
- **Typed desktop IPC**: Native OS/Electron capabilities (window chrome, local file-manager reveal, WSL/SSH discovery, updater, extension storage bridge) live in `main.ts` behind typed `Ipc` contracts checked by `builtins.typecheck.ts`. Web builds must degrade cleanly when `Ipc` is `inactive`.

## 4. Extension Lifetimes and UI State

- **Three distinct UI lifetimes**:
  - `MountedSession`: Frozen per routed session/directory (`key` identifies per-session state).
  - `SessionScreen`: Constant per routed screen (`screen` owns workspace files, comments, and composer).
  - `SessionTargetRef`: Identifies an arbitrary target Session on a live `ServerRef` without requiring a Shell tab.
- **Hydration and cancellation**: Read `Store.session` only after `value !== undefined` (desktop storage loads asynchronously over IPC). Async work in panels and slots must capture `ctx.signal`, `server.client`, and `server.attempt` before awaiting and discard stale replies after abort, route switch, or reconnect.
- **Hidden surfaces and width**: Non-visible panels (`!active`) must not poll or trigger network/disk side effects. `Panel.wide` applies solely from the currently active visible side tab; hidden panels never dictate side-region width.

## 5. Admission Gate for New Pluggable Modules

Before merging any new pluggable capability, tests at the owning boundary must verify:

1. **Provider & slot**: Exact extension/plugin ID and standard registry or `SlotMap` target.
2. **Dependency mode**: Verified behavior under `requires` blocking or `uses` optional disabling (`extension-graph.spec.ts`).
3. **Zero-residue withdrawal**: Disabling the module leaves zero dead buttons, blank frames, or lost durable records.
4. **Concurrency & reconnect**: Stale replies after target switch or `server.attempt` bump are discarded (`extension-host.spec.ts`).
5. **Cross-mode isolation**: Unrelated product modes incur zero extra requests or layout regressions.
