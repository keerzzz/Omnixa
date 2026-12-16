import { afterEach, expect, test } from "bun:test"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import { createComponent, createRoot, createSignal } from "solid-js"
import { isServer, render } from "solid-js/web"
import {
  SettingsPage,
  Slot,
  Style,
  type Context,
  type Layout,
  type MountedSession,
  type ServerRef,
  type SessionScreen,
  type SessionTargetRef,
  type SlotMap,
} from "@omnixa/gui-extensions/sdk"
import { Omnixa, type RpcCallInput } from "@omnixa/client"
import type { Data } from "@omnixa/client/solid"
import type { Bridge } from "@omnixa/gui-extensions/sdk/bridge"
import { LocalPackage } from "@omnixa/schema/local-package"
import { Schema } from "effect"
import type { HostApiFactories } from "./host"

type Listener = Parameters<NonNullable<Bridge["manager"]["onPackage"]>>[0]
type Compose = Context["sessions"]["compose"]
const target = { server: "http://127.0.0.1:4201", instance: "instance-a", directory: "/work/alpha" }
const other = { ...target, directory: "/work/beta" }
const source = `
  const { Slot } = require("@omnixa/gui-extensions/sdk")
  exports.i18n = { en: { label: "Synthetic tool" } }
  exports.default = ctx => ctx.add(Slot, {
    at: "session.composer.actions",
    render(input) {
      input.capture(ctx.sessions.compose)
      return ctx.t("label")
    }
  })`
function entry(directory = target.directory) {
  return Schema.decodeUnknownSync(LocalPackage.Window)({
    id: "demo.review",
    version: "2.0.0",
    digest: "a".repeat(64),
    profile: "team/check.yaml",
    source,
    location: { directory, project: { id: "project", directory, canonical: directory } },
  })
}

// The unit runner selects Solid's server build. Exercise the real owner, reactive slots and cleanup in isolation.
if (isServer) {
  test("managed Composer window in the browser runtime", async () => {
    const child = Bun.spawn(
      [process.execPath, "test", "--conditions=browser", "--preload", "./happydom.ts", fileURLToPath(import.meta.url)],
      {
        cwd: process.cwd(),
        stdout: "pipe",
        stderr: "pipe",
      },
    )
    const [status, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ])
    expect(status, stdout + stderr).toBe(0)
  })
} else {
  // As in language.test.ts, compile the real provider JSX with the App's Solid presets.
  const require = createRequire(import.meta.url)
  const solid = createRequire(require.resolve("vite-plugin-solid"))
  const { transformSync } = solid("@babel/core")
  Bun.plugin({
    name: "managed-window-providers",
    setup(build) {
      build.onLoad({ filter: /[\\/](?:context[\\/](?:helper|dialog)|extension[\\/]host)\.tsx$/ }, async (args) => ({
        contents: transformSync(await Bun.file(args.path).text(), {
          filename: args.path,
          presets: [solid.resolve("babel-preset-solid"), solid.resolve("@babel/preset-typescript")],
        }).code,
        loader: "js",
      }))
    },
  })
  const { PlatformProvider } = await import("@/runtime/platform/platform")
  const { LanguageProvider } = await import("@/runtime/i18n/language")
  const { DialogProvider } = await import("@omnixa/ui/context/dialog")
  const { ExtensionHostProvider, useExtensionHost } = await import("./host")
  const cleanups: Array<() => void> = []
  afterEach(() =>
    cleanups
      .splice(0)
      .reverse()
      .forEach((dispose) => dispose()),
  )

  const unusedLayout: Layout = {
    narrow: () => false,
    ready: () => true,
    open() {},
    close() {},
    toggle() {},
    state: () => "closed",
    stored: () => [],
    side: { opened: () => false, toggle() {} },
    sidebar: { opened: () => true },
    dock: { opened: () => false, placement: () => "bottom" },
    scroll: { get: () => undefined, set() {} },
    settings() {},
    project() {},
  }

  function fixture(onRpcCall?: (input: RpcCallInput) => Promise<{ output: unknown }>) {
    const calls: Parameters<Compose>[0][] = []
    // SAFETY: the managed Composer action test exercises target matching and compose handoff, never reading synced Data.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see SAFETY above
    const unusedData = {} as unknown as Data
    const baseClient = Omnixa.make({ baseUrl: target.server })
    const client = onRpcCall
      ? {
          ...baseClient,
          rpc: Object.assign((...args: Parameters<typeof baseClient.rpc>) => baseClient.rpc(...args), baseClient.rpc, {
            call: onRpcCall,
          }),
        }
      : baseClient
    const server: ServerRef = {
      id: "sidecar",
      name: "sidecar",
      url: target.server,
      client,
      data: unusedData,
      local: true,
      builtin: true,
      connected: true,
      compatible: true,
      attempt: 1,
    }
    const session: SessionTargetRef = {
      key: "sidecar\ns1",
      id: "s1",
      server,
      location: { directory: target.directory },
    }
    const apis: HostApiFactories = {
      build: () => ({ version: "", channel: "dev", platform: "desktop", packaged: false }),
      locale: () => ({ locale: () => "en", direction: () => "ltr", setDirection() {} }),
      appearance: () => ({ font: () => "monospace" }),
      router: () => ({ routing: () => false, path: () => "/" }),
      keybinds: () => ({ keybind: () => [], keys: (bind) => bind.split("+"), matches: () => false }),
      servers: () => ({
        list: () => [server.id],
        get: (id: string) => (id === server.id ? session.server : undefined),
      }),
      workspaces: () => ({ on: () => () => undefined }),
      desktop: () => undefined,
      sessions: () => ({
        list: () => [],
        current: () => undefined,
        target: (input) => ({
          key: `${input.server.id}\n${input.sessionID}`,
          id: input.sessionID,
          server: input.server,
          location: undefined,
        }),
        content: () => null,
        open() {},
        openTask: () => false,
        openCommunication: () => false,
        draft: async () => undefined,
        compose: async (input) => {
          calls.push(input)
        },
        insertText: async () => undefined,
      }),
      screen: () => ({ current: () => undefined }),
      layout: () => unusedLayout,
      storage: () => {
        throw new Error("Unused storage")
      },
      system: () => ({ copy: async () => {}, save: async () => false, openExternal() {} }),
      embeds: () => ({ View: () => null, capture: async () => undefined }),
    }
    let send!: Listener
    let host!: ReturnType<typeof useExtensionHost>
    let stopped = false
    const dispose = createRoot((dispose) => {
      createComponent(PlatformProvider, {
        value: { platform: "web", openExternal() {}, restart: async () => {}, notify: async () => {} },
        get children() {
          return createComponent(LanguageProvider, {
            locale: "en",
            get children() {
              return createComponent(DialogProvider, {
                get children() {
                  return createComponent(ExtensionHostProvider, {
                    definitions: [{ id: "builtin" }],
                    disabled: () => new Set<string>(),
                    apis,
                    whenMounted: () => () => {},
                    onPackage(listener) {
                      send = listener
                      return () => {
                        stopped = true
                      }
                    },
                    get children() {
                      host = useExtensionHost()
                      return null
                    },
                  })
                },
              })
            },
          })
        },
      })
      return dispose
    })
    cleanups.push(dispose)
    const view = () => {
      const action = host.list(Slot)[0]
      if (action?.at !== "session.composer.actions") throw new Error("Missing Composer")
      const [current, change] = createSignal(session)
      const element = document.createElement("div")
      let compose!: Compose
      // SAFETY: the synthetic Slot under test reads only `session`, `active`, and its own `capture` hook.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see SAFETY above
      const screen = { route: "session" } as unknown as SessionScreen
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- see SAFETY above
      const sourceSession = { target: session } as unknown as MountedSession
      const input: SlotMap["session.composer.actions"] & { capture(fn: Compose): void } = {
        screen,
        source: sourceSession,
        active: true,
        get session() {
          return current()
        },
        capture: (fn: Compose) => {
          compose = fn
        },
      }
      cleanups.push(render(() => action.render(input), element))
      return { change, element, compose }
    }
    return { host, send, view, session, server, calls, dispose, stopped: () => stopped }
  }

  test("only the private notification registers a real Slot, and only for its exact live target", async () => {
    const f = fixture()
    expect(f.host.list(Slot)).toHaveLength(0)
    expect(await f.send(target, entry(other.directory))).toBe(false)
    expect(await f.send(target, { ...entry(), id: "builtin" })).toBe(false)
    expect(await f.send(target, { ...entry(), profile: "../check.yaml" })).toBe(false)
    expect(await f.send(target, entry())).toBe(true)
    expect(f.host.items(Slot).map((item) => item.extension)).toEqual([entry().id])
    const view = f.view()
    expect(view.element.textContent).toBe("Synthetic tool")
    view.change({ ...f.session, server: { ...f.session.server, url: target.server + "/other" } })
    expect(view.element.textContent).toBe("")
    view.change({ ...f.session, server: { ...f.session.server, id: "unknown" } })
    expect(view.element.textContent).toBe("")
    view.change({ ...f.session, location: { directory: other.directory } })
    expect(view.element.textContent).toBe("")
    view.change(f.session)
    expect(view.element.textContent).toBe("Synthetic tool")
    const revoked = f.send(target)
    expect(f.host.list(Slot)).toHaveLength(0)
    expect(await revoked).toBe(true)
  })

  test("exact saved Profile handoff preserves the revision and rejects other sources or assets", async () => {
    const f = fixture()
    expect(await f.send(target, entry())).toBe(true)
    const { compose } = f.view()
    const request = {
      source: f.session,
      location: { directory: target.directory },
      asset: { kind: "profile", relativePath: entry().profile ?? "", revision: "r1" },
    } as const
    await compose(request)
    expect(f.calls[0]).toEqual({
      ...request,
      asset: {
        ...request.asset,
        relativePath: `.omnixa-package/demo.review/${entry().digest}/custom-profiles/team/check.yaml`,
      },
    })
    await expect(compose({ ...request, location: { directory: other.directory } })).rejects.toThrow()
    await expect(compose({ ...request, source: { ...f.session, location: undefined } })).rejects.toThrow()
    await expect(compose({ ...request, location: { ...request.location, workspaceID: "external" } })).rejects.toThrow()
    await expect(
      compose({ ...request, source: { ...f.session, server: { ...f.session.server, id: "unknown" } } }),
    ).rejects.toThrow()
    await expect(
      compose({ ...request, source: { ...f.session, server: { ...f.session.server, url: "http://other" } } }),
    ).rejects.toThrow()
    await expect(compose({ ...request, asset: { ...request.asset, kind: "agent" } })).rejects.toThrow()
    await expect(compose({ ...request, asset: { ...request.asset, relativePath: "wrong.yaml" } })).rejects.toThrow()
    await f.send(target)
    await expect(compose(request)).rejects.toThrow()
    expect(f.calls).toHaveLength(1)
  })

  test("concurrent same-release targets share one instance until the last withdrawal", async () => {
    const f = fixture()
    expect(await Promise.all([f.send(target, entry()), f.send(other, entry(other.directory))])).toEqual([true, true])
    expect(f.host.list(Slot)).toHaveLength(1)
    const view = f.view()
    const revoked = f.send(target)
    expect(view.element.textContent).toBe("")
    const asset = { kind: "profile", relativePath: entry().profile ?? "" } as const
    await expect(
      view.compose({ source: f.session, location: { directory: target.directory }, asset }),
    ).rejects.toThrow()
    expect(await revoked).toBe(true)
    expect(f.calls).toHaveLength(0)
    view.change({ ...f.session, location: { directory: other.directory } })
    expect(view.element.textContent).toBe("Synthetic tool")
    await expect(f.send(target, { ...entry(), digest: "b".repeat(64) })).rejects.toThrow("window_version_conflict:")
    expect(f.host.list(Slot)).toHaveLength(1)
    await f.send(other)
    expect(f.host.list(Slot)).toHaveLength(0)
  })

  test("duplicate enables reuse the registration and acknowledge only the latest pending request", async () => {
    const f = fixture()
    expect(await Promise.all([f.send(target, entry()), f.send(target, entry())])).toEqual([false, true])
    const action = f.host.list(Slot)[0]
    const context = f.host.context(entry().id)
    const again = f.send(target, entry())
    expect(f.host.context(entry().id)).toBe(context)
    expect(f.host.list(Slot)[0]).toBe(action)
    expect(await again).toBe(true)
    expect(f.host.context(entry().id)).toBe(context)
    const next = { ...target, instance: "instance-b" }
    expect(await f.send(next, entry())).toBe(true)
    expect(context?.signal.aborted).toBe(true)
    await f.send(target)
    expect(f.host.list(Slot)).toHaveLength(1)
    await f.send(next)
    expect(f.host.list(Slot)).toHaveLength(0)
  })

  test("a shared release cannot acknowledge another target after losing its Slot", async () => {
    const f = fixture()
    const withdrawn = `${source}; const register = exports.default; exports.default = ctx => {
      const remove = register(ctx)
      ctx.signal.addEventListener("withdraw", remove)
    }`
    expect(await f.send(target, { ...entry(), source: withdrawn })).toBe(true)
    const context = f.host.context(entry().id)
    context?.signal.dispatchEvent(new Event("withdraw"))
    expect(f.host.list(Slot)).toHaveLength(0)
    expect(await f.send(other, { ...entry(other.directory), source: withdrawn })).toBe(false)
    expect(context?.signal.aborted).toBe(true)
    expect(f.host.context(entry().id)).toBeUndefined()
  })

  test("replacement, revoke and window teardown invalidate even the first pending load", async () => {
    const f = fixture()
    const first = f.send(target, entry())
    const second = f.send(target, { ...entry(), digest: "b".repeat(64) })
    expect(await Promise.all([first, second])).toEqual([false, true])
    expect(f.host.list(Slot)).toHaveLength(1)
    const replacement = f.send(target, entry())
    expect(f.host.list(Slot)).toHaveLength(0)
    await f.send(target)
    expect(await replacement).toBe(false)
    const pending = f.send(target, entry())
    f.dispose()
    expect(f.stopped()).toBe(true)
    expect(await pending).toBe(false)
    expect(await f.send(target, entry())).toBe(false)
  })

  test("disposing the Host unsubscribes and unmounts an already mounted release", async () => {
    const f = fixture()
    expect(await f.send(target, entry())).toBe(true)
    const context = f.host.context(entry().id)
    f.dispose()
    expect(f.stopped()).toBe(true)
    expect(context?.signal.aborted).toBe(true)
    expect(f.host.context(entry().id)).toBeUndefined()
    expect(await f.send(target, entry())).toBe(false)
  })

  test("no acknowledgement for an unusable renderer or a setup that withdrew its Slot", async () => {
    const f = fixture()
    for (const invalid of [
      'require("unlisted"); exports.default = () => {}',
      "module.exports = {}",
      "exports.default = () => {}",
      `${source}; const register = exports.default; exports.default = ctx => register(ctx)()`,
    ]) {
      expect(await f.send(target, { ...entry(), source: invalid })).toBe(false)
      expect(f.host.list(Slot)).toHaveLength(0)
      expect(f.host.context(entry().id)).toBeUndefined()
    }
  })

  test("managed settings extension registers pluginOnly SettingsPage and Style and withdraws both on disable", async () => {
    const f = fixture()
    const settingsSource = `
      const { SettingsPage } = require("@omnixa/gui-extensions/sdk")
      exports.default = ctx => ctx.add(SettingsPage, {
        id: "demo-manage",
        title: "Demo Manage",
        pluginOnly: false,
        render(input) {
          return "dir:" + (input.directory || "")
        }
      })
    `
    const managedEntry = Schema.decodeUnknownSync(LocalPackage.Window)({
      id: "demo.settings",
      version: "1.0.0",
      digest: "d".repeat(64),
      location: {
        directory: target.directory,
        project: { id: "project-a", directory: target.directory, canonical: target.directory },
      },
      source: settingsSource,
      style: ".demo-manage { color: var(--text-strong); }",
      imports: ["@omnixa/gui-extensions/sdk"],
      capabilities: ["window.settings", "window.style", "server.rpc"],
      serverID: "demo.settings.server",
      management: { page: "demo-manage", rpc: "demo.settings.rpc" },
      activationGeneration: "act_gen_1",
    })

    expect(await f.send(target, managedEntry)).toBe(true)
    const pages = f.host.list(SettingsPage)
    const styles = f.host.list(Style)
    expect(pages).toHaveLength(1)
    expect(pages[0]?.pluginOnly).toBe(true)
    expect(pages[0]?.id).toBe("demo-manage")
    expect(styles).toEqual([".demo-manage { color: var(--text-strong); }"])

    expect(await f.send(target)).toBe(true)
    expect(f.host.list(SettingsPage)).toHaveLength(0)
    expect(f.host.list(Style)).toHaveLength(0)
  })

  test("same package version shares one window mount across two projects with distinct activation generations and routes RPC per target", async () => {
    const rpcCalls: Array<{ directory?: string; managed?: unknown }> = []
    const f = fixture(async (input) => {
      rpcCalls.push({ directory: input.location?.directory, managed: input.managed })
      return { output: { ok: true } }
    })
    const settingsSource = `
      const { SettingsPage } = require("@omnixa/gui-extensions/sdk")
      exports.default = ctx => {
        ctx.add(SettingsPage, {
          id: "pool-manage",
          title: "Pool Manage",
          render(input) {
            void ctx.package.rpc.call("demo.pool.rpc", "ping", {}, input)
            return input.directory || ""
          }
        })
      }
    `
    const makePoolEntry = (directory: string, activationGeneration: string) =>
      Schema.decodeUnknownSync(LocalPackage.Window)({
        id: "demo.pool",
        version: "1.0.0",
        digest: "e".repeat(64),
        location: {
          directory,
          project: { id: `proj-${directory}`, directory, canonical: directory },
        },
        source: settingsSource,
        imports: ["@omnixa/gui-extensions/sdk"],
        capabilities: ["window.settings", "server.rpc"],
        serverID: "demo.pool.server",
        management: { page: "pool-manage", rpc: "demo.pool.rpc" },
        activationGeneration,
      })

    expect(await f.send(target, makePoolEntry(target.directory, "act_alpha_1"), "demo.pool")).toBe(true)
    expect(await f.send(other, makePoolEntry(other.directory, "act_beta_1"), "demo.pool")).toBe(true)
    expect(f.host.list(SettingsPage)).toHaveLength(1)

    const page = f.host.list(SettingsPage)[0]
    page.render({ server: target.server, directory: target.directory })
    page.render({ server: other.server, directory: other.directory })
    await Promise.resolve()

    expect(rpcCalls).toEqual([
      {
        directory: target.directory,
        managed: {
          packageID: "demo.pool",
          digest: "e".repeat(64),
          pluginID: "demo.pool.server",
          activationGeneration: "act_alpha_1",
        },
      },
      {
        directory: other.directory,
        managed: {
          packageID: "demo.pool",
          digest: "e".repeat(64),
          pluginID: "demo.pool.server",
          activationGeneration: "act_beta_1",
        },
      },
    ])

    // Same-version restart on alpha updates alpha's guard without dropping beta.
    expect(await f.send(target, makePoolEntry(target.directory, "act_alpha_2"), "demo.pool")).toBe(true)
    rpcCalls.length = 0
    page.render({ server: target.server, directory: target.directory })
    page.render({ server: other.server, directory: other.directory })
    await Promise.resolve()
    expect(rpcCalls[0]?.managed).toMatchObject({ activationGeneration: "act_alpha_2" })
    expect(rpcCalls[1]?.managed).toMatchObject({ activationGeneration: "act_beta_1" })

    // Coexisting second plugin on target must not unmount demo.pool.
    const secondEntry = Schema.decodeUnknownSync(LocalPackage.Window)({
      id: "demo.second",
      version: "1.0.0",
      digest: "f".repeat(64),
      location: {
        directory: target.directory,
        project: { id: "proj-alpha", directory: target.directory, canonical: target.directory },
      },
      source: `
        const { SettingsPage } = require("@omnixa/gui-extensions/sdk")
        exports.default = ctx => ctx.add(SettingsPage, { id: "second-manage", title: "Second", render: () => "second" })
      `,
      imports: ["@omnixa/gui-extensions/sdk"],
      capabilities: ["window.settings"],
      management: { page: "second-manage", rpc: "demo.second.rpc" },
    })
    expect(await f.send(target, secondEntry, "demo.second")).toBe(true)
    expect(
      f.host
        .items(SettingsPage)
        .map((item) => item.extension)
        .toSorted(),
    ).toEqual(["demo.pool", "demo.second"])

    // Withdrawing only demo.pool on target keeps demo.second on target and demo.pool on other.
    expect(await f.send(target, undefined, "demo.pool")).toBe(true)
    expect(
      f.host
        .items(SettingsPage)
        .map((item) => item.extension)
        .toSorted(),
    ).toEqual(["demo.pool", "demo.second"])
    expect(await f.send(other, undefined, "demo.pool")).toBe(true)
    expect(f.host.items(SettingsPage).map((item) => item.extension)).toEqual(["demo.second"])
  })
  test("P1-C: different versions across two projects report explicit conflict, keep A on cancel, switch THIS window on confirm, and recover on switch failure", async () => {
    const f = fixture()
    const other = { ...target, directory: "/approved/b" }
    const makeEntry = (directory: string, version: string, digest: string, source: string, replaceWindow?: boolean) =>
      Schema.decodeUnknownSync(LocalPackage.Window)({
        id: "demo.pool",
        version,
        digest,
        location: {
          directory,
          project: { id: `proj-${directory}`, directory, canonical: directory },
        },
        source,
        imports: ["@omnixa/gui-extensions/sdk"],
        capabilities: ["window.settings"],
        ...(replaceWindow ? { replaceWindow: true } : {}),
      })
    const srcV1 = `
      const { SettingsPage } = require("@omnixa/gui-extensions/sdk")
      exports.default = ctx => ctx.add(SettingsPage, { id: "pool-page", title: "V1", render: () => "v1" })
    `
    const srcV2 = `
      const { SettingsPage } = require("@omnixa/gui-extensions/sdk")
      exports.default = ctx => ctx.add(SettingsPage, { id: "pool-page", title: "V2", render: () => "v2" })
    `
    const srcBroken = `
      exports.default = () => { throw new Error("v3_mount_failed") }
    `

    expect(await f.send(target, makeEntry(target.directory, "1.0.0", "a".repeat(64), srcV1), "demo.pool")).toBe(true)
    expect(f.host.list(SettingsPage).map((p) => p.title)).toEqual(["V1"])

    // Without explicit replaceWindow, Project B's v2.0.0 throws structured conflict and keeps Project A's V1 mounted!
    await expect(
      f.send(other, makeEntry(other.directory, "2.0.0", "b".repeat(64), srcV2), "demo.pool"),
    ).rejects.toThrow("window_version_conflict:1.0.0:2.0.0")
    expect(f.host.list(SettingsPage).map((p) => p.title)).toEqual(["V1"])

    // Explicit replaceWindow switches THIS window from V1 to V2 for Project B.
    expect(await f.send(other, makeEntry(other.directory, "2.0.0", "b".repeat(64), srcV2, true), "demo.pool")).toBe(
      true,
    )
    expect(f.host.list(SettingsPage).map((p) => p.title)).toEqual(["V2"])

    // Failed explicit switch to broken V3 cleans up and allows recovery back to V1!
    expect(
      await f.send(target, makeEntry(target.directory, "3.0.0", "c".repeat(64), srcBroken, true), "demo.pool"),
    ).toBe(false)
    expect(f.host.list(SettingsPage)).toEqual([])
    expect(await f.send(target, makeEntry(target.directory, "1.0.0", "a".repeat(64), srcV1), "demo.pool")).toBe(true)
    expect(f.host.list(SettingsPage).map((p) => p.title)).toEqual(["V1"])
  })
}
