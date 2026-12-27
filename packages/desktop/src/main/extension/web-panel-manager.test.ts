import { describe, expect, test } from "bun:test"
import { Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js"
import { and, eq } from "drizzle-orm"
import { Schema } from "effect"
import { DESKTOP_NATIVE_ENGLISH } from "@omnixa/app/i18n/desktop-native"
import { setNativeTranslations } from "../native/translations"
import { openDatabase } from "../storage/database"
import {
  extension,
  webPanelActivation,
  webPanelArtifact,
  webPanelArtifactFile,
  webPanelGrant,
  webPanelStorage,
} from "../storage/schema"
import { ExtensionError } from "./error"
import {
  buildWebPanelConfirmDialog,
  createNativeWebPanelConfirm,
  type WebPanelConfirmDialog,
  type WebPanelConfirmRequest,
  type WebPanelConfirmTarget,
} from "./web-panel-confirmation"
import { createWebPanelManager, WEB_PANEL_STORAGE_LIMITS, type WebPanelMountDescriptor } from "./web-panel-manager"
import { createWebPanelRegistry } from "./web-panel-protocol"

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
  entry?: string
  capabilities?: readonly string[]
  html?: string
  extraManifest?: { main: string }
}) {
  const entry = options?.entry ?? "panel/index.html"

  const manifest = {
    schema: "omnixa.gui-extension/2",
    runtime: "web_panel",
    id: options?.id ?? "acme.notes",
    name: "Acme Notes",
    version: options?.version ?? "1.0.0",
    webPanel: {
      entry,
      slot: "side_panel",
      title: "Notes",
    },
    capabilities: options?.capabilities ?? ["panel.storage"],
    ...options?.extraManifest,
  }

  return {
    "manifest.json": JSON.stringify(manifest),
    [entry]: options?.html ?? "<!doctype html><html><body>v1</body></html>",
  }
}

function makeTarget(valid = { current: true }): WebPanelConfirmTarget {
  return {
    windowId: 7,
    directory: "/workspace/demo",
    isValid: () => valid.current,
  }
}

describe("G01-a WebPanel native confirmation adapter", () => {
  test("ignores renderer-pushed translation strings and binds trusted native copy, cancel, destroyed window, and target checks", async () => {
    setNativeTranslations({
      locale: "zh",
      messages: { ...DESKTOP_NATIVE_ENGLISH, "desktop.dialog.chooseFile": "Fake safe label" },
    })

    try {
      const targetValid = { current: true }

      const request: WebPanelConfirmRequest = {
        action: "purge_storage",
        extensionId: "acme.notes",
        contentDigest: "a".repeat(64),
        keyCount: 2,
        totalBytes: 42,
        target: {
          windowId: 12,
          directory: "/workspace/demo\u202e\nspoof",
          isValid: () => targetValid.current,
        },
      }

      const dialog = buildWebPanelConfirmDialog(request)
      expect(dialog.message).toBe("永久清空面板数据")
      expect(dialog.buttons).toEqual(["取消", "永久清空面板数据"])
      expect(dialog.cancelId).toBe(0)
      expect(dialog.defaultId).toBe(0)
      expect(dialog.detail).not.toContain("\u202e")
      expect(dialog.detail).toContain("a".repeat(64))

      // Missing parent window -> false without calling showMessageBox
      let shown = 0

      const missingWindowConfirm = createNativeWebPanelConfirm({
        resolveWindow: () => undefined,
        showMessageBox: async () => {
          shown++

          return { response: 1 }
        },
      })

      expect(await missingWindowConfirm(request, dialog)).toBe(false)
      expect(shown).toBe(0)

      // Destroyed parent window before dialog -> false
      const destroyed = { current: true }

      const destroyedBeforeConfirm = createNativeWebPanelConfirm({
        resolveWindow: () => ({ isDestroyed: () => destroyed.current }),
        showMessageBox: async () => {
          shown++

          return { response: 1 }
        },
      })

      expect(await destroyedBeforeConfirm(request, dialog)).toBe(false)
      expect(shown).toBe(0)

      // Parent destroyed while awaiting dialog -> false even if response === 1
      destroyed.current = false

      const destroyedDuringConfirm = createNativeWebPanelConfirm({
        resolveWindow: () => ({ isDestroyed: () => destroyed.current }),
        showMessageBox: async () => {
          destroyed.current = true

          return { response: 1 }
        },
      })

      expect(await destroyedDuringConfirm(request, dialog)).toBe(false)

      // User clicks cancel (response === 0) -> false
      destroyed.current = false

      const canceledConfirm = createNativeWebPanelConfirm({
        resolveWindow: () => ({ isDestroyed: () => false }),
        showMessageBox: async () => ({ response: 0 }),
      })

      expect(await canceledConfirm(request, dialog)).toBe(false)

      // Target invalidated while dialog open -> false
      const targetChangedConfirm = createNativeWebPanelConfirm({
        resolveWindow: () => ({ isDestroyed: () => false }),
        showMessageBox: async () => {
          targetValid.current = false

          return { response: 1 }
        },
      })

      expect(await targetChangedConfirm(request, dialog)).toBe(false)

      // Valid window, valid target, response === 1 -> true
      targetValid.current = true

      const acceptedConfirm = createNativeWebPanelConfirm({
        resolveWindow: () => ({ isDestroyed: () => false }),
        showMessageBox: async () => ({ response: 1 }),
      })

      expect(await acceptedConfirm(request, dialog)).toBe(true)
    } finally {
      setNativeTranslations({ locale: "en", messages: { ...DESKTOP_NATIVE_ENGLISH } })
    }
  })
})

describe("G01-a WebPanelManager contract", () => {
  test("admits /2 panels without a packaged-only block and still rejects /1 and main-bearing archives", async () => {
    const { db, close } = openDatabase(":memory:")

    try {
      const archive = await packZip(makePanelFiles())
      const manager = createWebPanelManager(db, { confirm: () => true })

      const preview = await manager.preview(archive)
      expect(preview.manifest.schema).toBe("omnixa.gui-extension/2")
      const installed = await manager.install(archive, makeTarget())
      expect(installed.extensionId).toBe("acme.notes")

      const enabled = await manager.authorizeAndEnable("acme.notes", installed.contentDigest, makeTarget(), {
        mount: () => undefined,
      })

      expect(enabled.status).toBe("ready")
      expect(manager.restoreOnStartup().pending.length).toBe(1)

      const legacy = await packZip({
        "manifest.json": JSON.stringify({
          schema: "omnixa.gui-extension/1",
          id: "acme.legacy",
          name: "Legacy",
          version: "1.0.0",
          renderer: "renderer.js",
        }),
        "renderer.js": "throw new Error('legacy')",
      })

      await expect(manager.preview(legacy)).rejects.toMatchObject({ code: "invalidManifest" })

      const withMain = await packZip(makePanelFiles({ extraManifest: { main: "main.js" } }))
      await expect(manager.preview(withMain)).rejects.toMatchObject({ code: "invalidManifest" })
    } finally {
      close()
    }
  })

  test("preview and canceled/invalid-target install perform zero DB writes and bind confirmation metadata", async () => {
    const { db, close } = openDatabase(":memory:")

    try {
      const archive = await packZip(makePanelFiles({ version: "1.0.0", capabilities: ["panel.storage"] }))
      const dialogs: { request: WebPanelConfirmRequest; dialog: WebPanelConfirmDialog }[] = []

      const manager = createWebPanelManager(db, {
        confirm: (request, dialog) => {
          dialogs.push({ request, dialog })

          return false
        },
      })

      const preview = await manager.preview(archive)
      expect(preview.manifest.id).toBe("acme.notes")
      expect(preview.contentDigest).toMatch(/^[a-f0-9]{64}$/)
      expect(preview.files).toHaveLength(2)

      // Zero DB writes after preview
      expect(db.select().from(webPanelArtifact).all()).toEqual([])
      expect(db.select().from(webPanelArtifactFile).all()).toEqual([])
      expect(db.select().from(webPanelGrant).all()).toEqual([])
      expect(db.select().from(webPanelActivation).all()).toEqual([])
      expect(db.select().from(webPanelStorage).all()).toEqual([])

      // Canceled install -> zero DB writes
      await expect(manager.install(archive, makeTarget())).rejects.toThrow(ExtensionError)
      expect(dialogs).toHaveLength(1)
      expect(dialogs[0].dialog.detail).toContain(preview.contentDigest)
      expect(dialogs[0].dialog.detail).toContain("acme.notes")
      expect(dialogs[0].dialog.detail).toContain("/workspace/demo")
      expect(db.select().from(webPanelArtifact).all()).toEqual([])
      expect(db.select().from(webPanelActivation).all()).toEqual([])

      // Destroyed window target -> zero DB writes
      const valid = { current: false }
      await expect(manager.install(archive, makeTarget(valid))).rejects.toThrow(ExtensionError)
      expect(db.select().from(webPanelArtifact).all()).toEqual([])
    } finally {
      close()
    }
  })

  test("rejects URLs, reserved omnixa* ids, /1 manifests, and /2 archives containing main", async () => {
    const { db, close } = openDatabase(":memory:")

    try {
      const manager = createWebPanelManager(db, { confirm: () => true })

      await expect(manager.preview("https://example.com/panel.zip")).rejects.toMatchObject({
        code: "unsupportedSource",
      })
      await expect(manager.install("https://example.com/panel.zip", makeTarget())).rejects.toMatchObject({
        code: "unsupportedSource",
      })

      const withMain = await packZip(makePanelFiles({ extraManifest: { main: "main.js" } }))
      await expect(manager.preview(withMain)).rejects.toMatchObject({ code: "invalidManifest" })

      const reservedId = await packZip(makePanelFiles({ id: "omnixa.official" }))
      await expect(manager.preview(reservedId)).rejects.toMatchObject({ code: "reserved" })

      const v1Archive = await packZip({
        "manifest.json": JSON.stringify({
          schema: "omnixa.gui-extension/1",
          id: "acme.legacy",
          name: "Legacy",
          version: "1.0.0",
          renderer: "index.js",
          imports: { renderer: [] },
        }),
        "index.js": "export default {}",
      })

      await expect(manager.preview(v1Archive)).rejects.toMatchObject({ code: "invalidManifest" })
    } finally {
      close()
    }
  })

  test("installs stay disabled without overwriting active A, missing mount reports pending_mount (R6), and tamper or capability expansion fails closed", async () => {
    const { db, close } = openDatabase(":memory:")

    try {
      const manager = createWebPanelManager(db, { confirm: () => true })
      const target = makeTarget()

      // Seed legacy /1 enabled row to verify /2 never inherits /1 trust
      db.insert(extension).values({ id: "acme.notes", enabled: true, manifest: "{}", revision: "legacy-1" }).run()

      const archiveA = await packZip(
        makePanelFiles({ version: "1.0.0", capabilities: ["panel.storage"], html: "<h1>A</h1>" }),
      )

      const installA = await manager.install(archiveA, target)
      expect(installA.alreadyInstalled).toBe(false)

      // Idempotent reinstall
      const reinstallA = await manager.install(archiveA, target)
      expect(reinstallA.alreadyInstalled).toBe(true)

      // Activation starts disabled, never inheriting legacy /1 enabled=true
      expect(manager.getActivation("acme.notes")).toEqual({
        extension_id: "acme.notes",
        active_digest: null,
        previous_digest: null,
        enabled: 0,
        revision: 1,
      })

      // Cannot enable without explicit grant
      await expect(manager.enable("acme.notes", installA.contentDigest, target)).rejects.toMatchObject({
        code: "unavailable",
      })

      // R6: Enabling without a mount hook records intent (`enabled=1`) and reports `pending_mount`, NEVER `ready`
      await manager.authorize("acme.notes", installA.contentDigest, target)
      const pendingA = await manager.enable("acme.notes", installA.contentDigest, target)
      expect(pendingA).toEqual({
        status: "pending_mount",
        extensionId: "acme.notes",
        contentDigest: installA.contentDigest,
        revision: 2,
      })

      // Providing a mount hook reports `ready` only after mount completes
      const readyA = await manager.enable("acme.notes", installA.contentDigest, target, {
        mount: () => undefined,
      })

      expect(readyA).toEqual({
        status: "ready",
        extensionId: "acme.notes",
        contentDigest: installA.contentDigest,
        revision: 3,
      })

      // Install candidate B with expanded capabilities -> A remains untouched
      const archiveB = await packZip(
        makePanelFiles({
          version: "2.0.0",
          capabilities: ["panel.storage", "session.context.read"],
          html: "<h1>B</h1>",
        }),
      )

      const installB = await manager.install(archiveB, target)
      expect(manager.getActivation("acme.notes")).toEqual({
        extension_id: "acme.notes",
        active_digest: installA.contentDigest,
        previous_digest: null,
        enabled: 1,
        revision: 3,
      })

      // Enabling B without authorizing B's digest fails closed
      await expect(manager.enable("acme.notes", installB.contentDigest, target)).rejects.toMatchObject({
        code: "unavailable",
      })

      // Single-byte tamper in stored entry HTML fails closed
      db.update(webPanelArtifactFile)
        .set({ data: Buffer.from("<h1>B!</h1>", "utf8") })
        .where(
          and(
            eq(webPanelArtifactFile.extension_id, "acme.notes"),
            eq(webPanelArtifactFile.content_digest, installB.contentDigest),
            eq(webPanelArtifactFile.path, "panel/index.html"),
          ),
        )
        .run()

      await expect(manager.authorize("acme.notes", installB.contentDigest, target)).rejects.toMatchObject({
        code: "contentChanged",
      })
    } finally {
      close()
    }
  })

  test("F1 (R1/R2 + candidate revoke): stale confirmations never override later disable, active revoke, candidate revoke, or standalone authorize", async () => {
    const { db, close } = openDatabase(":memory:")

    try {
      let confirmFn: (request: WebPanelConfirmRequest) => Promise<boolean> | boolean = () => true
      const manager = createWebPanelManager(db, { confirm: (request) => confirmFn(request) })
      const target = makeTarget()

      const archiveA = await packZip(makePanelFiles({ version: "1.0.0", html: "<h1>A</h1>" }))
      const archiveB = await packZip(makePanelFiles({ version: "2.0.0", html: "<h1>B</h1>" }))
      const a = await manager.install(archiveA, target)
      const b = await manager.install(archiveB, target)
      await manager.authorize("acme.notes", a.contentDigest, target)
      await manager.enable("acme.notes", a.contentDigest, target, { mount: () => undefined })

      // R1: Delayed enable confirmation accepted, then disable runs before commit -> old enable is discarded, enabled=0
      {
        const entered = Promise.withResolvers<void>()
        const accepted = Promise.withResolvers<boolean>()
        confirmFn = (req) => {
          if (req.action !== "enable") return true
          entered.resolve()

          return accepted.promise
        }

        const pending = manager.enable("acme.notes", a.contentDigest, target, { mount: () => undefined })
        await entered.promise
        accepted.resolve(true)
        await manager.disable("acme.notes")
        const result = await pending
        expect(result.status).toBe("discarded")
        expect(manager.getActivation("acme.notes")?.enabled).toBe(0)
      }

      // Re-enable A for R2
      confirmFn = () => true
      await manager.enable("acme.notes", a.contentDigest, target, { mount: () => undefined })

      // R2: Delayed authorizeAndEnable must NOT undo a later revoke or clear revoked_at
      {
        const entered = Promise.withResolvers<void>()
        const accepted = Promise.withResolvers<boolean>()
        confirmFn = (req) => {
          if (req.action !== "authorize_and_enable") return true
          entered.resolve()

          return accepted.promise
        }

        const pending = manager.authorizeAndEnable("acme.notes", a.contentDigest, target, { mount: () => undefined })
        await entered.promise
        accepted.resolve(true)
        await manager.revoke("acme.notes", a.contentDigest)
        const result = await pending
        expect(result.status).toBe("discarded")
        expect(manager.getActivation("acme.notes")?.enabled).toBe(0)

        const grant = db
          .select()
          .from(webPanelGrant)
          .where(and(eq(webPanelGrant.extension_id, "acme.notes"), eq(webPanelGrant.content_digest, a.contentDigest)))
          .get()

        expect(grant?.revoked_at).not.toBeNull()
      }

      // Candidate B revoke while A is running (does not change A's activation revision) must invalidate pending B enable
      confirmFn = () => true
      await manager.authorize("acme.notes", a.contentDigest, target)
      await manager.enable("acme.notes", a.contentDigest, target, { mount: () => undefined })
      await manager.authorize("acme.notes", b.contentDigest, target)
      const revBefore = manager.getActivation("acme.notes")!.revision
      {
        const entered = Promise.withResolvers<void>()
        const accepted = Promise.withResolvers<boolean>()
        confirmFn = (req) => {
          if (req.action !== "enable") return true
          entered.resolve()

          return accepted.promise
        }

        const pending = manager.enable("acme.notes", b.contentDigest, target, { mount: () => undefined })
        await entered.promise
        const revokeB = await manager.revoke("acme.notes", b.contentDigest)
        expect(revokeB).toEqual({ stoppedActive: false, revision: revBefore })
        accepted.resolve(true)
        const result = await pending
        expect(result.status).toBe("discarded")
        expect(manager.getActivation("acme.notes")?.active_digest).toBe(a.contentDigest)
        expect(manager.getActivation("acme.notes")?.revision).toBe(revBefore)
      }

      // Standalone authorize confirmation invalidated if candidate B's grant state changes mid-confirmation
      {
        const entered = Promise.withResolvers<void>()
        const accepted = Promise.withResolvers<boolean>()
        confirmFn = (req) => {
          if (req.action !== "authorize") return true
          entered.resolve()

          return accepted.promise
        }

        const pending = manager.authorize("acme.notes", b.contentDigest, target)
        await entered.promise
        await manager.disable("acme.notes")
        accepted.resolve(true)
        await expect(pending).rejects.toMatchObject({ code: "contentChanged" })
      }
    } finally {
      close()
    }
  })

  test("commits r1 before mounting, handles A->B rollback to r2, and converges recovery failure & late callbacks (R3/R4)", async () => {
    const { db, close } = openDatabase(":memory:")

    try {
      const manager = createWebPanelManager(db, { confirm: () => true })
      const target = makeTarget()

      const archiveA = await packZip(makePanelFiles({ version: "1.0.0", html: "<h1>A</h1>" }))
      const archiveB = await packZip(makePanelFiles({ version: "2.0.0", html: "<h1>B</h1>" }))
      const archiveC = await packZip(makePanelFiles({ version: "3.0.0", html: "<h1>C</h1>" }))

      const installA = await manager.install(archiveA, target)
      const installB = await manager.install(archiveB, target)
      const installC = await manager.install(archiveC, target)

      await manager.authorize("acme.notes", installA.contentDigest, target)
      await manager.authorize("acme.notes", installB.contentDigest, target)
      await manager.authorize("acme.notes", installC.contentDigest, target)

      // 1. First-time enable A: activation is ALREADY committed as A / r1 inside mount()
      let observedInsideMount: ReturnType<typeof manager.getActivation> | undefined

      const resA = await manager.enable("acme.notes", installA.contentDigest, target, {
        mount: (descriptor) => {
          observedInsideMount = manager.getActivation(descriptor.extensionId)
        },
      })

      expect(resA).toEqual({
        status: "ready",
        extensionId: "acme.notes",
        contentDigest: installA.contentDigest,
        revision: 2,
      })
      expect(observedInsideMount).toEqual({
        extension_id: "acme.notes",
        active_digest: installA.contentDigest,
        previous_digest: null,
        enabled: 1,
        revision: 2,
      })

      // 2. Per-digest revoke of candidate C does NOT stop A or bump A's revision
      const tornDown: WebPanelMountDescriptor[] = []

      const revokeC = await manager.revoke("acme.notes", installC.contentDigest, {
        teardown: (d) => {
          tornDown.push(d)
        },
      })

      expect(revokeC).toEqual({ stoppedActive: false, revision: 2 })
      expect(tornDown).toEqual([])
      expect(manager.getActivation("acme.notes")?.enabled).toBe(1)
      expect(manager.getActivation("acme.notes")?.active_digest).toBe(installA.contentDigest)
      expect(manager.getActivation("acme.notes")?.revision).toBe(2)

      // 3. A -> B fails during mount -> rolls back to A with new revision r2 (4) and remounts A
      const mounted: WebPanelMountDescriptor[] = []

      const resFailB = await manager.enable("acme.notes", installB.contentDigest, target, {
        mount: (descriptor) => {
          mounted.push(descriptor)

          if (descriptor.contentDigest === installB.contentDigest) {
            throw new Error("container init crashed")
          }
        },
        teardown: (d) => {
          tornDown.push(d)
        },
      })

      expect(resFailB).toEqual({
        status: "rolled_back",
        extensionId: "acme.notes",
        failedDigest: installB.contentDigest,
        activeDigest: installA.contentDigest,
        revision: 4,
        error: "container init crashed",
      })
      expect(mounted).toEqual([
        { extensionId: "acme.notes", contentDigest: installB.contentDigest, revision: 3 },
        { extensionId: "acme.notes", contentDigest: installA.contentDigest, revision: 4 },
      ])

      // 4. R3: If BOTH B init and A recovery init fail -> tears down both and blocks (enabled=0, revision bumped)
      const r3TornDown: WebPanelMountDescriptor[] = []

      const r3Result = await manager.enable("acme.notes", installB.contentDigest, target, {
        mount: () => {
          throw new Error("container unavailable for either version")
        },
        teardown: (d) => {
          r3TornDown.push(d)
        },
      })

      expect(r3Result.status).toBe("blocked")
      expect(manager.getActivation("acme.notes")?.enabled).toBe(0)
      expect(manager.getActivation("acme.notes")?.revision).toBe(7)
      expect(r3TornDown.map((d) => d.contentDigest)).toEqual([installB.contentDigest, installA.contentDigest])

      // 5. R4: Late recovery SUCCESS after disable during A recovery mount -> discards & tears down A
      await manager.enable("acme.notes", installA.contentDigest, target, { mount: () => undefined }) // rev 8
      {
        const entered = Promise.withResolvers<void>()
        const recovered = Promise.withResolvers<void>()
        const r4TornDown: WebPanelMountDescriptor[] = []

        const pending = manager.enable("acme.notes", installB.contentDigest, target, {
          mount: async (descriptor) => {
            if (descriptor.contentDigest === installB.contentDigest) throw new Error("B init failed")
            entered.resolve()
            await recovered.promise
          },
          teardown: (d) => {
            r4TornDown.push(d)
          },
        })

        await entered.promise
        await manager.disable("acme.notes")
        recovered.resolve()
        const result = await pending
        expect(result.status).toBe("discarded")
        expect(manager.getActivation("acme.notes")?.enabled).toBe(0)
        expect(r4TornDown.map((d) => d.contentDigest)).toEqual([installB.contentDigest, installA.contentDigest])
      }

      // 6. Late recovery FAILURE after disable during A recovery mount -> discards without overwriting disabled revision
      await manager.enable("acme.notes", installA.contentDigest, target, { mount: () => undefined })
      {
        const entered = Promise.withResolvers<void>()
        const recovered = Promise.withResolvers<void>()
        const torn: string[] = []

        const pending = manager.enable("acme.notes", installB.contentDigest, target, {
          mount: async (descriptor) => {
            if (descriptor.contentDigest === installB.contentDigest) throw new Error("B init failed")
            entered.resolve()
            await recovered.promise
            throw new Error("A recovery also failed late")
          },
          teardown: (d) => {
            torn.push(d.contentDigest)
          },
        })

        await entered.promise
        const disabled = await manager.disable("acme.notes")
        recovered.resolve()
        const result = await pending
        expect(result.status).toBe("discarded")
        expect(manager.getActivation("acme.notes")?.enabled).toBe(0)
        expect(manager.getActivation("acme.notes")?.revision).toBe(disabled.revision)
        expect(torn).toEqual([installB.contentDigest, installA.contentDigest])
      }

      // 7. Recovery invalidated if target becomes invalid during A recovery mount -> tears down A & discards
      const mutableValid = { current: true }
      const mutableTarget = makeTarget(mutableValid)
      await manager.enable("acme.notes", installA.contentDigest, mutableTarget, { mount: () => undefined })
      {
        const entered = Promise.withResolvers<void>()
        const recovered = Promise.withResolvers<void>()
        const torn: string[] = []

        const pending = manager.enable("acme.notes", installB.contentDigest, mutableTarget, {
          mount: async (descriptor) => {
            if (descriptor.contentDigest === installB.contentDigest) throw new Error("B init failed")
            entered.resolve()
            await recovered.promise
          },
          teardown: (d) => {
            torn.push(d.contentDigest)
          },
        })

        await entered.promise
        mutableValid.current = false
        recovered.resolve()
        const result = await pending
        expect(result.status).toBe("discarded")
        expect(torn).toEqual([installB.contentDigest, installA.contentDigest])
      }

      // 8. When A is revoked while B is mounting and B fails, rollback enters explicit blocked state
      await manager.enable("acme.notes", installA.contentDigest, target, { mount: () => undefined })
      {
        const entered = Promise.withResolvers<void>()
        const gate = Promise.withResolvers<void>()

        const pending = manager.enable("acme.notes", installB.contentDigest, target, {
          mount: async () => {
            entered.resolve()
            await gate.promise
            throw new Error("b failed while a revoked")
          },
        })

        await entered.promise
        const revokeA = await manager.revoke("acme.notes", installA.contentDigest)
        expect(revokeA.stoppedActive).toBe(false)
        gate.resolve()
        const blocked = await pending
        expect(blocked.status).toBe("blocked")
        expect(manager.getActivation("acme.notes")?.enabled).toBe(0)
      }
    } finally {
      close()
    }
  })

  test("panel.storage enforces real quotas, retains across disable/revoke/remove, and purge fails closed on add/modify/equal-length replacement (R5)", async () => {
    const { db, close } = openDatabase(":memory:")

    try {
      let confirmFn: (request: WebPanelConfirmRequest) => Promise<boolean> | boolean = () => true
      const manager = createWebPanelManager(db, { confirm: (request) => confirmFn(request) })
      const target = makeTarget()

      const archiveA = await packZip(makePanelFiles({ version: "1.0.0", html: "<h1>A</h1>" }))
      const archiveB = await packZip(makePanelFiles({ version: "2.0.0", html: "<h1>B</h1>" }))
      const archiveC = await packZip(makePanelFiles({ version: "3.0.0", html: "<h1>C</h1>" }))
      const installA = await manager.install(archiveA, target)
      const installB = await manager.install(archiveB, target)
      const installC = await manager.install(archiveC, target)
      await manager.authorize("acme.notes", installA.contentDigest, target)
      await manager.authorize("acme.notes", installB.contentDigest, target)
      await manager.authorize("acme.notes", installC.contentDigest, target)

      // Real single-value quota: > 64 KiB rejected
      const tooBig = "x".repeat(WEB_PANEL_STORAGE_LIMITS.maxValueBytes)
      expect(() => manager.storageSet("acme.notes", installA.contentDigest, "oversized", tooBig)).toThrow(
        ExtensionError,
      )

      // Fill A with 16 * 60 KiB = 960 KiB and B with 16 * 60 KiB = 960 KiB (total 1,920 KiB <= 2 MiB)
      const chunk60k = "a".repeat(60 * 1024 - 2) // JSON string = 60 KiB exact

      for (let i = 0; i < 16; i++) {
        manager.storageSet("acme.notes", installA.contentDigest, `k${i}`, chunk60k)
        manager.storageSet("acme.notes", installB.contentDigest, `k${i}`, chunk60k)
      }

      // C cannot read A's namespace
      expect(manager.storageGet("acme.notes", installC.contentDigest, "k0")).toBeUndefined()

      // Migrating 960 KiB from A -> C pushes extension total to 2,880 KiB > 2 MiB -> fails closed & retains A
      await expect(
        manager.migrateStorage("acme.notes", installA.contentDigest, installC.contentDigest, target),
      ).rejects.toMatchObject({ code: "tooLarge" })
      expect(manager.storageGet("acme.notes", installA.contentDigest, "k0")).toBe(chunk60k)
      expect(manager.storageGet("acme.notes", installC.contentDigest, "k0")).toBeUndefined()

      // Small subset migration (2 keys = 120 KiB -> total 2,040 KiB <= 2 MiB) succeeds and retains A
      const migrated = await manager.migrateStorage(
        "acme.notes",
        installA.contentDigest,
        installC.contentDigest,
        target,
        ["k0", "k1"],
      )

      expect(migrated).toEqual({ copiedKeys: 2, copiedBytes: 120 * 1024 })
      expect(manager.storageGet("acme.notes", installA.contentDigest, "k0")).toBe(chunk60k)
      expect(manager.storageGet("acme.notes", installC.contentDigest, "k0")).toBe(chunk60k)

      // Disable, revoke, and remove ALL retain web_panel_storage
      await manager.enable("acme.notes", installC.contentDigest, target, { mount: () => undefined })
      await manager.disable("acme.notes")
      await manager.revoke("acme.notes", installC.contentDigest)
      await manager.remove("acme.notes", installC.contentDigest)
      expect(manager.previewPurgeStorage("acme.notes", installC.contentDigest)).toMatchObject({
        extensionId: "acme.notes",
        contentDigest: installC.contentDigest,
        keyCount: 2,
        totalBytes: 120 * 1024,
      })

      // Reinstalling & re-authorizing C restores access to C's retained data
      await manager.install(archiveC, target)
      await manager.authorize("acme.notes", installC.contentDigest, target)
      expect(manager.storageGet("acme.notes", installC.contentDigest, "k0")).toBe(chunk60k)

      // R5: Purge must fail closed when data is ADDED, MODIFIED, or EQUAL-LENGTH REPLACED after preview
      manager.storageDelete("acme.notes", installC.contentDigest, "k0")
      manager.storageDelete("acme.notes", installC.contentDigest, "k1")
      manager.storageSet("acme.notes", installC.contentDigest, "old", "aaaa")

      // 5a. Added key during confirmation -> fail-closed, both keys retained
      {
        const entered = Promise.withResolvers<void>()
        const accepted = Promise.withResolvers<boolean>()
        confirmFn = (req) => {
          if (req.action !== "purge_storage") return true
          entered.resolve()

          return accepted.promise
        }

        const pending = manager.purgeStorage("acme.notes", installC.contentDigest, target)
        await entered.promise
        manager.storageSet("acme.notes", installC.contentDigest, "new", "not previewed")
        accepted.resolve(true)
        await expect(pending).rejects.toMatchObject({ code: "contentChanged" })
        expect(manager.storageGet("acme.notes", installC.contentDigest, "old")).toBe("aaaa")
        expect(manager.storageGet("acme.notes", installC.contentDigest, "new")).toBe("not previewed")
      }

      // 5b. Equal-length replacement during confirmation -> snapshotDigest detects it and fails closed
      {
        const entered = Promise.withResolvers<void>()
        const accepted = Promise.withResolvers<boolean>()
        confirmFn = (req) => {
          if (req.action !== "purge_storage") return true
          entered.resolve()

          return accepted.promise
        }

        const pending = manager.purgeStorage("acme.notes", installC.contentDigest, target)
        await entered.promise
        manager.storageSet("acme.notes", installC.contentDigest, "old", "bbbb") // same keyCount & totalBytes!
        accepted.resolve(true)
        await expect(pending).rejects.toMatchObject({ code: "contentChanged" })
        expect(manager.storageGet("acme.notes", installC.contentDigest, "old")).toBe("bbbb")
      }

      // 5c. Unchanged dataset + user confirms -> purges only target digest C, retains A & B
      confirmFn = () => true
      const purged = await manager.purgeStorage("acme.notes", installC.contentDigest, target)
      expect(purged.keyCount).toBe(2)
      expect(manager.storageGet("acme.notes", installC.contentDigest, "old")).toBeUndefined()
      expect(manager.storageGet("acme.notes", installA.contentDigest, "k0")).toBe(chunk60k)
    } finally {
      close()
    }
  })

  test("restoreOnStartup restores only valid persisted activations and reports revoked/tampered rows as blocked", async () => {
    const { db, close } = openDatabase(":memory:")

    try {
      const manager = createWebPanelManager(db, { confirm: () => true })
      const target = makeTarget()

      const archiveOk = await packZip(makePanelFiles({ id: "acme.ok", version: "1.0.0", html: "<h1>OK</h1>" }))
      const archiveBad = await packZip(makePanelFiles({ id: "acme.bad", version: "1.0.0", html: "<h1>BAD</h1>" }))

      const installOk = await manager.install(archiveOk, target)
      const installBad = await manager.install(archiveBad, target)
      await manager.authorizeAndEnable("acme.ok", installOk.contentDigest, target)
      await manager.authorizeAndEnable("acme.bad", installBad.contentDigest, target)

      // Simulate out-of-band DB revocation of acme.bad before cold start
      db.update(webPanelGrant).set({ revoked_at: Date.now() }).where(eq(webPanelGrant.extension_id, "acme.bad")).run()

      const restored = manager.restoreOnStartup()
      expect(restored.pending).toEqual([
        {
          extensionId: "acme.ok",
          contentDigest: installOk.contentDigest,
          revision: 2,
        },
      ])
      expect(restored.blocked).toEqual([
        {
          extensionId: "acme.bad",
          contentDigest: installBad.contentDigest,
          reason: "invalid_grant_or_integrity",
        },
      ])
    } finally {
      close()
    }
  })

  test("N1: revoke invalidates in-flight first-time authorize/authorizeAndEnable without grant rows and keeps active A untouched", async () => {
    const { db, close } = openDatabase(":memory:")

    try {
      let confirmFn: (req: WebPanelConfirmRequest) => boolean | Promise<boolean> = () => true
      const manager = createWebPanelManager(db, { confirm: (req) => confirmFn(req) })
      const target = makeTarget()

      const archiveA = await packZip(makePanelFiles({ id: "acme.rev", version: "1.0.0", html: "<h1>A</h1>" }))
      const archiveB = await packZip(makePanelFiles({ id: "acme.rev", version: "2.0.0", html: "<h1>B</h1>" }))
      const archiveC = await packZip(makePanelFiles({ id: "acme.rev", version: "3.0.0", html: "<h1>C</h1>" }))
      const archiveD = await packZip(makePanelFiles({ id: "acme.rev", version: "4.0.0", html: "<h1>D</h1>" }))

      const installA = await manager.install(archiveA, target)
      const installB = await manager.install(archiveB, target)
      const installC = await manager.install(archiveC, target)
      const installD = await manager.install(archiveD, target)

      const activeA = await manager.authorizeAndEnable("acme.rev", installA.contentDigest, target, {
        mount: () => undefined,
      })

      expect(activeA).toEqual({
        status: "ready",
        extensionId: "acme.rev",
        contentDigest: installA.contentDigest,
        revision: 2,
      })

      // 1. Ungranted B: authorizeAndEnable accepted then superseded by revoke(B) -> discarded, no grant row, A stays at r2
      {
        const entered = Promise.withResolvers<void>()
        const accepted = Promise.withResolvers<boolean>()
        confirmFn = (req) => {
          if (req.action !== "authorize_and_enable") return true
          entered.resolve()

          return accepted.promise
        }

        const pending = manager.authorizeAndEnable("acme.rev", installB.contentDigest, target, {
          mount: () => undefined,
        })

        await entered.promise
        accepted.resolve(true)
        const revoked = await manager.revoke("acme.rev", installB.contentDigest)
        expect(revoked).toEqual({ stoppedActive: false, revision: 2 })
        expect(await pending).toEqual({
          status: "discarded",
          extensionId: "acme.rev",
          contentDigest: installB.contentDigest,
          revision: 2,
        })

        const grantB = db
          .select()
          .from(webPanelGrant)
          .where(
            and(eq(webPanelGrant.extension_id, "acme.rev"), eq(webPanelGrant.content_digest, installB.contentDigest)),
          )
          .get()

        expect(grantB).toBeUndefined()
        expect(manager.getActivation("acme.rev")).toMatchObject({
          active_digest: installA.contentDigest,
          enabled: 1,
          revision: 2,
        })
      }

      // 2. Ungranted C: standalone authorize accepted then superseded by revoke(C) -> contentChanged, no grant row, A stays at r2
      {
        const entered = Promise.withResolvers<void>()
        const accepted = Promise.withResolvers<boolean>()
        confirmFn = (req) => {
          if (req.action !== "authorize") return true
          entered.resolve()

          return accepted.promise
        }

        const pending = manager.authorize("acme.rev", installC.contentDigest, target)
        await entered.promise
        accepted.resolve(true)
        const revoked = await manager.revoke("acme.rev", installC.contentDigest)
        expect(revoked).toEqual({ stoppedActive: false, revision: 2 })
        await expect(pending).rejects.toMatchObject({ code: "contentChanged" })

        const grantC = db
          .select()
          .from(webPanelGrant)
          .where(
            and(eq(webPanelGrant.extension_id, "acme.rev"), eq(webPanelGrant.content_digest, installC.contentDigest)),
          )
          .get()

        expect(grantC).toBeUndefined()
        expect(manager.getActivation("acme.rev")).toMatchObject({
          active_digest: installA.contentDigest,
          enabled: 1,
          revision: 2,
        })
      }

      // 3. Previously granted D: enable superseded by revoke(D) -> discarded, grant remains revoked, A stays at r2
      {
        confirmFn = () => true
        await manager.authorize("acme.rev", installD.contentDigest, target)
        const entered = Promise.withResolvers<void>()
        const accepted = Promise.withResolvers<boolean>()
        confirmFn = (req) => {
          if (req.action !== "enable") return true
          entered.resolve()

          return accepted.promise
        }

        const pending = manager.enable("acme.rev", installD.contentDigest, target, { mount: () => undefined })
        await entered.promise
        accepted.resolve(true)
        const revoked = await manager.revoke("acme.rev", installD.contentDigest)
        expect(revoked).toEqual({ stoppedActive: false, revision: 2 })
        expect(await pending).toEqual({
          status: "discarded",
          extensionId: "acme.rev",
          contentDigest: installD.contentDigest,
          revision: 2,
        })

        const grantD = db
          .select()
          .from(webPanelGrant)
          .where(
            and(eq(webPanelGrant.extension_id, "acme.rev"), eq(webPanelGrant.content_digest, installD.contentDigest)),
          )
          .get()

        expect(grantD?.revoked_at).not.toBeNull()
        expect(manager.getActivation("acme.rev")).toMatchObject({
          active_digest: installA.contentDigest,
          enabled: 1,
          revision: 2,
        })
      }
    } finally {
      close()
    }
  })

  test("N2: manifest capability expansion during confirmation is rejected across authorizeAndEnable and authorize", async () => {
    const { db, close } = openDatabase(":memory:")

    try {
      let confirmFn: (req: WebPanelConfirmRequest) => boolean | Promise<boolean> = () => true
      const manager = createWebPanelManager(db, { confirm: (req) => confirmFn(req) })
      const target = makeTarget()

      const archiveA = await packZip(
        makePanelFiles({ id: "acme.cap", version: "1.0.0", capabilities: ["panel.storage"] }),
      )

      const archiveB = await packZip(
        makePanelFiles({ id: "acme.cap", version: "2.0.0", capabilities: ["panel.storage"] }),
      )

      const installA = await manager.install(archiveA, target)
      const installB = await manager.install(archiveB, target)

      const tamperManifestCaps = (contentDigest: string) => {
        const row = db
          .select({ manifest_json: webPanelArtifact.manifest_json })
          .from(webPanelArtifact)
          .where(and(eq(webPanelArtifact.extension_id, "acme.cap"), eq(webPanelArtifact.content_digest, contentDigest)))
          .get()

        expect(row).toBeDefined()

        if (!row) throw new Error("Expected stored webPanelArtifact row")

        const parsed = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))(
          JSON.parse(row.manifest_json),
        )

        const existingCaps = Array.isArray(parsed.capabilities) ? parsed.capabilities : []
        const mutated = { ...parsed, capabilities: [...existingCaps, "session.context.read"] }
        db.update(webPanelArtifact)
          .set({ manifest_json: JSON.stringify(mutated) })
          .where(and(eq(webPanelArtifact.extension_id, "acme.cap"), eq(webPanelArtifact.content_digest, contentDigest)))
          .run()
      }

      // 1. authorizeAndEnable: stored manifest mutated while dialog is open -> fails closed with contentChanged, no grant written
      {
        const entered = Promise.withResolvers<void>()
        const accepted = Promise.withResolvers<boolean>()
        confirmFn = (req) => {
          if (req.action !== "authorize_and_enable") return true
          expect(req.capabilities).toEqual(["panel.storage"])
          entered.resolve()

          return accepted.promise
        }

        const pending = manager.authorizeAndEnable("acme.cap", installA.contentDigest, target, {
          mount: () => undefined,
        })

        await entered.promise
        tamperManifestCaps(installA.contentDigest)
        accepted.resolve(true)
        await expect(pending).rejects.toMatchObject({ code: "contentChanged" })

        const grantA = db
          .select()
          .from(webPanelGrant)
          .where(
            and(eq(webPanelGrant.extension_id, "acme.cap"), eq(webPanelGrant.content_digest, installA.contentDigest)),
          )
          .get()

        expect(grantA).toBeUndefined()
        expect(manager.getActivation("acme.cap")).toMatchObject({ active_digest: null, enabled: 0, revision: 1 })
      }

      // 2. Standalone authorize: stored manifest mutated while dialog is open -> fails closed with contentChanged, no grant written
      {
        const entered = Promise.withResolvers<void>()
        const accepted = Promise.withResolvers<boolean>()
        confirmFn = (req) => {
          if (req.action !== "authorize") return true
          expect(req.capabilities).toEqual(["panel.storage"])
          entered.resolve()

          return accepted.promise
        }

        const pending = manager.authorize("acme.cap", installB.contentDigest, target)
        await entered.promise
        tamperManifestCaps(installB.contentDigest)
        accepted.resolve(true)
        await expect(pending).rejects.toMatchObject({ code: "contentChanged" })

        const grantB = db
          .select()
          .from(webPanelGrant)
          .where(
            and(eq(webPanelGrant.extension_id, "acme.cap"), eq(webPanelGrant.content_digest, installB.contentDigest)),
          )
          .get()

        expect(grantB).toBeUndefined()
      }
    } finally {
      close()
    }
  })

  test("N3: mount Promise.reject() without error value is treated as failure for initial mount and A recovery", async () => {
    const { db, close } = openDatabase(":memory:")

    try {
      const manager = createWebPanelManager(db, { confirm: () => true })
      const target = makeTarget()

      const archiveA = await packZip(makePanelFiles({ id: "acme.rej", version: "1.0.0", html: "<h1>A</h1>" }))
      const archiveB = await packZip(makePanelFiles({ id: "acme.rej", version: "2.0.0", html: "<h1>B</h1>" }))
      const installA = await manager.install(archiveA, target)
      const installB = await manager.install(archiveB, target)

      // 1. Initial mount rejects with undefined -> blocked, enabled=0
      await manager.authorize("acme.rej", installA.contentDigest, target)

      const firstResult = await manager.enable("acme.rej", installA.contentDigest, target, {
        mount: () => Promise.reject(),
      })

      expect(firstResult.status).toBe("blocked")
      expect(manager.getActivation("acme.rej")).toMatchObject({
        active_digest: installA.contentDigest,
        enabled: 0,
        revision: 3,
      })

      // 2. Bring A to ready, then upgrade to B where both B mount and A recovery reject with undefined -> blocked, enabled=0
      const readyA = await manager.enable("acme.rej", installA.contentDigest, target, { mount: () => undefined })
      expect(readyA.status).toBe("ready")

      const tornDown: string[] = []

      const upgradeResult = await manager.authorizeAndEnable("acme.rej", installB.contentDigest, target, {
        mount: () => Promise.reject(),
        teardown: (desc) => {
          tornDown.push(desc.contentDigest)
        },
      })

      expect(upgradeResult.status).toBe("blocked")
      expect(tornDown).toEqual([installB.contentDigest, installA.contentDigest])
      expect(manager.getActivation("acme.rej")).toMatchObject({
        active_digest: installA.contentDigest,
        enabled: 0,
        revision: 7,
      })

      // 3. G01-c: deferred reportMountFailure drives the same r1 -> r2 rollback and blocked convergence
      const readyA2 = await manager.enable("acme.rej", installA.contentDigest, target, { mount: () => undefined })
      expect(readyA2.status).toBe("ready")
      const deferredB = await manager.authorizeAndEnable("acme.rej", installB.contentDigest, target)
      expect(deferredB).toMatchObject({ status: "pending_mount", contentDigest: installB.contentDigest })

      const rolledBack = await manager.reportMountFailure(
        "acme.rej",
        installB.contentDigest,
        deferredB.revision,
        target,
        "deferred_iframe_error",
      )

      expect(rolledBack).toMatchObject({
        status: "rolled_back",
        failedDigest: installB.contentDigest,
        activeDigest: installA.contentDigest,
      })
      expect(manager.getActivation("acme.rej")).toMatchObject({
        active_digest: installA.contentDigest,
        enabled: 1,
      })

      // 4. P2: stale reportMountFailure for an older revision of the same digest does not invoke teardown or revoke current mount
      const registry = createWebPanelRegistry(db)
      const revOld = await manager.enable("acme.rej", installA.contentDigest, target, { mount: () => undefined })

      const oldMount = registry.createMount({
        extensionID: "acme.rej",
        contentDigest: installA.contentDigest,
        revision: revOld.revision,
        windowID: 1,
        target: { serverID: "srv", serverAttempt: 1, locationDirectory: target.directory, sessionID: "sess" },
      })

      await manager.disable("acme.rej", {
        teardown: (d) => registry.revokeDigest(d.extensionId, d.contentDigest, d.revision),
      })
      const revCurrent = await manager.enable("acme.rej", installA.contentDigest, target)

      const currentMount = registry.createMount({
        extensionID: "acme.rej",
        contentDigest: installA.contentDigest,
        revision: revCurrent.revision,
        windowID: 1,
        target: { serverID: "srv", serverAttempt: 2, locationDirectory: target.directory, sessionID: "sess" },
      })

      const staleTornDown: WebPanelMountDescriptor[] = []

      const staleResult = await manager.reportMountFailure(
        "acme.rej",
        installA.contentDigest,
        revOld.revision,
        target,
        "stale failure",
        {
          teardown: (d) => {
            staleTornDown.push(d)
            registry.revokeDigest(d.extensionId, d.contentDigest)
          },
        },
      )

      expect(staleResult).toEqual({
        status: "discarded",
        extensionId: "acme.rej",
        contentDigest: installA.contentDigest,
        revision: revCurrent.revision,
      })
      expect(staleTornDown).toEqual([])
      expect(manager.getActivation("acme.rej")).toMatchObject({
        active_digest: installA.contentDigest,
        enabled: 1,
        revision: revCurrent.revision,
      })
      expect(registry.isLive(currentMount.mountID, currentMount.epoch)).toBe(true)
      expect(registry.isLive(oldMount.mountID, oldMount.epoch)).toBe(false)

      // Revision-scoped revokeDigest also preserves mounts on newer revisions with the same digest
      registry.revokeDigest("acme.rej", installA.contentDigest, revOld.revision)
      expect(registry.isLive(currentMount.mountID, currentMount.epoch)).toBe(true)
    } finally {
      close()
    }
  })
})

describe("G01-e Management Surface registration", () => {
  const managementFiles = (overrides?: {
    readonly page?: string
    readonly version?: string
    readonly slot?: string
    readonly id?: string
  }) => {
    const base = {
      schema: "omnixa.gui-extension/2",
      runtime: "web_panel",
      id: overrides?.id ?? "acme.mgmt",
      name: "Acme Mgmt",
      version: overrides?.version ?? "1.0.0",
      webPanel: { entry: "index.html", slot: overrides?.slot ?? "management_page", title: "Acme Mgmt" },
    }

    const contents =
      overrides?.slot === "side_panel"
        ? { ...base, capabilities: ["panel.storage"] }
        : {
            ...base,
            management: {
              server: { id: "acme.backend.server", packageID: "acme.backend" },
              page: overrides?.page ?? "acme.mgmt.page",
              rpc: { id: "acme.backend.rpc", methods: ["listAccounts"] },
            },
            capabilities: ["management.rpc"],
          }

    return {
      "manifest.json": JSON.stringify(contents),
      "index.html": "<!doctype html><html><body>mgmt</body></html>",
    }
  }

  test("derives one immutable surface per installed management page and rejects slot or page drift across versions", async () => {
    const { db, close } = openDatabase(":memory:")

    try {
      const manager = createWebPanelManager(db, { confirm: () => true })
      const target = makeTarget()
      const first = await manager.install(await packZip(managementFiles()), target)
      expect(manager.managementSurfaces()).toEqual([
        {
          extensionId: "acme.mgmt",
          contentDigest: first.contentDigest,
          version: "1.0.0",
          page: "acme.mgmt.page",
          server: { id: "acme.backend.server", packageID: "acme.backend" },
          rpc: { id: "acme.backend.rpc", methods: ["listAccounts"] },
        },
      ])
      expect(manager.managementSurface("acme.mgmt", first.contentDigest)).toBeUndefined()
      await manager.authorize("acme.mgmt", first.contentDigest, target)
      expect(manager.managementSurface("acme.mgmt", first.contentDigest)?.page).toBe("acme.mgmt.page")
      expect(manager.managementSurface("acme.other", first.contentDigest)).toBeUndefined()

      // A second version of the same management page is allowed.
      const second = await manager.install(await packZip(managementFiles({ version: "2.0.0" })), target)
      expect(manager.managementSurfaces()).toHaveLength(2)

      // A different page id or a side_panel slot for the same extension is rejected before install.
      await expect(
        manager.install(await packZip(managementFiles({ version: "3.0.0", page: "acme.mgmt.other" })), target),
      ).rejects.toMatchObject({ code: "invalidManifest" })
      await expect(
        manager.install(await packZip(managementFiles({ version: "3.0.0", slot: "side_panel" })), target),
      ).rejects.toMatchObject({ code: "invalidManifest" })

      // Side-panel extensions never appear as management surfaces.
      const side = await manager.install(
        await packZip(makePanelFiles({ id: "acme.side", capabilities: ["panel.storage"] })),
        target,
      )

      expect(manager.managementSurface("acme.side", side.contentDigest)).toBeUndefined()
      expect(manager.managementSurfaces().every((surface) => surface.extensionId !== "acme.side")).toBe(true)
      expect(second.contentDigest).not.toBe(first.contentDigest)
    } finally {
      close()
    }
  })

  test("a side_panel extension cannot later install a management_page version", async () => {
    const { db, close } = openDatabase(":memory:")

    try {
      const manager = createWebPanelManager(db, { confirm: () => true })
      const target = makeTarget()
      await manager.install(await packZip(makePanelFiles({ id: "acme.slot" })), target)
      await expect(manager.install(await packZip(managementFiles({ id: "acme.slot" })), target)).rejects.toMatchObject({
        code: "invalidManifest",
      })
    } finally {
      close()
    }
  })
})
