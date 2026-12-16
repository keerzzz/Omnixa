import {
  Command,
  createKeyed,
  Panel,
  SettingsPage,
  Slot,
  Style,
  type Context,
  type Definition,
  type SessionTargetRef,
} from "@omnixa/gui-extensions/sdk"
import type { Bridge } from "@omnixa/gui-extensions/sdk/bridge"
import type { RpcCallInput } from "@omnixa/client"
import type { LocalPackage } from "@omnixa/schema/local-package"
import { Predicate, Schema } from "effect"
import { createSignal, Show } from "solid-js"

type Renderer = LocalPackage.Window
type Compose = Context["sessions"]["compose"]
type Release = { entry: Renderer; ready: Promise<boolean> }
type Binding = { target: LocalPackage.Target; release: Release; entry: Renderer }

const composerDefaultImports = [
  "@omnixa/gui-extensions/sdk",
  "solid-js",
  "solid-js/web",
  "@omnixa/ui/button",
  "@omnixa/ui/toast",
  "@omnixa/util/error",
] as const

/** One registration per GUI id. Only a private enable receipt can add a target to it. */
export function subscribeManagedWindow(
  subscribe: NonNullable<Bridge["manager"]["onPackage"]>,
  host: {
    reserved(id: string): boolean
    mount(definition: Definition): Promise<boolean>
    unmount(id: string): void
    mounted(id: string, entry: LocalPackage.Window): boolean
  },
) {
  const [bindings, setBindings] = createSignal<readonly Binding[]>([])
  let disposed = false
  const live = (release: Release) => bindings().some((binding) => binding.release === release)
  const remove = (binding: Binding) => {
    setBindings((all) => all.filter((other) => other !== binding))
    if (!live(binding.release)) host.unmount(binding.release.entry.id)
  }

  const stop = subscribe(async (target, entry, packageID) => {
    if (disposed) return false
    // A late revoke from a previous connection cannot withdraw its replacement.
    if (!entry) {
      const matching = bindings().filter(
        (item) =>
          item.target.server === target.server &&
          item.target.directory === target.directory &&
          item.target.instance === target.instance &&
          (packageID === undefined || item.release.entry.id === packageID),
      )
      matching.forEach(remove)
      return true
    }
    const previous = bindings().find(
      (item) =>
        item.target.server === target.server &&
        item.target.directory === target.directory &&
        item.release.entry.id === entry.id,
    )
    const valid = target.directory === entry.location.directory && !host.reserved(entry.id) && validPaths(entry)
    const repeat =
      valid &&
      previous?.target.instance === target.instance &&
      sameRelease(previous.release.entry, entry) &&
      previous.entry.activationGeneration === entry.activationGeneration
    if (previous && !repeat) remove(previous)
    if (!valid) return false

    const shared = bindings().find((item) => item.release.entry.id === entry.id)?.release
    if (shared && !sameRelease(shared.entry, entry)) {
      if (!entry.replaceWindow) {
        throw new Error(`window_version_conflict:${shared.entry.version}:${entry.version}`)
      }
      bindings()
        .filter((item) => item.release === shared)
        .forEach(remove)
    }

    // A fresh binding invalidates the previous acknowledgement, even when sharing its pending load.
    const activeShared = shared && sameRelease(shared.entry, entry) ? shared : undefined
    const release: Release = activeShared ?? {
      entry,
      ready: Promise.resolve()
        .then(() => load(entry))
        .catch(() => false),
    }
    const binding: Binding = { target: repeat ? previous.target : target, release, entry }
    setBindings((all) => [...all.filter((item) => item !== previous), binding])
    const loaded = await release.ready
    if (!bindings().includes(binding)) return false
    if (loaded && host.mounted(entry.id, entry)) return true
    // A setup failure or withdrawal of the only contribution invalidates the registration for every target.
    bindings()
      .filter((item) => item.release === release)
      .forEach(remove)
    return false

    async function load(renderer: Renderer) {
      const current = () => !disposed && live(release)
      if (!current()) return false
      const definition = await loadRenderer(
        renderer,
        current,
        (session) => {
          const location = session.location
          if (!location || location.workspaceID !== undefined) return undefined
          return bindings().find(
            (item) =>
              item.release === release &&
              item.target.server === session.server.url &&
              item.target.directory === location.directory,
          )
        },
        () => bindings().filter((item) => item.release === release),
      )
      return !!definition && current() && host.mount(definition)
    }
  })

  return () => {
    disposed = true
    stop()
    bindings().forEach(remove)
  }
}

function sameRelease(a: Renderer, b: Renderer) {
  return (
    a.id === b.id &&
    a.digest === b.digest &&
    a.version === b.version &&
    a.profile === b.profile &&
    a.style === b.style &&
    a.source === b.source
  )
}

function validPaths(entry: Renderer) {
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(entry.id)) return false
  if (entry.profile === undefined) return true
  return (
    !/[\\:\u0000-\u001f]/.test(entry.profile) &&
    entry.profile.split("/").every((part) => part && part !== "." && part !== "..")
  )
}

const inlineCatalog = Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.String))

async function resolveAllowedModules(declared: readonly string[]) {
  const allowed = new Set(declared)
  const modules = new Map<string, object>()
  const loaders: ReadonlyArray<readonly [string, () => Promise<object>]> = [
    ["@omnixa/gui-extensions/sdk", async () => ({ Slot, SettingsPage, Style, Panel, Command, createKeyed })],
    ["solid-js", () => import("solid-js")],
    ["solid-js/web", () => import("solid-js/web")],
    ["solid-js/store", () => import("solid-js/store")],
    ["effect", () => import("effect")],
    ["@omnixa/ui/button", () => import("@omnixa/ui/button").then(({ Button }) => ({ Button }))],
    ["@omnixa/ui/dialog", () => import("@omnixa/ui/dialog").then(({ Dialog }) => ({ Dialog }))],
    ["@omnixa/ui/icon", () => import("@omnixa/ui/icon").then(({ Icon }) => ({ Icon }))],
    ["@omnixa/ui/select", () => import("@omnixa/ui/select").then(({ Select }) => ({ Select }))],
    ["@omnixa/ui/switch", () => import("@omnixa/ui/switch").then(({ Switch }) => ({ Switch }))],
    ["@omnixa/ui/tabs", () => import("@omnixa/ui/tabs").then(({ Tabs }) => ({ Tabs }))],
    ["@omnixa/ui/text-field", () => import("@omnixa/ui/text-field").then(({ TextField }) => ({ TextField }))],
    ["@omnixa/ui/toast", () => import("@omnixa/ui/toast").then(({ showToast }) => ({ showToast }))],
    ["@omnixa/util/error", () => import("@omnixa/util/error").then(({ errorMessage }) => ({ errorMessage }))],
  ]
  await Promise.all(
    loaders.map(async ([name, loadModule]) => {
      if (!allowed.has(name)) return
      modules.set(name, await loadModule())
    }),
  )
  return modules
}

/** Like installed main modules, reviewed renderer bundles share the host's modules. This is not a sandbox. */
async function loadRenderer(
  entry: Renderer,
  current: () => boolean,
  match: (session: SessionTargetRef) => Binding | undefined,
  activeBindings: () => readonly Binding[],
): Promise<Definition | undefined> {
  const declaredImports = entry.imports ?? composerDefaultImports
  const modules = await resolveAllowedModules(declaredImports)
  if (!current()) return undefined

  const module = { exports: {} as { default?: unknown; i18n?: unknown } }
  new Function("require", "module", "exports", entry.source)(
    (name: string) => {
      const value = modules.get(name)
      if (!value) throw new Error(`Unsupported renderer import: ${name}`)
      return value
    },
    module,
    module.exports,
  )
  const setup = module.exports.default
  if (!Predicate.isFunction(setup)) return undefined
  const catalog = module.exports.i18n
  const capabilities = new Set(entry.capabilities ?? ["window.session.composer.actions", "window.session.compose"])
  const composerOnly = capabilities.has("window.session.compose")

  return {
    id: entry.id,
    i18n: catalog === undefined ? undefined : { en: {}, ...Schema.decodeUnknownSync(inlineCatalog)(catalog) },
    renderer: async () => ({
      default(context: Context) {
        const targetFor = (session: SessionTargetRef) => {
          const binding = match(session)
          if (binding && context.servers.get(session.server.id)?.url === binding.target.server) return binding.target
          return undefined
        }
        const compose: Compose = async (input) => {
          const target = targetFor(input.source)
          if (
            !target ||
            !entry.profile ||
            context.signal.aborted ||
            input.location.directory !== target.directory ||
            input.location.workspaceID !== undefined ||
            input.asset.kind !== "profile" ||
            input.asset.relativePath !== entry.profile
          )
            throw new Error(context.t("session.composition.unavailable"))
          return context.sessions.compose({
            ...input,
            asset: {
              ...input.asset,
              relativePath: `.omnixa-package/${entry.id}/${entry.digest}/custom-profiles/${entry.profile}`,
            },
          })
        }

        if (entry.style && capabilities.has("window.style")) {
          context.add(Style, entry.style)
        }

        let currentPageTarget: { server?: string; directory?: string } | undefined

        const managedGuardFor = (bound: Binding) =>
          bound.entry.activationGeneration !== undefined
            ? {
                packageID: bound.entry.id,
                digest: bound.entry.digest,
                ...(bound.entry.serverID ? { pluginID: bound.entry.serverID } : {}),
                activationGeneration: bound.entry.activationGeneration,
              }
            : undefined

        const resolveBinding = (serverUrl?: string, directory?: string): Binding | undefined => {
          const candidates = activeBindings().filter(
            (item) =>
              (serverUrl === undefined || item.target.server === serverUrl) &&
              (directory === undefined || item.target.directory === directory),
          )
          if (candidates.length === 1) return candidates[0]
          if (directory === undefined && currentPageTarget) {
            const scoped = candidates.find(
              (item) =>
                (currentPageTarget?.server === undefined || item.target.server === currentPageTarget.server) &&
                (currentPageTarget?.directory === undefined || item.target.directory === currentPageTarget.directory),
            )
            if (scoped) return scoped
          }
          return undefined
        }

        const scopedServer = (key: string) => {
          if (context.signal.aborted || !current()) return undefined
          const boundList = activeBindings()
          const serverID =
            context.servers.list().find((id) => id === key || context.servers.get(id)?.url === key) ?? undefined
          const server = serverID ? context.servers.get(serverID) : undefined
          if (!server || !boundList.some((item) => item.target.server === server.url)) return undefined
          return {
            id: server.id,
            name: server.name,
            url: server.url,
            local: server.local,
            builtin: server.builtin,
            connected: server.connected,
            compatible: server.compatible,
            attempt: server.attempt,
            client: {
              event: {
                subscribe: (...args: Parameters<typeof server.client.event.subscribe>) =>
                  server.client.event.subscribe(...args),
              },
              rpc: {
                call: async (input: RpcCallInput) => {
                  if (context.signal.aborted || !current()) throw new Error("Package context is no longer active")
                  const dir = input.location?.directory
                  const bound = resolveBinding(server.url, dir)
                  if (!bound) throw new Error("Target is no longer bound to this package")
                  const guard = managedGuardFor(bound)
                  const reply = await server.client.rpc.call({
                    ...input,
                    location: { directory: bound.target.directory },
                    ...(guard ? { managed: guard } : {}),
                  })
                  if (context.signal.aborted || !current() || !activeBindings().includes(bound))
                    throw new Error("Package target changed during RPC call")
                  return reply
                },
              },
            },
          }
        }

        const guardedRpcCall = async (
          rpcID: string,
          method: string,
          input?: RpcCallInput["input"],
          target?: { server?: string; directory?: string },
        ) => {
          const bound = resolveBinding(target?.server, target?.directory)
          if (!bound) throw new Error("No active target bound to this package")
          const server = scopedServer(bound.target.server)
          if (!server) throw new Error("Target server unavailable")
          const response = await server.client.rpc.call({
            rpcID,
            method,
            location: { directory: bound.target.directory },
            ...(input !== undefined ? { input } : {}),
          })
          return response.output
        }

        const scopedSystem =
          capabilities.has("server.network.loopback") || capabilities.has("server.network.external")
            ? {
                copy: (text: string) => context.system.copy(text),
                openExternal: (url: string) => {
                  const parsed = new URL(url)
                  const loopback =
                    parsed.protocol === "http:" &&
                    (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "[::1]")
                  if (!loopback && !capabilities.has("server.network.external")) {
                    throw new Error("External link opening is not permitted for loopback-only package")
                  }
                  return context.system.openExternal(url)
                },
              }
            : undefined

        let composerSlotAdded = false
        const add = (registry: unknown, item: unknown) => {
          if (registry === Slot) {
            if (
              !capabilities.has("window.session.composer.actions") ||
              (composerOnly && composerSlotAdded) ||
              !Predicate.hasProperty(item, "at") ||
              item.at !== "session.composer.actions" ||
              !Predicate.hasProperty(item, "render") ||
              !Predicate.isFunction(item.render)
            )
              throw new Error("Expected one Composer action")
            composerSlotAdded = true
            const renderSlot = item.render
            const order =
              Predicate.hasProperty(item, "order") && Predicate.isNumber(item.order) ? item.order : undefined
            return context.add(Slot, {
              at: "session.composer.actions",
              order,
              render(input) {
                return Show({
                  keyed: true,
                  get when() {
                    return targetFor(input.session)
                  },
                  children: (_target: LocalPackage.Target) => renderSlot.call(item, input),
                })
              },
            })
          }
          if (registry === SettingsPage && !composerOnly && capabilities.has("window.settings")) {
            if (
              !Predicate.hasProperty(item, "id") ||
              !Predicate.isString(item.id) ||
              !Predicate.hasProperty(item, "render") ||
              !Predicate.isFunction(item.render)
            )
              throw new Error("Invalid SettingsPage contribution")
            const title =
              Predicate.hasProperty(item, "title") && Predicate.isString(item.title)
                ? item.title
                : Predicate.hasProperty(item, "label") && Predicate.isString(item.label)
                  ? item.label
                  : item.id
            const renderPage = item.render
            // Managed third-party settings pages are always pluginOnly so they never leak into ordinary settings tabs.
            return context.add(SettingsPage, {
              id: item.id,
              title,
              pluginOnly: true,
              render(input) {
                currentPageTarget = {
                  ...(Predicate.hasProperty(input, "server") && Predicate.isString(input.server)
                    ? { server: input.server }
                    : {}),
                  ...(Predicate.hasProperty(input, "directory") && Predicate.isString(input.directory)
                    ? { directory: input.directory }
                    : {}),
                }
                return renderPage.call(item, input)
              },
            })
          }
          if (registry === Style && !composerOnly && capabilities.has("window.style")) {
            if (!Predicate.isString(item)) {
              throw new Error("Invalid Style contribution")
            }
            return context.add(Style, item)
          }
          if (registry === Panel && !composerOnly && capabilities.has("window.panel")) {
            return context.add(Panel, item)
          }
          if (registry === Command && !composerOnly && capabilities.has("window.command")) {
            return context.add(Command, item)
          }
          throw new Error("Unsupported managed contribution")
        }

        return setup({
          id: context.id,
          signal: context.signal,
          t: (...args: Parameters<Context["t"]>) => context.t(...args),
          add,
          ...(capabilities.has("window.session.compose") ? { sessions: { compose } } : {}),
          ...(capabilities.has("window.settings") ? { dialogs: context.dialogs } : {}),
          ...(scopedSystem ? { system: scopedSystem } : {}),
          ...(capabilities.has("server.rpc")
            ? {
                servers: {
                  list: () =>
                    context.servers
                      .list()
                      .filter((id) =>
                        activeBindings().some((item) => item.target.server === context.servers.get(id)?.url),
                      ),
                  get: scopedServer,
                },
                package: {
                  id: entry.id,
                  version: entry.version,
                  digest: entry.digest,
                  activationGeneration: (target?: { server?: string; directory?: string }) =>
                    resolveBinding(target?.server, target?.directory)?.entry.activationGeneration,
                  rpc: { call: guardedRpcCall },
                },
              }
            : {}),
        })
      },
    }),
  }
}
