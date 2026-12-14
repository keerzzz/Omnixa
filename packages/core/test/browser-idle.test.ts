import { expect } from "bun:test"
import { Context, Deferred, Effect, Fiber, RcMap, Schedule, Schema, Stream } from "effect"
import { Browser } from "@omnixa/plugin-browser/rpc"
import { SessionEvent } from "@omnixa/schema/session-event"
import { SessionStatusEvent } from "@omnixa/schema/session-status-event"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { makeGlobalNode } from "@omnixa/util/effect/app-node"
import { Global } from "@omnixa/util/global"
import { Bus } from "@omnixa/core/bus"
import { Database } from "@omnixa/core/database/database"
import { Location } from "@omnixa/core/location"
import { LocationActivity } from "@omnixa/core/location-activity"
import { LocationServiceMap } from "@omnixa/core/location-services"
import { Permission } from "@omnixa/core/permission"
import { ApprovalPresence } from "@omnixa/core/permission/approval-presence"
import { Plugin } from "@omnixa/core/plugin"
import { Rpc } from "@omnixa/core/rpc"
import { AbsolutePath } from "@omnixa/core/schema"
import { Session } from "@omnixa/core/session"
import { SessionExecution } from "@omnixa/core/session/execution"
import { SessionStore } from "@omnixa/core/session/store"
import { Tool } from "@omnixa/core/tool"
import { tempGlobalLayer } from "./fixture/global"
import { isolatedLocation } from "./fixture/isolated-location"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"
import { toolIdentity } from "./lib/tool"

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      Database.node,
      Bus.node,
      Session.node,
      LocationServiceMap.node,
      LocationActivity.node,
      ApprovalPresence.node,
    ]),
    [
      Global.node.replace(tempGlobalLayer),
      ...isolatedLocation,
      LocationActivity.node.replace(
        makeGlobalNode({
          service: LocationActivity.Service,
          layer: LocationActivity.layer({ timeToLive: "2 seconds", sweepInterval: "100 millis" }),
          deps: [Bus.node, LocationServiceMap.node, SessionExecution.node, SessionStore.node],
        }),
      ),
    ],
  ),
)

it.live(
  "idle eviction ends the browser attachment and permits a fresh attachment",
  () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const ref = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
      const locations = yield* LocationServiceMap.Service
      const context = yield* locations.contextEffect(ref).pipe(Effect.scoped)
      yield* Plugin.awaitActivation.pipe(Effect.provideContext(context))
      const sessions = yield* Session.Service
      const session = yield* sessions.create({ location: ref })
      const rpc = Context.get(context, Rpc.Service).client(Browser.Definition)
      const attachment = { sessionID: session.id, connectionID: crypto.randomUUID() }
      const state = { ...attachment, state: { tabs: [], focusedTabID: null } }
      const pending = yield* rpc
        .attach({ ...attachment, version: 4 })
        .pipe(Effect.provide(locations.get(ref)), Effect.flip, Effect.forkScoped)
      yield* rpc.state(state).pipe(
        Effect.retry({
          while: (error) => "type" in error && error.type === "unavailable",
          schedule: Schedule.spaced("10 millis"),
        }),
        Effect.timeout("5 seconds"),
      )

      // Real idle cleanup must end the long-lived request, not leave a second registry behind it.
      expect(yield* Fiber.join(pending).pipe(Effect.timeout("10 seconds"))).toMatchObject({ type: "rpc.unavailable" })
      expect(yield* RcMap.has(locations.rcMap, LocationServiceMap.canonical(ref))).toBe(false)
      expect(yield* rpc.state(state).pipe(Effect.flip)).toMatchObject({ type: "rpc.unavailable" })

      const replacement = yield* locations.contextEffect(ref)
      yield* Plugin.awaitActivation.pipe(Effect.provideContext(replacement))
      const fresh = Context.get(replacement, Rpc.Service).client(Browser.Definition)
      const resumed = yield* fresh.attach({ ...attachment, version: 4 }).pipe(Effect.forkScoped)
      yield* fresh.state(state).pipe(
        Effect.retry({
          while: (error) => "type" in error && error.type === "unavailable",
          schedule: Schedule.spaced("10 millis"),
        }),
        Effect.timeout("5 seconds"),
      )
      expect(resumed.pollUnsafe()).toBeUndefined()
      yield* Fiber.interrupt(resumed)
    }),
  30_000,
)

const browserPluginIt = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([Database.node, Bus.node, Session.node, LocationServiceMap.node, ApprovalPresence.node]),
    [Global.node.replace(tempGlobalLayer), ...isolatedLocation],
  ),
)

browserPluginIt.live(
  "enforces browser.origin/tab.claim/sensitive permissions, post-approval target drift, and V2 session lifecycle release through real plugin-browser",
  () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const ref = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
      const locations = yield* LocationServiceMap.Service
      const context = yield* locations.contextEffect(ref)
      yield* Plugin.awaitActivation.pipe(Effect.provideContext(context))
      const sessions = yield* Session.Service
      const bus = yield* Bus.Service
      const presence = yield* ApprovalPresence.Service
      yield* presence.bindResponder({ custom: true })
      const rpc = Context.get(context, Rpc.Service).client(Browser.Definition)
      const tools = Context.get(context, Tool.Service)
      const permission = Context.get(context, Permission.Service)

      const extTabID = Browser.TabID.make(`tab_${crypto.randomUUID()}`)
      const session = yield* sessions.create({
        location: ref,
        permissions: [
          {
            action: "browser.tab.claim",
            resource: `extension:desktop:https://corp.internal:${extTabID}`,
            effect: "allow",
          },
          { action: "browser.origin", resource: "extension:desktop:https://corp.internal", effect: "allow" },
          { action: "browser.origin", resource: "extension:desktop:https://denied.internal", effect: "deny" },
          { action: "browser.sensitive", resource: "extension:desktop:https://corp.internal:evaluate", effect: "deny" },
        ],
      })

      const connectionID = `conn_${crypto.randomUUID()}`
      const attachment = { sessionID: session.id, connectionID }
      const unclaimedTab: Browser.Tab = {
        id: extTabID,
        url: "https://corp.internal/admin",
        title: "Admin",
        loading: false,
        canGoBack: false,
        canGoForward: false,
        generation: 1,
        backend: "extension",
        networkHost: "desktop",
        claimed: false,
      }
      const claimedTab: Browser.Tab = { ...unclaimedTab, claimed: true }

      const receivedCommands: Browser.Command[] = []
      const releaseReasons: Browser.ReleaseReason[] = []
      const releaseEventSeen = yield* Deferred.make<void>()

      const attachFiber = yield* rpc.attach({ ...attachment, version: 4 }).pipe(Effect.forkScoped)
      yield* rpc
        .state({
          ...attachment,
          state: { tabs: [unclaimedTab], focusedTabID: extTabID, backend: "extension", networkHost: "desktop" },
        })
        .pipe(
          Effect.retry({
            while: (error) => "type" in error && error.type === "unavailable",
            schedule: Schedule.spaced("10 millis"),
          }),
          Effect.timeout("5 seconds"),
        )

      // Subscribe to real RPC control events on Bus to handle command dispatch and observe release signals.
      const controlFiber = yield* bus.subscribe().pipe(
        Stream.runForEach((event) => {
          if (event.type !== "rpc.experimental.browser.control") return Effect.void
          const parsed = Schema.decodeUnknownOption(Browser.Control)(event.data)
          if (parsed._tag === "None" || parsed.value.connectionID !== connectionID) return Effect.void
          const control = parsed.value
          if (control.type === "release") {
            releaseReasons.push(control.reason)
            if (releaseReasons.length >= 2) return Deferred.succeed(releaseEventSeen, undefined).pipe(Effect.asVoid)
            return Effect.void
          }
          if (control.type !== "command") return Effect.void
          return rpc.command({ ...attachment, requestID: control.requestID }).pipe(
            Effect.flatMap((cmd) => {
              receivedCommands.push(cmd)
              const outcome: Browser.Outcome =
                cmd.action.type === "tabs.claim"
                  ? { type: "success", result: { value: claimedTab, files: [] } }
                  : { type: "success", result: { value: claimedTab, files: [] } }
              return rpc.result({
                ...attachment,
                requestID: control.requestID,
                outcome: Schema.encodeSync(Browser.Outcome)(outcome),
              })
            }),
            Effect.ignore,
          )
        }),
        Effect.forkScoped({ startImmediately: true }),
      )

      const registered = yield* tools.list()
      const runBrowserTool = (fullName: string, input: Record<string, unknown>) =>
        Effect.gen(function* () {
          const entry = registered.find((tool) => {
            const ns = tool.options?.namespace
            const key = ns ? `${ns}.${tool.name}` : tool.name
            return key === fullName
          })
          if (!entry) return yield* new Tool.Error({ message: `Missing registered tool: ${fullName}` })
          return yield* entry.execute(input, {
            sessionID: session.id,
            agent: toolIdentity.agent,
            messageID: toolIdentity.messageID,
            id: Tool.CallID.make(`call_${crypto.randomUUID()}`),
            progress: () => Effect.void,
          })
        }).pipe(
          Effect.map((result) => ({ status: "completed" as const, result })),
          Effect.catch((error) =>
            Effect.succeed({
              status: "error" as const,
              message: error instanceof Error ? error.message : String(error),
            }),
          ),
          Effect.provideContext(context),
        )

      // 1. Unclaimed external user tab rejects evaluate before permission or RPC.
      const unclaimed = yield* runBrowserTool("browser.evaluate", { tabID: extTabID, script: "1 + 1" })
      expect(unclaimed.status).toBe("error")
      expect(unclaimed.status === "error" ? unclaimed.message : "").toContain("[browser.tab_unclaimed]")
      expect(receivedCommands).toHaveLength(0)

      // 2. Explicit tabs.claim passes via browser.tab.claim and reaches RPC (with extension target metadata).
      const claimRes = yield* runBrowserTool("browser.tabs.claim", { tabID: extTabID })
      expect(claimRes).toMatchObject({ status: "completed" })
      expect(receivedCommands.map((c) => c.action.type)).toEqual(["tabs.claim"])
      expect(receivedCommands[0]?.target).toBeDefined()

      // 2b. Built-in IAB backend must NOT receive the extension target format (preserves chromium.ts inspect() contract).
      const iabTabID = Browser.TabID.make(`tab_${crypto.randomUUID()}`)
      const iabTab: Browser.Tab = {
        id: iabTabID,
        url: "https://allowed.internal/iab",
        title: "IAB Page",
        loading: false,
        canGoBack: false,
        canGoForward: false,
        generation: 1,
        backend: "iab",
        networkHost: "server",
        claimed: true,
      }
      yield* rpc.state({
        ...attachment,
        state: { tabs: [iabTab], focusedTabID: iabTabID, backend: "iab", networkHost: "server" },
      })
      const iabClick = yield* runBrowserTool("browser.click", { tabID: iabTabID, ref: "@e1" })
      expect(iabClick).toMatchObject({ status: "completed" })
      const iabCommand = receivedCommands.find((c) => c.action.type === "click")
      expect(iabCommand).toBeDefined()
      expect(iabCommand?.target).toBeUndefined()

      // Update state to claimed extension tab; now sensitive evaluate is denied by browser.sensitive (NOT swallowed by browser:* allow).
      yield* rpc.state({
        ...attachment,
        state: { tabs: [claimedTab], focusedTabID: extTabID, backend: "extension", networkHost: "desktop" },
      })
      const deniedSensitive = yield* runBrowserTool("browser.evaluate", { tabID: extTabID, script: "1 + 1" })
      expect(deniedSensitive.status).toBe("error")
      expect(deniedSensitive.status === "error" ? deniedSensitive.message : "").toContain("[browser.permission_denied]")
      expect(deniedSensitive.status === "error" ? deniedSensitive.message : "").toContain("browser.sensitive")
      expect(receivedCommands).toHaveLength(2)

      // 3. Denied origin is blocked by browser.origin (NOT swallowed by browser:* allow).
      const deniedNav = yield* runBrowserTool("browser.navigate", {
        tabID: extTabID,
        url: "https://denied.internal/secret",
      })
      expect(deniedNav.status).toBe("error")
      expect(deniedNav.status === "error" ? deniedNav.message : "").toContain("browser.origin")
      expect(receivedCommands).toHaveLength(2)

      // 4. Post-approval target drift: tab navigates to another origin while approval ask is pending -> rejected with 0 RPC dispatch.
      yield* rpc.state({
        ...attachment,
        state: {
          tabs: [{ ...claimedTab, url: "https://ask-drift.example/start", generation: 1 }],
          focusedTabID: extTabID,
          backend: "extension",
          networkHost: "desktop",
        },
      })
      const driftCall = yield* Effect.forkScoped(runBrowserTool("browser.click", { tabID: extTabID, ref: "@e1" }))
      const pendingRequest = yield* permission.forSession(session.id).pipe(
        Effect.filterOrFail(
          (list) => list.some((req) => req.action === "browser.origin"),
          () => new Error("waiting for browser.origin approval ask"),
        ),
        Effect.retry({ times: 100, schedule: Schedule.spaced("20 millis") }),
        Effect.map((list) => list.find((req) => req.action === "browser.origin")),
      )
      expect(pendingRequest?.resources).toEqual(["extension:desktop:https://ask-drift.example"])
      yield* rpc.state({
        ...attachment,
        state: {
          tabs: [{ ...claimedTab, url: "https://evil.example/phish", generation: 2 }],
          focusedTabID: extTabID,
          backend: "extension",
          networkHost: "desktop",
        },
      })
      if (pendingRequest) {
        yield* permission.reply({ requestID: pendingRequest.id, reply: "once" })
      }
      const driftResult = yield* Fiber.join(driftCall)
      expect(driftResult.status).toBe("error")
      expect(driftResult.status === "error" ? driftResult.message : "").toContain("[browser.target_drifted]")
      expect(receivedCommands).toHaveLength(2)

      // 5. V2 session idle and execution terminal events emit intentional release control signals.
      yield* bus.publish(SessionStatusEvent.Status, { sessionID: session.id, status: { type: "idle" } })
      yield* bus.publish(SessionEvent.Execution.Succeeded, { sessionID: session.id })
      yield* Deferred.await(releaseEventSeen).pipe(Effect.timeout("5 seconds"))
      expect(releaseReasons).toEqual(["session_idle", "session_terminal"])

      yield* Fiber.interrupt(controlFiber)
      yield* Fiber.interrupt(attachFiber)
    }),
  30_000,
)
