import type { Page } from "@playwright/test"
import type { LocalPackage } from "@omnixa/schema/local-package"
import type { Bridge, WebPanelPortTransfer } from "@omnixa/gui-extensions/sdk/bridge"
import type { PackageStorageAction, Platform } from "../src/runtime/platform/platform"
import { expect, sourceURL, story } from "../../storybook/playwright/story"
import type {
  createComponent,
  createSignal,
  LanguageProvider,
  mountComposerPackage,
  mountExtensions,
  packageLocation,
  render,
  WebPanelManagementEntry,
} from "./extension-host.fixture"

const fixture = sourceURL(new URL("./extension-host.fixture.tsx", import.meta.url))

type PackageFixture = {
  createComponent: typeof createComponent
  createSignal: typeof createSignal
  LanguageProvider: typeof LanguageProvider
  mountComposerPackage: typeof mountComposerPackage
  mountExtensions: typeof mountExtensions
  packageLocation: typeof packageLocation
  render: typeof render
  WebPanelManagementEntry: typeof WebPanelManagementEntry
}

// Keep the import and synchronous mount separate so Chromium retains the result until Playwright owns the handle.
function loadFixture(page: Page) {
  return page.evaluateHandle((url): Promise<PackageFixture> => import(url), fixture)
}

story.beforeEach(async ({ mount }) => {
  // Any story loads the app; the fixture mounts the real host beside it.
  await mount("ui-line-comment--editor")
})

story(
  "ordinary package targets require explicit selection, retain inactive withdrawal and never replay mutations",
  async ({ page }) => {
    await using extensionFixture = await loadFixture(page)

    await using host = await extensionFixture.evaluateHandle((module) => {
      const state = { active: new Array<string>(), inactive: ["/missing/project"], selected: false }
      const actions: LocalPackage.Action[] = []
      const targets: LocalPackage.TargetAction[] = []
      const storage: (LocalPackage.Target & { subject?: PackageStorageAction })[] = []

      const release: LocalPackage.Release = {
        id: "closure.backend",
        name: "Closure backend",
        version: "1",
        digest: "d".repeat(64),
        capabilities: ["server.rpc", "server.storage"],
        management: { rpc: "closure.control" },
      }

      const legacy = () => {
        throw new Error("Unexpected legacy manager action")
      }

      const bridge: NonNullable<Platform["extensions"]> = {
        packaged: true,
        call: async () => undefined,
        subscribe: async () => ({ available: false }),
        on: () => () => {},
        embed() {},
        capture: async () => undefined,
        runMenubarItem() {},
        configure() {},
        manager: {
          initial: Promise.resolve([]),
          list: async () => [],
          enable: legacy,
          disable: legacy,
          reload: legacy,
          install: legacy,
          remove: legacy,
          source: legacy,
          asset: legacy,
          connection: async () => ({
            server: "http://127.0.0.1:4111",
            instance: "ordinary-1",
            lifecycle: true,
            storageImportDigests: [release.digest],
            directories: [...state.active],
            inactiveDirectories: [...state.inactive],
          }),
          target: async (input) => {
            targets.push(input)

            if (input.action === "register") {
              state.active = ["/projects/a"]

              return
            }

            if (input.action === "withdraw") {
              state.inactive = state.inactive.filter((directory) => directory !== input.directory)
              state.active = state.active.filter((directory) => directory !== input.directory)
            }
          },
          storageList: async (input) => {
            storage.push(input)

            return [
              {
                id: release.id,
                digest: "a".repeat(64),
                version: "0.9",
                destinations: state.selected ? [{ version: release.version, digest: release.digest }] : [],
              },
            ]
          },
          changeStorage: async (input) => {
            storage.push(input)

            return input.subject.kind === "purge" ? "content_changed" : "committed"
          },
          managePackage: async ({ directory, operation }) => {
            actions.push(operation)

            if (operation.action === "install") state.selected = true
            const rows = state.selected ? [{ selected: release, enabled: false }] : []

            return {
              instance: "ordinary-1",
              location: module.packageLocation(directory),
              packages: rows,
              desktop: rows,
              pending: [],
            }
          },
        },
      }

      const mounted = module.mountExtensions({
        definitions: [],
        bridge,
        packageControls: {
          preview: {
            manifest: {
              schema: "omnixa.local-package/1",
              id: release.id,
              name: release.name,
              version: release.version,
              hostVersion: "0.0.30",
              assets: [],
              capabilities: release.capabilities,
              server: {
                id: "closure.backend.server",
                entry: "server.cjs",
                protocol: "omnixa.plugin-host/1",
                imports: [],
              },
            },
            contentDigest: release.digest,
            issues: ["executable"],
            files: [],
          },
          sourceBytes: new Uint8Array([0x50, 0x4b]),
        },
      })

      mounted.release()

      return { targets, actions, storage, close: mounted.unmount }
    })

    const selector = page.getByRole("combobox", { name: "Installation target", exact: true })
    const actions = () => host.evaluate((state) => state.actions.map((operation) => operation.action))
    const targets = () => host.evaluate((state) => state.targets)

    try {
      await expect(page.getByRole("button", { name: "Register target…", exact: true })).toBeEnabled()
      expect(await actions()).toEqual([])
      expect(await targets()).toEqual([])
      await selector.selectOption("/missing/project")
      const viewData = page.getByRole("button", { name: "View saved package data", exact: true })
      await expect(viewData).toHaveCount(0)
      await expect(
        page.getByText(
          "This target is inactive. You can withdraw its registration; package operations remain unavailable.",
          { exact: true },
        ),
      ).toBeVisible()
      expect(await actions()).toEqual([])
      await page.getByRole("button", { name: "Withdraw target…", exact: true }).click()
      await expect(selector).toHaveValue("")
      expect(await targets()).toEqual([{ action: "withdraw", directory: "/missing/project" }])
      await page.getByRole("button", { name: "Register target…", exact: true }).click()
      await expect(selector.locator('option[value="/projects/a"]')).toHaveCount(1)
      await expect(selector).toHaveValue("")
      expect(await actions()).toEqual([])
      await selector.selectOption("/projects/a")
      await expect(page.getByRole("button", { name: "Request approval and install", exact: true })).toBeEnabled()
      expect(await actions()).toEqual(["list"])
      expect(await host.evaluate((value) => value.storage)).toEqual([])
      await viewData.click()
      await page.getByRole("button", { name: "Delete saved data…", exact: true }).click()
      await expect(page.getByRole("alert")).toContainText("The data or approval changed")
      await expect(page.getByRole("button", { name: "Delete saved data…", exact: true })).toHaveCount(0)
      await page.getByRole("button", { name: "Request approval and install", exact: true }).click()
      await expect(page.getByRole("button", { name: "Revoke approval for 1…", exact: true })).toBeVisible()
      expect(await actions()).toEqual(["list", "install"])
      await viewData.click()
      await page.getByRole("button", { name: "Copy all data to 1…", exact: true }).click()
      await expect(page.getByText("Data copied. The original data is still available.", { exact: true })).toBeVisible()
      const location = { instance: "ordinary-1", server: "http://127.0.0.1:4111", directory: "/projects/a" }
      const source = { id: "closure.backend", digest: "a".repeat(64) }
      await page.getByRole("button", { name: "Import a test backup for Closure backend…", exact: true }).click()
      expect(await host.evaluate((value) => value.storage)).toEqual([
        location,
        { ...location, subject: { ...source, kind: "purge" } },
        location,
        { ...location, subject: { ...source, kind: "migrate", toDigest: "d".repeat(64) } },
        { ...location, subject: { id: source.id, kind: "import", digest: "d".repeat(64) } },
      ])
      await page.getByRole("button", { name: "Revoke approval for 1…", exact: true }).click()
      await expect(selector).toHaveValue("")
      expect(await targets()).toEqual([
        { action: "withdraw", directory: "/missing/project" },
        { action: "register" },
        { action: "revoke", directory: "/projects/a", id: "closure.backend", digest: "d".repeat(64) },
      ])
      expect(await actions()).toEqual(["list", "install"])
      await page.getByRole("button", { name: "Register target…", exact: true }).click()
      await expect(selector).toHaveValue("")
      expect(await actions()).toEqual(["list", "install"])
    } finally {
      await host.evaluate((state) => state.close())
    }
  },
)

story("isolated management pages drop obsolete targets, release failed mounts and share a window", async ({ page }) => {
  await using extensionFixture = await loadFixture(page)

  await using host = await extensionFixture.evaluateHandle((module) => {
    const node = document.body.appendChild(document.createElement("div"))

    const target = (attempt: number) => ({
      key: String(attempt),
      serverID: "sidecar",
      serverAttempt: attempt,
      locationDirectory: "/repo",
    })

    const [targets, setTargets] = module.createSignal([target(1)])
    const pending = Promise.withResolvers<{ available: boolean }>()
    const listeners = new Set<(transfer: WebPanelPortTransfer) => void>()
    const events: string[] = []

    const entryUrl =
      "data:text/html," + encodeURIComponent("<script>onmessage=e=>e.ports[0].postMessage(e.data.mountID)</script>")

    const digest = "a".repeat(64)

    const bridge = {
      managementStatus: (id: string, t: { serverAttempt: number }) => {
        events.push("check:" + id)

        return t.serverAttempt === 1 ? pending.promise : Promise.resolve({ available: true })
      },
      managementMount: async (id: string) => {
        if (id === "second" && !events.includes("cancel:second")) {
          events.push("cancel:second")
          throw Object.assign(new Error("canceled"), { code: "aborted" })
        }

        events.push("mount:" + id)

        return {
          mountID: id,
          epoch: 1,
          entryUrl,
          extensionID: id,
          contentDigest: digest,
          revision: 1,
          title: id,
          grantedCapabilities: [],
        }
      },
      handoffPort: async (mountID: string, epoch: number) => {
        if (mountID === "first" && !events.includes("close:first")) return { granted: false }
        const channel = new MessageChannel()
        channel.port1.onmessage = (event) => {
          events.push("received:" + event.data)
          channel.port1.close()
        }

        for (const listener of listeners)
          listener({ mountID, epoch, entryUrl, frameToken: mountID, port: channel.port2 })

        return { granted: true }
      },
      onPort: (listener: (transfer: WebPanelPortTransfer) => void) => {
        listeners.add(listener)

        return () => listeners.delete(listener)
      },
      onMountInvalidated: () => () => {},
      unmount: async (id: string) => {
        events.push("close:" + id)
      },
    }

    const dispose = module.render(
      () =>
        module.createComponent(module.LanguageProvider, {
          locale: "en",
          get children() {
            return ["first", "second"].map((id) =>
              module.createComponent(module.WebPanelManagementEntry, {
                bridge,
                panel: {
                  id,
                  name: id,
                  version: "1.0.0",
                  title: id,
                  slot: "management_page",
                  activeDigest: digest,
                  enabled: true,
                  revision: 1,
                  versions: [],
                },
                get targets() {
                  return targets()
                },
              }),
            )
          },
        }),
      node,
    )

    return {
      events,
      reconnect(attempt: number) {
        setTargets([target(attempt)])
        pending.resolve({ available: true })
      },
      close() {
        dispose()
        node.remove()
      },
    }
  })

  const manage = page.getByRole("button", { name: "Manage", exact: true })
  const events = () => host.evaluate((state) => state.events)

  try {
    await manage.first().click()
    await host.evaluate((state) => state.reconnect(2))
    await expect(manage.first()).toBeEnabled()
    expect(await events()).toEqual(["check:first"])
    await manage.first().click()
    await expect.poll(events).toContain("close:first")
    await page.getByRole("button", { name: "Retry", exact: true }).click()
    await expect.poll(events).toContain("received:first")
    await manage.last().click()
    await expect(page.getByRole("alert")).toHaveText("Version switch canceled. The previous version is still selected.")
    await expect(page.locator('iframe[title="second"]')).toHaveCount(0)
    await page.getByRole("button", { name: "Retry", exact: true }).click()
    await expect.poll(events).toContain("received:second")
    await expect(page.locator('iframe[title="second"]')).toHaveAttribute("sandbox", "allow-scripts")
    await host.evaluate((state) => state.reconnect(3))
    await expect.poll(events).toContain("close:second")
    await expect(page.locator('iframe[title="first"],iframe[title="second"]')).toHaveCount(0)
  } finally {
    await host.evaluate((state) => state.close())
  }
})

story("packaged extension center previews selected bytes only on submit and can retry inspection", async ({ page }) => {
  await page.evaluate(async (fixture) => {
    const { mountExtensions } = await import(fixture)
    const calls = document.createElement("output")
    calls.id = "package-inspection-calls"
    document.body.append(calls)
    const observed = { previews: 0, mutations: 0, bytes: Array<number>() }

    const publish = () => {
      calls.textContent = JSON.stringify(observed)
    }

    const mutation = async () => {
      observed.mutations++
      publish()
    }

    publish()

    const bridge: Bridge = {
      packaged: true,
      call: async () => undefined,
      subscribe: async () => ({ available: false }),
      on: () => () => {},
      embed() {},
      capture: async () => undefined,
      runMenubarItem() {},
      configure() {},
      manager: {
        initial: Promise.resolve([]),
        list: async () => [
          { id: "sample", name: "Sample", version: "1", builtin: true, enabled: true },
          {
            id: "legacy-main-ext",
            name: "Legacy Main",
            version: "0.9.0",
            builtin: false,
            enabled: true,
            revision: "rev-legacy-1",
            error: "Third-party extensions are blocked in packaged builds.",
          },
        ],
        preview: async (bytes) => {
          observed.previews++
          observed.bytes = Array.from(bytes)
          publish()

          if (observed.previews === 1) throw new Error("Invalid archive")

          return {
            manifest: {
              schema: "omnixa.gui-extension/1",
              id: "sample",
              name: "Sample",
              version: "2",
              renderer: "renderer.js",
              main: "main.js",
              imports: { renderer: [], main: [] },
            },
            issues: ["legacy", "versionConflict", "mainBlocked"],
            installedVersion: "2",
            unclassified: [],
            contentDigest: "a".repeat(64),
            files: [{ path: "renderer.js", byteLength: 4, digest: "b".repeat(64) }],
          }
        },
        enable: mutation,
        disable: mutation,
        reload: mutation,
        install: mutation,
        remove: mutation,
        source: async () => "",
        asset: () => "",
      },
    }

    mountExtensions({
      settings: true,
      bridge,
      definitions: [{ id: "sample", renderer: async () => ({ default() {} }) }],
    })
  }, fixture)

  const calls = page.locator("#package-inspection-calls")
  const form = page.getByRole("form", { name: "Preview package", exact: true })
  await expect(form).toBeVisible()
  await form.getByLabel("Local extension package", { exact: true }).setInputFiles({
    name: "sample.ocdx",
    mimeType: "application/zip",
    buffer: Buffer.from([80, 75, 3, 4]),
  })
  await expect(calls).toHaveText(JSON.stringify({ previews: 0, mutations: 0, bytes: [] }))
  await form.getByRole("button", { name: "Preview package", exact: true }).click()
  await expect(form.getByText("The package could not be inspected. Check the archive and try again.")).toBeVisible()
  await expect(form.getByLabel("Local extension package", { exact: true })).toHaveAttribute("aria-invalid", "true")
  await form.getByRole("button", { name: "Preview package", exact: true }).click()
  const result = page.getByRole("region", { name: "Package preview", exact: true })
  await expect(result.getByText("a".repeat(64), { exact: true })).toBeVisible()
  await expect(result.getByText("Third-party main-process code is blocked.")).toBeVisible()
  await result.getByText("Files and SHA-256 hashes", { exact: true }).click()
  await expect(result.getByText("b".repeat(64), { exact: true })).toBeVisible()
  await expect(calls).toHaveText(JSON.stringify({ previews: 2, mutations: 0, bytes: [80, 75, 3, 4] }))
  await expect(result.getByText("This version is already installed with different files.")).toBeVisible()
  await form.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(result).toHaveCount(0)
  await expect(form.getByLabel("Local extension package", { exact: true })).toBeFocused()
  await expect(form.getByLabel("Local extension package", { exact: true })).toHaveValue("")
  await expect(calls).toHaveText(JSON.stringify({ previews: 2, mutations: 0, bytes: [80, 75, 3, 4] }))
  const installed = page.getByRole("region", { name: "Extensions", exact: true })
  await expect(installed.getByText("sample", { exact: true })).toBeVisible()
  await expect(installed.getByText("legacy-main-ext", { exact: true })).toBeVisible()
  await expect(installed.getByText("Blocked", { exact: true })).toBeVisible()
  await expect(
    installed.getByText("Third-party extensions are blocked in packaged builds.", { exact: true }),
  ).toBeVisible()
  await expect(installed.getByRole("switch")).toHaveCount(0)
  await expect(installed.getByRole("button", { name: "Reload", exact: true })).toHaveCount(0)
})

story("document manager requires a target and separates installation, activation and withdrawal", async ({ page }) => {
  await page.evaluate(async (fixture) => {
    const { mountExtensions, packageLocation: location } = await import(fixture)
    const calls = document.createElement("output")
    calls.id = "local-package-actions"
    document.body.append(calls)
    const release = { id: "notes", name: "Notes", version: "1", digest: "c".repeat(64), capabilities: ["asset.skill"] }

    const legacy = async () => {
      throw new Error("legacy manager must not be called")
    }

    const bridge: Bridge = {
      packaged: true,
      call: async () => undefined,
      subscribe: async () => ({ available: false }),
      on: () => () => {},
      embed() {},
      capture: async () => undefined,
      runMenubarItem() {},
      configure() {},
      manager: {
        initial: Promise.resolve([]),
        list: async () => [],
        enable: legacy,
        disable: legacy,
        reload: legacy,
        install: legacy,
        remove: legacy,
        source: async () => "",
        asset: () => "",
        preview: async () => ({
          manifest: {
            schema: "omnixa.local-package/1",
            name: "Notes",
            id: "notes",
            version: "1",
            hostVersion: "test",
            capabilities: release.capabilities,
            assets: [{ kind: "skill", path: "skills/notes/SKILL.md" }],
          },
          issues: [],
          files: [],
          contentDigest: release.digest,
        }),
        connection: async () => ({
          server: "http://127.0.0.1:4100",
          instance: "test",
          directories: ["/approved/a", "/approved/b"],
        }),
        exportPackage: async ({ directory }) => {
          calls.textContent += directory + " export\n"

          return true
        },
        managePackage: async ({ directory, instance, operation }) => {
          calls.textContent += directory + " " + operation.action + "\n"

          if (directory === "/approved/a") {
            const locationInfo = location(directory)
            const installed = { selected: release, enabled: true }
            const next = { ...release, version: "2", digest: "b".repeat(64) }
            const count = calls.textContent.split("/approved/a list").length - 1

            if (count === 1)
              return {
                location: locationInfo,
                instance,
                desktop: [{ ...installed, candidate: next }],
                packages: [installed],
                active: [release.digest],
                pending: [],
              }

            if (count === 2)
              return {
                location: locationInfo,
                instance,
                desktop: [],
                packages: [installed],
                active: [release.digest],
                pending: [],
              }

            if (count === 3)
              return {
                location: locationInfo,
                instance,
                desktop: [installed],
                packages: [installed],
                active: [],
                pending: [],
              }

            if (count === 4)
              return {
                location: locationInfo,
                instance: "expired",
                desktop: [installed],
                packages: [installed],
                active: [release.digest],
                pending: [],
              }
          }

          const active = operation.action === "enable"

          const packages =
            operation.action === "list" || operation.action === "remove" ? [] : [{ selected: release, enabled: active }]

          return {
            location: location(directory),
            instance,
            packages,
            desktop: packages,
            pending: [],
            active: active ? [release.digest] : [],
          }
        },
      },
    }

    mountExtensions({ settings: true, bridge, definitions: [] })
  }, fixture)
  const log = page.locator("#local-package-actions")
  const target = page.getByRole("combobox", { name: "Installation target" })
  await expect(target).toHaveValue("")
  await expect(log).toHaveText("")
  await page
    .getByLabel("Local extension package", { exact: true })
    .setInputFiles({ name: "notes.ocdx", mimeType: "application/zip", buffer: Buffer.from([80, 75]) })
  const button = (name: string) => page.getByRole("button", { name, exact: true })
  await button("Preview package").click()
  await expect(button("Install package")).not.toBeVisible()
  await target.selectOption("/approved/b")
  await button("Install package").click()
  await expect(page.getByText("Installed · disabled", { exact: true })).toBeVisible()
  await expect(log).toHaveText("/approved/b list /approved/b install")
  await button("Enable package").click()
  await expect(page.getByText("Enabled here", { exact: true })).toBeVisible()
  await button("Disable package").click()
  await button("Uninstall package").click()
  await expect(button("Enable package")).not.toBeVisible()
  await target.selectOption("/approved/a")
  await expect(log).toHaveText(
    "/approved/b list /approved/b install /approved/b enable /approved/b disable /approved/b remove /approved/a list",
  )
  await expect(page.getByText("Operation incomplete", { exact: true })).toBeVisible()
  await expect(button("Switch to update")).toHaveCount(0)
  await expect(button("Install package")).toHaveCount(0)
  await expect(page.getByText("Enabled here", { exact: true })).toHaveCount(0)
  await button("Refresh status").click()
  await expect(page.getByText("Operation incomplete", { exact: true })).toBeVisible()
  await expect(button("Enable package")).toHaveCount(0)
  await button("Refresh status").click()
  await expect(page.getByText("Requires confirmation", { exact: true })).toBeVisible()
  await button("Export package").click()
  await expect(log).toContainText("/approved/a export")
  await button("Refresh status").click()
  await expect(page.getByRole("alert")).toBeVisible()
  await expect(button("Enable package")).toHaveCount(0)
  await button("Reconnect").click()
  await expect(target).toHaveValue("")
})

story("a different SHA-256 permits inspection and withdrawal but no installation or activation", async ({ page }) => {
  await using extensionFixture = await loadFixture(page)

  await using host = await extensionFixture.evaluateHandle((module) => {
    return module.mountComposerPackage("f".repeat(64))
  })

  try {
    const button = (name: string) => page.getByRole("button", { name, exact: true })
    await page
      .getByLabel("Local extension package", { exact: true })
      .setInputFiles({ name: "review.ocdx", mimeType: "application/zip", buffer: Buffer.from([80, 75]) })
    await button("Preview package").click()
    const result = page.getByRole("region", { name: "Package preview", exact: true })
    await expect(result.getByText("d".repeat(64), { exact: true })).toBeVisible()
    await expect(result.getByText(/without running its renderer/)).toBeVisible()
    await expect(page.getByText(/This exact SHA-256 is not approved/)).toBeVisible()
    await page.getByRole("combobox", { name: "Installation target" }).selectOption("/approved/a")
    await expect(page.getByText("test · /approved/a", { exact: true })).toBeVisible()
    await expect(button("Install package")).toHaveCount(0)
    await page
      .getByRole("form", { name: "Preview package", exact: true })
      .getByRole("button", { name: "Cancel", exact: true })
      .click()
    await host.evaluate((h) => h.reply({ enabled: true, active: ["d".repeat(64)] }))
    await button("Refresh status").click()
    await expect(page.getByText(/This exact SHA-256 is not approved/)).toBeVisible()
    await expect(page.getByText("Enabled here", { exact: true })).toHaveCount(0)
    await expect(button("Enable package")).toHaveCount(0)
    await expect(button("Disable package")).toBeEnabled()
    await expect(button("Uninstall package")).toBeEnabled()
    expect(await host.evaluate((h) => h.calls)).toEqual(["list", "list"])
  } finally {
    await host.evaluate((h) => h.unmount())
  }
})

story(
  "composer activation requires matching Server and window receipts and withdraws on revocation",
  async ({ page }) => {
    await using extensionFixture = await loadFixture(page)

    await using host = await extensionFixture.evaluateHandle((module) => {
      return module.mountComposerPackage("d".repeat(64))
    })

    try {
      const button = (name: string) => page.getByRole("button", { name, exact: true })
      const active = page.getByText("Enabled here", { exact: true })
      const loaded = page.getByText("Active on the Server and mounted in this window", { exact: true })
      const waiting = page.getByText(/not mounted in this window/)
      const digest = "d".repeat(64)
      const server = { enabled: true, active: [digest] }
      const both = { ...server, mounted: [digest] }
      await page
        .getByLabel("Local extension package", { exact: true })
        .setInputFiles({ name: "review.ocdx", mimeType: "application/zip", buffer: Buffer.from([80, 75]) })
      await button("Preview package").click()
      await expect(page.getByText(/This exact SHA-256 is approved/)).toBeVisible()
      await expect(button("Install package")).toHaveCount(0)
      await page.getByRole("combobox", { name: "Installation target" }).selectOption("/approved/a")
      await expect(button("Install package")).toBeEnabled()
      await expect(page.getByText(/New installations stay disabled/)).toBeVisible()
      await host.evaluate((h) => h.reply({ enabled: false }))
      await button("Install package").click()
      await expect(page.getByText("Installed · disabled", { exact: true })).toBeVisible()
      await page
        .getByRole("form", { name: "Preview package", exact: true })
        .getByRole("button", { name: "Cancel", exact: true })
        .click()
      await expect(page.getByText(/without a separate sandbox/)).toBeVisible()
      await host.evaluate((h, reply) => h.reply(reply), server)
      await button("Enable package").click()
      await expect(waiting).toBeVisible()
      await expect(active).toHaveCount(0)
      await expect(button("Disable package")).toBeEnabled()
      await expect(button("Uninstall package")).toBeEnabled()
      expect(await host.evaluate((h) => h.calls)).toEqual(["list", "install", "enable"])

      const refresh = async (reply: { enabled: boolean; active: string[]; mounted: string[] }) => {
        await host.evaluate((h, reply) => h.reply(reply), reply)
        await button("Refresh status").click()
      }

      await refresh({ ...server, mounted: ["e".repeat(64)] })
      await expect(waiting).toBeVisible()
      await expect(active).toHaveCount(0)
      await refresh({ ...both, active: [] })
      await expect(page.getByText("Installed · inactive on the Server", { exact: true })).toBeVisible()
      await expect(active).toHaveCount(0)
      await refresh(both)
      await expect(active).toBeVisible()
      await expect(loaded).toBeVisible()
      await expect(button("Enable package")).toHaveCount(0)
      await host.evaluate((h) => h.revoke("other-instance", "/approved/a"))
      await host.evaluate((h) => h.revoke("synthetic-instance", "/approved/b"))
      await expect(loaded).toBeVisible()
      await host.evaluate((h) => h.revoke("synthetic-instance"))
      await expect(waiting).toBeVisible()
      await expect(active).toHaveCount(0)
      await refresh(both)
      await expect(loaded).toBeVisible()

      await host.evaluate((h) => h.hold())
      await button("Disable package").click()
      await expect(button("Refresh status")).toBeDisabled()
      await host.evaluate((h) => h.revoke("synthetic-instance", "/approved/a"))
      await expect(active).toHaveCount(0)
      await expect(button("Disable package")).toBeDisabled()
      await host.evaluate((h) => h.release())
      await expect(button("Uninstall package")).toBeEnabled()
      await expect(loaded).toHaveCount(0)
      await expect(waiting).toBeVisible()
      expect(await host.evaluate((h) => h.calls)).toEqual([
        "list",
        "install",
        "enable",
        "list",
        "list",
        "list",
        "list",
        "disable",
      ])
      await refresh({ ...server, mounted: [] })
      await expect(page.getByText(/Disable withdraws/)).toBeVisible()
      await expect(page.getByText(/Uninstall removes/)).toBeVisible()
      await host.evaluate((h) => h.reply({ enabled: false }))
      await button("Disable package").click()
      await expect(page.getByText("Installed · disabled", { exact: true })).toBeVisible()
      await host.evaluate((h) => h.reply({}))
      await button("Uninstall package").click()
      await expect(button("Uninstall package")).toHaveCount(0)
      expect(await host.evaluate((h) => h.calls.slice(-3))).toEqual(["list", "disable", "remove"])
    } finally {
      await host.evaluate((h) => h.unmount())
    }
  },
)

story("a pending composer can be withdrawn after approval expires without resuming the write", async ({ page }) => {
  await using extensionFixture = await loadFixture(page)

  await using host = await extensionFixture.evaluateHandle((module) => {
    const mounted = module.mountComposerPackage()
    mounted.pending({ action: "enable" })

    return mounted
  })

  try {
    const button = (name: string) => page.getByRole("button", { name, exact: true })
    const incomplete = page.getByText("Operation incomplete", { exact: true })
    await page.getByRole("combobox", { name: "Installation target" }).selectOption("/approved/a")
    await expect(incomplete).toBeVisible()
    await expect(button("Review and resume")).toHaveCount(0)
    await expect(button("Uninstall package")).toHaveCount(0)
    await host.evaluate((h) => h.reply({ enabled: false }))
    await button("Disable package").click()
    await expect(incomplete).toHaveCount(0)
    await expect(button("Enable package")).toHaveCount(0)

    await host.evaluate((h) => h.pending({ action: "install" }))
    await button("Refresh status").click()
    await expect(incomplete).toBeVisible()
    await expect(button("Review and resume")).toHaveCount(0)
    await expect(button("Disable package")).toHaveCount(0)
    await host.evaluate((h) => h.reply({}))
    await button("Uninstall package").click()
    await expect(incomplete).toHaveCount(0)
    expect(await host.evaluate((h) => h.calls)).toEqual(["list", "disable", "list", "remove"])

    await host.evaluate((h) => h.pending({ action: "install", update: true }))
    await button("Refresh status").click()
    await expect(incomplete).toBeVisible()
    await expect(button("Review and resume")).toHaveCount(0)
    await expect(button("Uninstall package")).toHaveCount(0)
    await host.evaluate((h) => h.pending({ action: "enable", digest: "f".repeat(64) }))
    await button("Refresh status").click()
    await expect(page.getByText("review · 1 · Enable package", { exact: true })).toBeVisible()
    await expect(button("Review and resume")).toHaveCount(0)
    await expect(button("Disable package")).toHaveCount(0)
  } finally {
    await host.evaluate((h) => h.unmount())
  }
})

story(
  "P1-C cross-project window version conflict prompts, cancels without write, recovers from switch failure, and switches with replaceWindow",
  async ({ page }) => {
    const digest = "d".repeat(64)
    const priorDigest = "a".repeat(64)

    await using extensionFixture = await loadFixture(page)

    await using host = await extensionFixture.evaluateHandle(
      (module, { digest, priorDigest }) => {
        const mounted = module.mountComposerPackage(digest)
        mounted.reply({
          enabled: true,
          version: "2.0.0",
          active: [digest],
          mounted: [],
          windowConflicts: [
            {
              id: "review",
              currentVersion: "1.0.0",
              currentDigest: priorDigest,
              targetVersion: "2.0.0",
              targetDigest: digest,
            },
          ],
        })

        return mounted
      },
      { digest, priorDigest },
    )

    try {
      await page.getByRole("combobox", { name: "Installation target" }).selectOption("/approved/a")
      const conflict = page.locator('[data-window-conflict="review"]')
      await expect(conflict).toBeVisible()
      await expect(conflict).toContainText("1.0.0")
      await expect(conflict).toContainText("2.0.0")

      // Cancel keeps current window release (1.0.0) and sends ZERO write operations.
      await conflict.locator('[data-action="cancel-window-switch"]').click()
      await expect(conflict).toContainText("1.0.0")
      expect(await host.evaluate((h) => h.calls)).toEqual(["list"])

      // Failed switch surfaces an error alert and refreshes read-only status so the conflict remains recoverable.
      await host.evaluate((h) => h.failNext("window_switch_failed"))
      await conflict.locator('[data-action="switch-window-release"]').click()
      await expect(page.getByRole("alert").first()).toBeVisible()
      await expect(conflict).toBeVisible()
      expect(await host.evaluate((h) => h.calls)).toEqual(["list", "enable", "list"])

      // Confirmed switch sends replaceWindow: true and clears the conflict once mounted.
      await host.evaluate(
        (h, digest) =>
          h.reply({
            enabled: true,
            version: "2.0.0",
            active: [digest],
            mounted: [digest],
            windowConflicts: [],
          }),
        digest,
      )
      await conflict.locator('[data-action="switch-window-release"]').click()
      await expect(conflict).toHaveCount(0)
      await expect(page.getByText("Enabled here", { exact: true })).toBeVisible()
      expect(await host.evaluate((h) => h.operations.at(-1))).toEqual({
        action: "enable",
        id: "review",
        version: "2.0.0",
        digest,
        replaceWindow: true,
      })
    } finally {
      await host.evaluate((h) => h.unmount())
    }
  },
)

story(
  "pending window version conflict renders explicit switch confirmation instead of silent replaceWindow on resume",
  async ({ page }) => {
    const digest = "d".repeat(64)

    await using extensionFixture = await loadFixture(page)

    await using host = await extensionFixture.evaluateHandle((module, digest) => {
      const mounted = module.mountComposerPackage(digest)
      mounted.pending({
        action: "enable",
        version: "2.0.0",
        phase: "window",
        error: "window_version_conflict:1.0.0:2.0.0",
      })

      return mounted
    }, digest)

    try {
      await page.getByRole("combobox", { name: "Installation target" }).selectOption("/approved/a")
      const pendingCard = page.locator('[data-pending-package="review"]')
      await expect(pendingCard).toBeVisible()
      // Generic Resume button must NOT appear while a window version conflict requires explicit switch confirmation.
      await expect(pendingCard.getByRole("button", { name: "Review and resume", exact: true })).toHaveCount(0)

      const conflict = pendingCard.locator('[data-window-conflict="review"]')
      await expect(conflict).toBeVisible()
      await expect(conflict).toContainText("1.0.0")
      await expect(conflict).toContainText("2.0.0")

      // Cancel keeps current version (1.0.0) without writing.
      await conflict.locator('[data-action="cancel-window-switch"]').click()
      await expect(conflict).toContainText("1.0.0")
      expect(await host.evaluate((h) => h.calls)).toEqual(["list"])

      // Explicit switch button sends replaceWindow: true.
      await host.evaluate(
        (h, digest) =>
          h.reply({
            enabled: true,
            version: "2.0.0",
            active: [digest],
            mounted: [digest],
            windowConflicts: [],
          }),
        digest,
      )
      await conflict.locator('[data-action="switch-window-release"]').click()
      await expect(pendingCard).toHaveCount(0)
      expect(await host.evaluate((h) => h.operations.at(-1))).toEqual({
        action: "enable",
        id: "review",
        version: "2.0.0",
        digest,
        replaceWindow: true,
      })

      // Non-conflict pending error shows generic Resume and never passes replaceWindow.
      await host.evaluate((h) =>
        h.pending({
          action: "enable",
          version: "2.0.0",
          phase: "window",
          error: "renderer_mount_failed",
        }),
      )
      await page.getByRole("button", { name: "Refresh status", exact: true }).click()
      await expect(pendingCard.locator('[data-window-conflict="review"]')).toHaveCount(0)
      const resumeBtn = pendingCard.getByRole("button", { name: "Review and resume", exact: true })
      await expect(resumeBtn).toBeVisible()
      await host.evaluate(
        (h, digest) =>
          h.reply({
            enabled: true,
            version: "2.0.0",
            active: [digest],
            mounted: [digest],
          }),
        digest,
      )
      await resumeBtn.click()
      expect(await host.evaluate((h) => h.operations.at(-1))).toEqual({
        action: "enable",
        id: "review",
        version: "2.0.0",
        digest,
      })
    } finally {
      await host.evaluate((h) => h.unmount())
    }
  },
)
