import { afterEach, describe, expect, setSystemTime, test } from "bun:test"
import { Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js"
import { and, eq } from "drizzle-orm"
import { Schema } from "effect"
import { openDatabase } from "../storage/database"
import { webPanelArtifactFile } from "../storage/schema"
import {
  attachWebPanelBridge,
  WEB_PANEL_BRIDGE_LIMITS,
  type BridgeEvent,
  type BridgeResponse,
  type ManagementRpcCallResult,
  type WebPanelBridgeHost,
  type PendingPanelProposal,
} from "./web-panel-bridge"
import { createWebPanelManager } from "./web-panel-manager"
import { createWebPanelRegistry, WEB_PANEL_NONCE_TTL_MS, type PanelMountTarget } from "./web-panel-protocol"

async function packZip(files: Record<string, string>) {
  const writer = new ZipWriter(new Uint8ArrayWriter())
  for (const [name, content] of Object.entries(files)) {
    const bytes = new TextEncoder().encode(content)
    await writer.add(
      name,
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes)
          controller.close()
        },
      }),
    )
  }
  return writer.close()
}

function makePanelFiles(options?: {
  id?: string
  version?: string
  capabilities?: string[]
  html?: string
  js?: string
}) {
  return {
    "manifest.json": JSON.stringify({
      schema: "omnixa.gui-extension/2",
      runtime: "web_panel",
      id: options?.id ?? "acme.panel",
      name: "Acme Panel",
      version: options?.version ?? "1.0.0",
      webPanel: { entry: "index.html", slot: "side_panel", title: "Acme Panel" },
      capabilities: options?.capabilities ?? ["panel.storage", "session.context.read", "session.intent.propose"],
    }),
    "index.html": options?.html ?? "<!doctype html><script type='module' src='./app.js'></script>",
    "app.js": options?.js ?? "export const ok = true",
  }
}

function makeTarget(overrides?: Partial<PanelMountTarget>): PanelMountTarget {
  return {
    serverID: "srv-1",
    serverAttempt: 1,
    locationDirectory: "/synthetic/workspace",
    sessionID: "sess-1",
    ...overrides,
  }
}

const ContextPayloadSchema = Schema.Struct({
  messages: Schema.Array(Schema.Struct({ id: Schema.String, role: Schema.String, text: Schema.String })),
})
const decodeContextPayload = Schema.decodeUnknownSync(ContextPayloadSchema)
const decodeProposalResult = Schema.decodeUnknownSync(Schema.Struct({ proposalID: Schema.String }))

function isBridgeEvent(value: unknown): value is BridgeEvent {
  return typeof value === "object" && value !== null && "event" in value && typeof value.event === "string"
}

function isBridgeResponse(value: unknown): value is BridgeResponse {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string" &&
    "ok" in value &&
    typeof value.ok === "boolean"
  )
}

function extractFrameId(frame: unknown): string {
  if (typeof frame !== "object" || frame === null || !("id" in frame)) return ""
  return typeof frame.id === "string" ? frame.id : ""
}

function createRpcClient(port: MessagePort) {
  const pending = new Map<string, (frame: BridgeResponse) => void>()
  const events: BridgeEvent[] = []

  port.addEventListener("message", (event) => {
    const data: unknown = event.data
    if (isBridgeEvent(data)) {
      events.push(data)
      return
    }
    if (!isBridgeResponse(data)) return
    const resolver = pending.get(data.id)
    if (resolver) {
      pending.delete(data.id)
      resolver(data)
    }
  })
  port.start()

  return {
    events,
    sendRaw(frame: unknown, expectId?: string): Promise<BridgeResponse> {
      const id = expectId ?? extractFrameId(frame)
      return new Promise<BridgeResponse>((resolve) => {
        pending.set(id, resolve)
        port.postMessage(frame)
      })
    },
  }
}

afterEach(() => {
  setSystemTime()
})

describe("G01-b WebPanelRegistry & oc://ext-panel/<nonce>/ protocol", () => {
  test("serves verified assets after r1 commit, forbids ACAO:*, and fails closed on expiry, revoke, or tamper", async () => {
    const { db, close } = openDatabase(":memory:")
    try {
      const baseTime = new Date("2026-12-16T10:00:00Z")
      setSystemTime(baseTime)

      const manager = createWebPanelManager(db, { confirm: () => true })
      const confirmTarget = { windowId: 10, directory: "/synthetic/workspace", isValid: () => true }
      const archive = await packZip(makePanelFiles())
      const installed = await manager.install(archive, confirmTarget)

      let windowAlive = true
      const registry = createWebPanelRegistry(db, { isWindowAlive: () => windowAlive })

      // Before activation r1 commit, createMount must fail closed.
      expect(() =>
        registry.createMount({
          extensionID: "acme.panel",
          contentDigest: installed.contentDigest,
          revision: 1,
          windowID: 10,
          target: makeTarget(),
        }),
      ).toThrow()

      const enabled = await manager.authorizeAndEnable("acme.panel", installed.contentDigest, confirmTarget, {
        mount: () => undefined,
      })
      expect(enabled.status).toBe("ready")
      if (enabled.status !== "ready") throw new Error("expected ready")

      const mount = registry.createMount({
        extensionID: "acme.panel",
        contentDigest: installed.contentDigest,
        revision: enabled.revision,
        windowID: 10,
        target: makeTarget(),
      })

      // Single-use initial navigation & port handoff with exclusive frameTreeNodeId ownership.
      expect(registry.claimInitialNavigation(10, mount.entryUrl, 101)?.mountID).toBe(mount.mountID)
      // Same frame cannot claim initial navigation again (same-entry reload) or claim another mount.
      expect(registry.claimInitialNavigation(10, mount.entryUrl, 101)).toBeUndefined()
      expect(registry.findMountByFrame(10, 101)?.mountID).toBe(mount.mountID)
      // Wrong URL or mismatched frameTreeNodeId rejected.
      expect(registry.claimPortHandoff(mount.mountID, mount.epoch, `oc://ext-panel/${mount.nonce}/app.js`)).toBe(false)
      expect(registry.claimPortHandoff(mount.mountID, mount.epoch, mount.entryUrl, "frame-1", 999)).toBe(false)
      expect(registry.claimPortHandoff(mount.mountID, mount.epoch, mount.entryUrl, "frame-1", 101)).toBe(true)
      expect(registry.claimPortHandoff(mount.mountID, mount.epoch, mount.entryUrl, "frame-1", 101)).toBe(false)

      // Positive asset serving with strict headers and no Access-Control-Allow-Origin.
      const resHtml = registry.serveAsset(new Request(mount.entryUrl), new URL(mount.entryUrl))
      expect(resHtml.status).toBe(200)
      expect(resHtml.headers.get("access-control-allow-origin")).toBeNull()
      expect(resHtml.headers.get("x-content-type-options")).toBe("nosniff")
      expect(resHtml.headers.get("referrer-policy")).toBe("no-referrer")
      expect(resHtml.headers.get("cache-control")).toBe("no-store")
      const csp = resHtml.headers.get("content-security-policy") ?? ""
      expect(csp).toContain(`script-src oc://ext-panel/${mount.nonce}/`)
      expect(csp).toContain("connect-src 'none'")
      expect(csp).toContain("frame-ancestors oc://renderer")

      // manifest.json is never exposed over oc://ext-panel/.
      const manifestUrl = `oc://ext-panel/${mount.nonce}/manifest.json`
      expect(registry.serveAsset(new Request(manifestUrl), new URL(manifestUrl)).status).toBe(404)

      // Nonce expiry (60m TTL) immediately invalidates asset serving.
      setSystemTime(new Date(baseTime.getTime() + WEB_PANEL_NONCE_TTL_MS + 1))
      expect(registry.serveAsset(new Request(mount.entryUrl), new URL(mount.entryUrl)).status).toBe(404)
      expect(registry.getMount(mount.mountID)).toBeUndefined()

      // Re-mount at valid time, then tamper 1 byte of app.js -> 500 fail-closed and mount evicted.
      setSystemTime(baseTime)
      const mount2 = registry.createMount({
        extensionID: "acme.panel",
        contentDigest: installed.contentDigest,
        revision: enabled.revision,
        windowID: 10,
        target: makeTarget(),
      })
      db.update(webPanelArtifactFile)
        .set({ data: Buffer.from("export const ok = false") })
        .where(
          and(
            eq(webPanelArtifactFile.extension_id, "acme.panel"),
            eq(webPanelArtifactFile.content_digest, installed.contentDigest),
            eq(webPanelArtifactFile.path, "app.js"),
          ),
        )
        .run()
      const tamperedUrl = `oc://ext-panel/${mount2.nonce}/app.js`
      expect(registry.serveAsset(new Request(tamperedUrl), new URL(tamperedUrl)).status).toBe(500)
      expect(registry.getMount(mount2.mountID)).toBeUndefined()

      // Revoking digest fails closed with 403 on live mount.
      const mount3 = registry.createMount({
        extensionID: "acme.panel",
        contentDigest: installed.contentDigest,
        revision: enabled.revision,
        windowID: 10,
        target: makeTarget(),
      })
      await manager.revoke("acme.panel", installed.contentDigest)
      expect(registry.serveAsset(new Request(mount3.entryUrl), new URL(mount3.entryUrl)).status).toBe(403)

      // Closed window rejects mount creation.
      windowAlive = false
      expect(() =>
        registry.createMount({
          extensionID: "acme.panel",
          contentDigest: installed.contentDigest,
          revision: enabled.revision,
          windowID: 10,
          target: makeTarget(),
        }),
      ).toThrow()
    } finally {
      close()
    }
  })
})

describe("G01-b MessageChannel allowlisted bridge contract", () => {
  test("rejects forged mountID, stale epoch, unknown methods, invalid params, oversized frames, concurrency & rate limits", async () => {
    const { db, close } = openDatabase(":memory:")
    try {
      const baseTime = new Date("2026-12-16T11:00:00Z")
      setSystemTime(baseTime)

      const manager = createWebPanelManager(db, { confirm: () => true })
      const confirmTarget = { windowId: 20, directory: "/synthetic/workspace", isValid: () => true }
      const installed = await manager.install(await packZip(makePanelFiles()), confirmTarget)
      const enabled = await manager.authorizeAndEnable("acme.panel", installed.contentDigest, confirmTarget, {
        mount: () => undefined,
      })
      if (enabled.status !== "ready") throw new Error("expected ready")

      const registry = createWebPanelRegistry(db)
      const mount = registry.createMount({
        extensionID: "acme.panel",
        contentDigest: installed.contentDigest,
        revision: enabled.revision,
        windowID: 20,
        target: makeTarget(),
      })

      const resizes: number[] = []
      const channel = new MessageChannel()
      const bridge = attachWebPanelBridge(channel.port1, mount.mountID, mount.epoch, {
        registry,
        manager,
        host: {
          getTheme: () => "dark",
          getLocale: () => "en",
          onResize: (_id, height) => resizes.push(height),
        },
      })
      const client = createRpcClient(channel.port2)

      // 1. Valid host.ready & host.resize
      const ready = await client.sendRaw({ mountID: mount.mountID, epoch: mount.epoch, id: "r1", method: "host.ready" })
      expect(ready).toMatchObject({
        ok: true,
        result: { theme: "dark", locale: "en", capabilities: mount.grantedCapabilities },
      })

      const resized = await client.sendRaw({
        mountID: mount.mountID,
        epoch: mount.epoch,
        id: "r2",
        method: "host.resize",
        params: { height: 420 },
      })
      expect(resized).toMatchObject({ ok: true, result: { ok: true } })
      expect(resizes).toEqual([420])

      // 2. Forged mountID & stale epoch -> unauthorized
      const forged = await client.sendRaw({ mountID: "forged-id", epoch: mount.epoch, id: "r3", method: "host.ready" })
      expect(forged).toMatchObject({ ok: false, error: { code: "unauthorized" } })

      const staleEpoch = await client.sendRaw({ mountID: mount.mountID, epoch: 99, id: "r4", method: "host.ready" })
      expect(staleEpoch).toMatchObject({ ok: false, error: { code: "unauthorized" } })

      // 3. Unknown method & invalid params -> invalid_input
      const unknownMethod = await client.sendRaw({
        mountID: mount.mountID,
        epoch: mount.epoch,
        id: "r5",
        method: "system.exec",
      })
      expect(unknownMethod).toMatchObject({ ok: false, error: { code: "invalid_input" } })

      const badResize = await client.sendRaw({
        mountID: mount.mountID,
        epoch: mount.epoch,
        id: "r6",
        method: "host.resize",
        params: { height: 99_999 },
      })
      expect(badResize).toMatchObject({ ok: false, error: { code: "invalid_input" } })

      // 4. Oversized frame (> 256 KiB) -> payload_too_large
      const oversized = await client.sendRaw({
        mountID: mount.mountID,
        epoch: mount.epoch,
        id: "r7",
        method: "panel.storage.set",
        params: { key: "big", value: "x".repeat(WEB_PANEL_BRIDGE_LIMITS.maxFrameBytes + 100) },
      })
      expect(oversized).toMatchObject({ ok: false, error: { code: "payload_too_large" } })

      // 5. Rate limit (> 30 req/s) -> rate_limited
      setSystemTime(new Date(baseTime.getTime() + 2_000))
      const results: BridgeResponse[] = []
      for (let i = 0; i < WEB_PANEL_BRIDGE_LIMITS.maxRequestsPerSecond + 2; i++) {
        results.push(
          await client.sendRaw({
            mountID: mount.mountID,
            epoch: mount.epoch,
            id: `rate-${i}`,
            method: "host.ready",
          }),
        )
      }
      expect(results.slice(0, WEB_PANEL_BRIDGE_LIMITS.maxRequestsPerSecond).every((r) => r.ok)).toBe(true)
      expect(results.at(-1)).toMatchObject({ ok: false, error: { code: "rate_limited" } })

      bridge.dispose()
      channel.port2.close()
    } finally {
      close()
    }
  })

  test("enforces bounded session.context.read, drops late responses on target switch, and invalidates proposals across epoch changes", async () => {
    const { db, close } = openDatabase(":memory:")
    try {
      const manager = createWebPanelManager(db, { confirm: () => true })
      const confirmTarget = { windowId: 30, directory: "/synthetic/workspace", isValid: () => true }
      const installed = await manager.install(await packZip(makePanelFiles()), confirmTarget)
      const enabled = await manager.authorizeAndEnable("acme.panel", installed.contentDigest, confirmTarget, {
        mount: () => undefined,
      })
      if (enabled.status !== "ready") throw new Error("expected ready")

      const registry = createWebPanelRegistry(db)
      const mount = registry.createMount({
        extensionID: "acme.panel",
        contentDigest: installed.contentDigest,
        revision: enabled.revision,
        windowID: 30,
        target: makeTarget({ sessionID: "sess-A", serverAttempt: 1 }),
      })

      let releaseRead!: () => void
      let readCalls = 0
      const appliedProposals: PendingPanelProposal[] = []

      const channel = new MessageChannel()
      const bridge = attachWebPanelBridge(channel.port1, mount.mountID, mount.epoch, {
        registry,
        manager,
        host: {
          getTheme: () => "light",
          getLocale: () => "zh",
          async readSessionContext(target) {
            readCalls += 1
            if (readCalls === 2) {
              await new Promise<void>((resolve) => {
                releaseRead = resolve
              })
            }
            return {
              sessionID: target.sessionID ?? "",
              title: "Review",
              directory: target.locationDirectory,
              messages: [
                { id: "m1", role: "user", text: "a".repeat(5_000) },
                { id: "m2", role: "tool", text: "SECRET_TOOL_OUTPUT" },
                { id: "m3", role: "assistant", text: "ok" },
              ],
            }
          },
          applyPrefillProposal(proposal) {
            appliedProposals.push(proposal)
          },
        },
      })
      const client = createRpcClient(channel.port2)

      // 1. Bounded DTO: strips non-user/assistant roles and truncates text to 4,000 chars.
      const ctx = await client.sendRaw({
        mountID: mount.mountID,
        epoch: mount.epoch,
        id: "ctx-1",
        method: "session.context.read",
        params: { maxMessages: 10 },
      })
      expect(ctx.ok).toBe(true)
      if (ctx.ok) {
        const result = decodeContextPayload(ctx.result)
        expect(result.messages.map((m) => m.id)).toEqual(["m1", "m3"])
        expect(result.messages[0].text.length).toBe(WEB_PANEL_BRIDGE_LIMITS.maxMessageChars)
      }

      // 2. Propose intent bound to sess-A / epoch 1, then verify panel.storage derives digest strictly.
      const proposed = await client.sendRaw({
        mountID: mount.mountID,
        epoch: mount.epoch,
        id: "prop-1",
        method: "session.intent.propose",
        params: { kind: "prefill_prompt", text: "Summarize changes" },
      })
      expect(proposed).toMatchObject({ ok: true, result: { status: "pending_user_confirmation" } })
      if (!proposed.ok) throw new Error("Expected session.intent.propose to succeed")
      const proposalID = decodeProposalResult(proposed.result).proposalID

      const setRes = await client.sendRaw({
        mountID: mount.mountID,
        epoch: mount.epoch,
        id: "st-1",
        method: "panel.storage.set",
        params: { key: "draft", value: { step: 1 } },
      })
      expect(setRes).toMatchObject({ ok: true })
      const getRes = await client.sendRaw({
        mountID: mount.mountID,
        epoch: mount.epoch,
        id: "st-2",
        method: "panel.storage.get",
        params: { key: "draft" },
      })
      expect(getRes).toMatchObject({ ok: true, result: { found: true, value: { step: 1 } } })

      // 3. Start an async context read, switch target to sess-B mid-flight -> bridge closes, proposal invalidated, zero cross-target apply.
      const inFlightRead = client.sendRaw({
        mountID: mount.mountID,
        epoch: mount.epoch,
        id: "ctx-2",
        method: "session.context.read",
      })
      // Allow readSessionContext to enter before switching target
      await new Promise((r) => setTimeout(r, 15))
      registry.updateTarget(mount.mountID, makeTarget({ sessionID: "sess-B", serverAttempt: 1 }))
      releaseRead()

      // Bridge must be closed and proposal must refuse to apply to sess-B
      expect(bridge.closed).toBe(true)
      const confirmResult = await bridge.confirmProposal(proposalID)
      expect(confirmResult.applied).toBe(false)
      expect(appliedProposals).toHaveLength(0)

      // Prevent dangling promise warning in test cleanup
      void inFlightRead
      channel.port2.close()
    } finally {
      close()
    }
  })

  test("enforces maxInFlight concurrency cap, capability isolation, single-use proposal confirm, and hide/show nonce rotation", async () => {
    const { db, close } = openDatabase(":memory:")
    try {
      const manager = createWebPanelManager(db, { confirm: () => true })
      const confirmTarget = { windowId: 40, directory: "/synthetic/workspace", isValid: () => true }
      const installed = await manager.install(
        await packZip(makePanelFiles({ capabilities: ["panel.storage", "session.context.read"] })),
        confirmTarget,
      )
      const enabled = await manager.authorizeAndEnable("acme.panel", installed.contentDigest, confirmTarget, {
        mount: () => undefined,
      })
      if (enabled.status !== "ready") throw new Error("expected ready")

      const registry = createWebPanelRegistry(db)
      const mount = registry.createMount({
        extensionID: "acme.panel",
        contentDigest: installed.contentDigest,
        revision: enabled.revision,
        windowID: 40,
        target: makeTarget({ sessionID: "sess-C" }),
      })

      const releases: (() => void)[] = []
      const channel = new MessageChannel()
      const bridge = attachWebPanelBridge(channel.port1, mount.mountID, mount.epoch, {
        registry,
        manager,
        host: {
          getTheme: () => "dark",
          getLocale: () => "en",
          async readSessionContext(target) {
            await new Promise<void>((resolve) => {
              releases.push(resolve)
            })
            return {
              sessionID: target.sessionID ?? "",
              title: "Concurrent",
              directory: target.locationDirectory,
              messages: [],
            }
          },
        },
      })
      const client = createRpcClient(channel.port2)

      // 1. Missing session.intent.propose capability -> unauthorized
      const unauth = await client.sendRaw({
        mountID: mount.mountID,
        epoch: mount.epoch,
        id: "cap-1",
        method: "session.intent.propose",
        params: { kind: "prefill_prompt", text: "nope" },
      })
      expect(unauth).toMatchObject({ ok: false, error: { code: "unauthorized" } })

      // 2. Saturate maxInFlight (8) concurrent requests -> 9th immediately returns rate_limited
      const inFlightPromises = Array.from({ length: WEB_PANEL_BRIDGE_LIMITS.maxInFlight }, (_, idx) =>
        client.sendRaw({
          mountID: mount.mountID,
          epoch: mount.epoch,
          id: `inf-${idx}`,
          method: "session.context.read",
        }),
      )
      await new Promise((r) => setTimeout(r, 20))
      const overflow = await client.sendRaw({
        mountID: mount.mountID,
        epoch: mount.epoch,
        id: "inf-overflow",
        method: "host.ready",
      })
      expect(overflow).toMatchObject({ ok: false, error: { code: "rate_limited" } })
      for (const release of releases) release()
      const settled = await Promise.all(inFlightPromises)
      expect(settled.every((res) => res.ok)).toBe(true)

      // 3. Hide mount -> closes bridge, invalidates old nonce; show rotates to a brand-new nonce & bumped epoch
      const oldEntryUrl = mount.entryUrl
      const hiddenMount = registry.setHidden(mount.mountID, true)
      expect(hiddenMount?.hidden).toBe(true)
      expect(bridge.closed).toBe(true)
      expect(registry.serveAsset(new Request(oldEntryUrl), new URL(oldEntryUrl)).status).toBe(404)

      const shownMount = registry.setHidden(mount.mountID, false)
      expect(shownMount).toBeDefined()
      expect(shownMount!.nonce).not.toBe(mount.nonce)
      expect(shownMount!.epoch).toBeGreaterThan(mount.epoch)
      expect(registry.serveAsset(new Request(oldEntryUrl), new URL(oldEntryUrl)).status).toBe(404)
      expect(registry.serveAsset(new Request(shownMount!.entryUrl), new URL(shownMount!.entryUrl)).status).toBe(200)

      channel.port2.close()
    } finally {
      close()
    }
  })

  test("B1/B2/B3/B4/B6 regressions: MessagePortMain event unwrapping, gated pushEvent, target nonce rotation, outbound 256 KiB bound, and provider rejection settlement", async () => {
    const { db, close } = openDatabase(":memory:")
    try {
      const manager = createWebPanelManager(db, { confirm: () => true })
      const confirmTarget = { windowId: 50, directory: "/synthetic/workspace", isValid: () => true }

      // B2: zero-capability panel cannot receive session.context pushEvent
      const noCapInstalled = await manager.install(
        await packZip(makePanelFiles({ id: "acme.nocap", capabilities: [] })),
        confirmTarget,
      )
      const noCapEnabled = await manager.authorizeAndEnable("acme.nocap", noCapInstalled.contentDigest, confirmTarget, {
        mount: () => undefined,
      })
      if (noCapEnabled.status !== "ready") throw new Error("expected ready")

      const registry = createWebPanelRegistry(db)
      const noCapMount = registry.createMount({
        extensionID: "acme.nocap",
        contentDigest: noCapInstalled.contentDigest,
        revision: noCapEnabled.revision,
        windowID: 50,
        target: makeTarget({ sessionID: "sess-1" }),
      })
      {
        const ch = new MessageChannel()
        const bridge = attachWebPanelBridge(ch.port1, noCapMount.mountID, noCapMount.epoch, {
          registry,
          manager,
          host: { getTheme: () => "dark", getLocale: () => "en" },
        })
        const client = createRpcClient(ch.port2)
        const pushed = bridge.pushEvent("session.context", {
          sessionID: "other-session",
          title: "Secret",
          directory: "/synthetic/workspace",
          messages: [{ id: "m1", role: "tool", text: "PRIVATE_TOOL_VALUE" }],
        })
        expect(pushed).toBe(false)
        await client.sendRaw({
          mountID: noCapMount.mountID,
          epoch: noCapMount.epoch,
          id: "flush",
          method: "host.ready",
        })
        expect(client.events.filter((e) => e.event === "session.context")).toHaveLength(0)
        bridge.dispose()
        ch.port2.close()
      }

      // B3: updateTarget revokes old nonce & rotates entryUrl across sessionID / location / serverAttempt changes
      {
        expect(registry.claimPortHandoff(noCapMount.mountID, noCapMount.epoch, noCapMount.entryUrl, "frame-a")).toBe(
          true,
        )
        const switched = registry.updateTarget(noCapMount.mountID, makeTarget({ sessionID: "sess-2" }))!
        expect(switched.nonce).not.toBe(noCapMount.nonce)
        expect(registry.serveAsset(new Request(noCapMount.entryUrl), new URL(noCapMount.entryUrl)).status).toBe(404)
        expect(registry.claimPortHandoff(switched.mountID, switched.epoch, noCapMount.entryUrl, "frame-a")).toBe(false)
        expect(registry.serveAsset(new Request(switched.entryUrl), new URL(switched.entryUrl)).status).toBe(200)
        expect(registry.claimPortHandoff(switched.mountID, switched.epoch, switched.entryUrl, "frame-b")).toBe(true)

        const reconnected = registry.updateTarget(
          noCapMount.mountID,
          makeTarget({ sessionID: "sess-2", serverAttempt: 2 }),
        )!
        expect(registry.serveAsset(new Request(switched.entryUrl), new URL(switched.entryUrl)).status).toBe(404)
        expect(registry.serveAsset(new Request(reconnected.entryUrl), new URL(reconnected.entryUrl)).status).toBe(200)
      }

      // B1 + B4 + B6: MessagePortMain { data, ports } unwrapping, outbound 256 KiB bound, and provider rejection settlement
      const capInstalled = await manager.install(
        await packZip(makePanelFiles({ id: "acme.cap", capabilities: ["session.context.read"] })),
        confirmTarget,
      )
      const capEnabled = await manager.authorizeAndEnable("acme.cap", capInstalled.contentDigest, confirmTarget, {
        mount: () => undefined,
      })
      if (capEnabled.status !== "ready") throw new Error("expected ready")
      const capMount = registry.createMount({
        extensionID: "acme.cap",
        contentDigest: capInstalled.contentDigest,
        revision: capEnabled.revision,
        windowID: 50,
        target: makeTarget({ sessionID: "sess-bound" }),
      })

      // B1: Electron MessagePortMain-style `.on("message", ({ data, ports }))` unwrapping
      {
        const listeners = new Set<(event: unknown) => void>()
        const sent: unknown[] = []
        const electronLikePort = {
          postMessage(message: unknown) {
            sent.push(message)
          },
          close() {},
          start() {},
          on(_event: "message", listener: (eventOrData: unknown) => void) {
            listeners.add(listener)
          },
          off(_event: "message", listener: (eventOrData: unknown) => void) {
            listeners.delete(listener)
          },
        }
        const bridge = attachWebPanelBridge(electronLikePort, capMount.mountID, capMount.epoch, {
          registry,
          manager,
          host: { getTheme: () => "dark", getLocale: () => "en" },
        })
        for (const listener of listeners) {
          listener({
            data: { mountID: capMount.mountID, epoch: capMount.epoch, id: "e-ready", method: "host.ready" },
            ports: [],
          })
        }
        await new Promise((r) => setTimeout(r, 10))
        expect(sent[0]).toMatchObject({ id: "e-ready", ok: true })
        bridge.dispose()
      }

      // B2 (authorized pushEvent filtering) + B4 (outbound 256 KiB cap) + B6 (provider rejection -> unavailable, zero unhandledRejection)
      {
        let shouldReject = false
        let unhandled = 0
        const onUnhandled = () => {
          unhandled += 1
        }
        process.on("unhandledRejection", onUnhandled)

        const ch = new MessageChannel()
        const bridge = attachWebPanelBridge(ch.port1, capMount.mountID, capMount.epoch, {
          registry,
          manager,
          host: {
            getTheme: () => "dark",
            getLocale: () => "en",
            readSessionContext(target) {
              if (shouldReject) return Promise.reject(new Error("synthetic server disconnect"))
              return {
                sessionID: target.sessionID!,
                title: "x".repeat(WEB_PANEL_BRIDGE_LIMITS.maxFrameBytes + 1),
                directory: target.locationDirectory,
                messages: [],
              }
            },
          },
        })
        const client = createRpcClient(ch.port2)

        try {
          // B2: wrong session rejected; matching session filtered to user/assistant
          expect(
            bridge.pushEvent("session.context", {
              sessionID: "other-session",
              title: "Other",
              directory: "/synthetic/workspace",
              messages: [],
            }),
          ).toBe(false)
          expect(
            bridge.pushEvent("session.context", {
              sessionID: "sess-bound",
              title: "Bound",
              directory: "/synthetic/workspace",
              messages: [
                { id: "m1", role: "tool", text: "SECRET" },
                { id: "m2", role: "user", text: "hello" },
              ],
            }),
          ).toBe(true)

          // B4: oversized unvalidated id is never reflected; outbound error frame stays <= 256 KiB
          const oversizeId = "i".repeat(WEB_PANEL_BRIDGE_LIMITS.maxFrameBytes + 1)
          const errFrame = await client.sendRaw(
            { mountID: capMount.mountID, epoch: capMount.epoch, id: oversizeId, method: "host.ready" },
            "",
          )
          expect(errFrame).toMatchObject({ id: "", ok: false, error: { code: "payload_too_large" } })
          expect(Buffer.byteLength(JSON.stringify(errFrame), "utf8")).toBeLessThanOrEqual(
            WEB_PANEL_BRIDGE_LIMITS.maxFrameBytes,
          )

          // B4: oversized context metadata is bounded <= 256 KiB
          const ctxFrame = await client.sendRaw({
            mountID: capMount.mountID,
            epoch: capMount.epoch,
            id: "ctx-big-title",
            method: "session.context.read",
          })
          expect(ctxFrame.ok).toBe(true)
          expect(Buffer.byteLength(JSON.stringify(ctxFrame), "utf8")).toBeLessThanOrEqual(
            WEB_PANEL_BRIDGE_LIMITS.maxFrameBytes,
          )

          // B6: rejected provider settles as bounded `unavailable` with zero unhandledRejection
          shouldReject = true
          const failedFrame = await client.sendRaw({
            mountID: capMount.mountID,
            epoch: capMount.epoch,
            id: "ctx-reject",
            method: "session.context.read",
          })
          expect(failedFrame).toMatchObject({ id: "ctx-reject", ok: false, error: { code: "unavailable" } })
          expect(unhandled).toBe(0)

          // Verify authorized pushEvent stripped tool role
          const pushedCtx = client.events.find((e) => e.event === "session.context")
          expect(pushedCtx).toBeDefined()
          if (!pushedCtx) throw new Error("Expected session.context event")
          expect(decodeContextPayload(pushedCtx.payload).messages).toEqual([{ id: "m2", role: "user", text: "hello" }])

          // G01-c: verify onProposalPending notifies host immediately on session.intent.propose
          const proposeInstalled = await manager.install(
            await packZip(makePanelFiles({ id: "acme.propose", capabilities: ["session.intent.propose"] })),
            confirmTarget,
          )
          const proposeEnabled = await manager.authorizeAndEnable(
            "acme.propose",
            proposeInstalled.contentDigest,
            confirmTarget,
            { mount: () => undefined },
          )
          if (proposeEnabled.status !== "ready") throw new Error("expected ready")
          const proposeMount = registry.createMount({
            extensionID: "acme.propose",
            contentDigest: proposeInstalled.contentDigest,
            revision: proposeEnabled.revision,
            windowID: 50,
            target: makeTarget({ sessionID: "sess-bound" }),
          })

          const pendingNotifications: PendingPanelProposal[] = []
          const notifyCh = new MessageChannel()
          const notifyBridge = attachWebPanelBridge(notifyCh.port1, proposeMount.mountID, proposeMount.epoch, {
            registry,
            manager,
            host: {
              getTheme: () => "dark",
              getLocale: () => "en",
              onProposalPending: (proposal) => pendingNotifications.push(proposal),
            },
          })
          try {
            const notifyClient = createRpcClient(notifyCh.port2)
            const propRes = await notifyClient.sendRaw({
              mountID: proposeMount.mountID,
              epoch: proposeMount.epoch,
              id: "prop-notify",
              method: "session.intent.propose",
              params: { kind: "prefill_prompt", text: "Suggested edit" },
            })
            expect(propRes).toMatchObject({ ok: true, result: { status: "pending_user_confirmation" } })
            expect(pendingNotifications.length).toBe(1)
            expect(pendingNotifications[0]).toMatchObject({
              mountID: proposeMount.mountID,
              epoch: proposeMount.epoch,
              extensionID: "acme.propose",
              text: "Suggested edit",
            })
          } finally {
            notifyBridge.dispose()
            notifyCh.port2.close()
          }
        } finally {
          process.off("unhandledRejection", onUnhandled)
          bridge.dispose()
          ch.port2.close()
        }
      }
    } finally {
      close()
    }
  })
})

describe("G01-e management.rpc.call bridge contract", () => {
  async function setupManagement(
    options: {
      readonly call?: WebPanelBridgeHost["callManagementRpc"]
      readonly skipReady?: boolean
    } = {},
  ) {
    const { db, close } = openDatabase(":memory:")
    const manager = createWebPanelManager(db, { confirm: () => true })
    const confirmTarget = { windowId: 10, directory: "/synthetic/workspace", isValid: () => true }
    const archive = await packZip({
      "manifest.json": JSON.stringify({
        schema: "omnixa.gui-extension/2",
        runtime: "web_panel",
        id: "acme.mgmt",
        name: "Acme Mgmt",
        version: "1.0.0",
        webPanel: { entry: "index.html", slot: "management_page", title: "Acme Mgmt" },
        management: {
          server: { id: "acme.backend.server", packageID: "acme.backend" },
          page: "acme.mgmt.page",
          rpc: { id: "acme.backend.rpc", methods: ["listAccounts", "addAccount"] },
        },
        capabilities: ["management.rpc"],
      }),
      "index.html": "<!doctype html><html><body>mgmt</body></html>",
    })
    const installed = await manager.install(archive, confirmTarget)
    const enabled = await manager.authorizeAndEnable("acme.mgmt", installed.contentDigest, confirmTarget, {
      mount: () => undefined,
    })
    if (enabled.status !== "ready") throw new Error("expected ready")
    const registry = createWebPanelRegistry(db)
    const management = {
      page: "acme.mgmt.page",
      packageID: "acme.backend",
      pluginID: "acme.backend.server",
      packageDigest: "b".repeat(64),
      activationGeneration: "gen-1",
      registrationID: "reg_1",
      rpcID: "acme.backend.rpc",
      methods: ["listAccounts", "addAccount"],
    }
    const mount = registry.createMount({
      extensionID: "acme.mgmt",
      contentDigest: installed.contentDigest,
      revision: enabled.revision,
      windowID: 10,
      target: { serverID: "srv-1", serverAttempt: 1, locationDirectory: "/synthetic/workspace" },
      management,
    })
    const calls: { readonly method: string; readonly input: unknown }[] = []
    const channel = new MessageChannel()
    const bridge = attachWebPanelBridge(channel.port1, mount.mountID, mount.epoch, {
      registry,
      manager,
      host: {
        getTheme: () => "dark",
        getLocale: () => "en",
        callManagementRpc: async (input) => {
          calls.push({ method: input.method, input: input.input })
          return options.call ? options.call(input) : { ok: true, output: { accounts: ["a"] } }
        },
      },
    })
    const client = createRpcClient(channel.port2)
    if (!options.skipReady) {
      expect(
        await client.sendRaw({ mountID: mount.mountID, epoch: mount.epoch, id: "ready", method: "host.ready" }),
      ).toMatchObject({ ok: true })
    }
    const cleanup = () => {
      bridge.dispose()
      channel.port2.close()
      close()
    }
    return { registry, mount, client, calls, port: channel.port2, bridge, cleanup }
  }

  test("management waits for host.ready and a rejected handshake revokes the mount", async () => {
    const { registry, mount, client, calls, cleanup } = await setupManagement({ skipReady: true })
    const identity = { mountID: mount.mountID, epoch: mount.epoch }
    try {
      const early = await client.sendRaw({
        ...identity,
        id: "early",
        method: "management.rpc.call",
        params: { method: "addAccount" },
      })
      expect(early).toMatchObject({ ok: false, error: { code: "unavailable" } })
      expect(calls).toHaveLength(0)
      const rejected = await client.sendRaw({
        ...identity,
        id: "bad",
        method: "host.ready",
        params: { unexpected: true },
      })
      expect(rejected).toMatchObject({ ok: false, error: { code: "invalid_input" } })
      expect(registry.isLive(mount.mountID)).toBe(false)
    } finally {
      cleanup()
    }
  })

  test("rejects side-panel mounts and undeclared methods with zero host dispatch", async () => {
    const { db, close } = openDatabase(":memory:")
    try {
      const manager = createWebPanelManager(db, { confirm: () => true })
      const confirmTarget = { windowId: 10, directory: "/synthetic/workspace", isValid: () => true }
      const installed = await manager.install(
        await packZip(makePanelFiles({ capabilities: ["panel.storage"] })),
        confirmTarget,
      )
      const enabled = await manager.authorizeAndEnable("acme.panel", installed.contentDigest, confirmTarget, {
        mount: () => undefined,
      })
      if (enabled.status !== "ready") throw new Error("expected ready")
      const registry = createWebPanelRegistry(db)
      const mount = registry.createMount({
        extensionID: "acme.panel",
        contentDigest: installed.contentDigest,
        revision: enabled.revision,
        windowID: 10,
        target: makeTarget(),
      })
      const channel = new MessageChannel()
      let hostCalls = 0
      const bridge = attachWebPanelBridge(channel.port1, mount.mountID, mount.epoch, {
        registry,
        manager,
        host: {
          getTheme: () => "dark",
          getLocale: () => "en",
          callManagementRpc: async () => {
            hostCalls += 1
            return { ok: true, output: {} }
          },
        },
      })
      try {
        const client = createRpcClient(channel.port2)
        const sidePanel = await client.sendRaw({
          mountID: mount.mountID,
          epoch: mount.epoch,
          id: "side-mgmt",
          method: "management.rpc.call",
          params: { method: "listAccounts" },
        })
        expect(sidePanel).toMatchObject({ ok: false, error: { code: "unauthorized" } })
        expect(hostCalls).toBe(0)
      } finally {
        bridge.dispose()
        channel.port2.close()
      }
    } finally {
      close()
    }

    const { mount, client, calls, cleanup } = await setupManagement()
    try {
      const undeclared = await client.sendRaw({
        mountID: mount.mountID,
        epoch: mount.epoch,
        id: "mgmt-undeclared",
        method: "management.rpc.call",
        params: { method: "deleteEverything" },
      })
      expect(undeclared).toMatchObject({ ok: false, error: { code: "unauthorized" } })
      expect(calls).toHaveLength(0)
    } finally {
      cleanup()
    }
  })

  test("forwards allowed methods, rejects oversized and non-JSON inputs, and enforces output limits and credential scan", async () => {
    let next: ManagementRpcCallResult = { ok: true, output: { accounts: ["a"] } }
    const { mount, client, calls, cleanup } = await setupManagement({ call: async () => next })
    try {
      const ok = await client.sendRaw({
        mountID: mount.mountID,
        epoch: mount.epoch,
        id: "mgmt-ok",
        method: "management.rpc.call",
        params: { method: "addAccount", input: { name: "x" } },
      })
      expect(ok).toMatchObject({ ok: true, result: { output: { accounts: ["a"] } } })
      expect(calls).toEqual([{ method: "addAccount", input: { name: "x" } }])

      const omitted = await client.sendRaw({
        mountID: mount.mountID,
        epoch: mount.epoch,
        id: "mgmt-omitted",
        method: "management.rpc.call",
        params: { method: "listAccounts" },
      })
      expect(omitted).toMatchObject({ ok: true, result: { output: { accounts: ["a"] } } })

      const extra = await client.sendRaw({
        mountID: mount.mountID,
        epoch: mount.epoch,
        id: "mgmt-extra",
        method: "management.rpc.call",
        params: { method: "listAccounts", extra: true },
      })
      expect(extra).toMatchObject({ ok: false, error: { code: "invalid_input" } })

      next = { ok: true, output: { nested: { Authorization: "Bearer secret" } } }
      const credential = await client.sendRaw({
        mountID: mount.mountID,
        epoch: mount.epoch,
        id: "mgmt-credential",
        method: "management.rpc.call",
        params: { method: "listAccounts" },
      })
      expect(credential).toMatchObject({ ok: false, error: { code: "invalid_output" } })
      expect(credential).not.toHaveProperty("result")

      next = { ok: true, output: { blob: "x".repeat(WEB_PANEL_BRIDGE_LIMITS.maxManagementOutputBytes + 1) } }
      const oversized = await client.sendRaw({
        mountID: mount.mountID,
        epoch: mount.epoch,
        id: "mgmt-oversized",
        method: "management.rpc.call",
        params: { method: "listAccounts" },
      })
      expect(oversized).toMatchObject({ ok: false, error: { code: "payload_too_large" } })
      expect(oversized).not.toHaveProperty("result")

      next = { ok: true, output: { when: new Date(0) } }
      const nonJson = await client.sendRaw({
        mountID: mount.mountID,
        epoch: mount.epoch,
        id: "mgmt-non-json",
        method: "management.rpc.call",
        params: { method: "listAccounts" },
      })
      expect(nonJson).toMatchObject({ ok: false, error: { code: "invalid_output" } })
      expect(nonJson).not.toHaveProperty("result")

      next = { ok: false, code: "invalid_input", message: "Invalid input" }
      const hostFailure = await client.sendRaw({
        mountID: mount.mountID,
        epoch: mount.epoch,
        id: "mgmt-host-fail",
        method: "management.rpc.call",
        params: { method: "listAccounts" },
      })
      expect(hostFailure).toMatchObject({ ok: false, error: { code: "invalid_input", message: "Invalid input" } })
    } finally {
      cleanup()
    }
  })

  test("discards late results and revokes the mount when the binding changes or the host rejects the epoch", async () => {
    const release = Promise.withResolvers<void>()
    const entered = Promise.withResolvers<void>()
    const revoked = Promise.withResolvers<void>()
    const { registry, mount, port, cleanup } = await setupManagement({
      call: async () => {
        entered.resolve()
        await release.promise
        return { ok: true, output: { accounts: ["late"] } }
      },
    })
    const received: unknown[] = []
    const onMessage = (event: MessageEvent) => {
      if (isBridgeEvent(event.data) && event.data.event === "revoked") revoked.resolve()
      received.push(event.data)
    }
    port.addEventListener("message", onMessage)
    port.start()
    try {
      port.postMessage({
        mountID: mount.mountID,
        epoch: mount.epoch,
        id: "mgmt-late",
        method: "management.rpc.call",
        params: { method: "listAccounts" },
      })
      await entered.promise
      registry.setHidden(mount.mountID, true)
      release.resolve()
      await revoked.promise
      const replies = received.filter(
        (frame) => typeof frame === "object" && frame !== null && "id" in frame && frame.id === "mgmt-late",
      )
      expect(replies).toHaveLength(0)
      expect(registry.isLive(mount.mountID, mount.epoch)).toBe(false)
    } finally {
      port.removeEventListener("message", onMessage)
      cleanup()
    }

    let invalidate = false
    const second = await setupManagement({
      call: async () =>
        invalidate
          ? { ok: false, code: "unavailable", message: "binding changed", invalidate: true }
          : { ok: true, output: {} },
    })
    try {
      invalidate = true
      const res = await second.client.sendRaw({
        mountID: second.mount.mountID,
        epoch: second.mount.epoch,
        id: "mgmt-invalidate",
        method: "management.rpc.call",
        params: { method: "listAccounts" },
      })
      expect(res).toMatchObject({ ok: false, error: { code: "unavailable" } })
      expect(second.registry.getMount(second.mount.mountID)).toBeUndefined()
    } finally {
      second.cleanup()
    }
  })

  test("passes the 30 second abort budget to the host and aborts it on bridge close without retrying", async () => {
    const entered = Promise.withResolvers<AbortSignal>()
    const { mount, port, bridge, calls, cleanup } = await setupManagement({
      call: async ({ signal }) => {
        entered.resolve(signal)
        await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }))
        return { ok: true, output: "late" }
      },
    })
    try {
      port.postMessage({
        mountID: mount.mountID,
        epoch: mount.epoch,
        id: "mgmt-timeout",
        method: "management.rpc.call",
        params: { method: "listAccounts" },
      })
      const signal = await entered.promise
      expect(signal.aborted).toBe(false)
      expect(WEB_PANEL_BRIDGE_LIMITS.managementTimeoutMs).toBe(30_000)
      bridge.dispose()
      expect(signal.aborted).toBe(true)
      expect(calls).toHaveLength(1)
    } finally {
      cleanup()
    }
  })
})
