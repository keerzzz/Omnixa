import type { Types } from "effect"
import { randomUUID } from "node:crypto"
import { isDeepStrictEqual } from "node:util"
import { GuiExtension } from "@omnixa/schema/gui-extension"
import type { LocalPackage } from "@omnixa/schema/local-package"
import type { PackageStore } from "@omnixa/plugin/package-store"
import type { PackageDatabase, PrepareInput } from "@omnixa/plugin/package-database"
import {
  storagePartBytes,
  type LifecycleSession,
  type StorageItem,
  type StoragePreview,
  type StorageSubject,
} from "@omnixa/plugin/package-lifecycle"
import { legacyStorage } from "../../shared/legacy-storage"
import { readLegacyStorage } from "./legacy-storage"

interface Connection {
  server: string
  instance: string
  approvedDigest?: string
  approvedDigests?: readonly string[]
  lifecycle?: boolean
}

function approvedList(channel?: Connection) {
  if (!channel) return undefined
  const items = [...(channel.approvedDigest ? [channel.approvedDigest] : []), ...(channel.approvedDigests ?? [])]

  return items.length ? items : undefined
}

interface Caller {
  window: number
  port: number
}

interface Options {
  store: PackageStore
  database?: PackageDatabase
  /** Host-only session identity; never included in renderer connection data. */
  authority?: () => object | undefined
  storage?: {
    control: LifecycleSession["control"]
    importDigests?: readonly string[]
    pick?: () => Promise<string | undefined>
    confirm: (preview: StoragePreview, directory?: string) => Promise<boolean>
  }
  /** Only the signed main build can provide this. The renderer cannot select an execution mode. */
  isolated?: boolean
  preview: (source: Uint8Array) => Promise<GuiExtension.Preview>
  current: () => Connection | undefined
  caller: () => Caller
  confirm: (command: LocalPackage.Command, release: LocalPackage.Release) => Promise<boolean>
  revoke?: (instance: string, directory: string, packageID?: string, digest?: string) => void
  request: (input: LocalPackage.Request, capabilities?: readonly string[]) => Promise<LocalPackage.Inventory>
  attempts?: Map<string, ActiveAttempt>
}

export interface WindowConfirmationInput extends Connection {
  directory: string
  location: LocalPackage.Command["location"]
  id: string
  version: string
  digest: string
  operation: string
  attempt?: string
  serverID?: string
  activationGeneration?: string
  ok: boolean
  error?: string
}

export interface ActiveAttempt {
  attempt: string
  operation: string
  id: string
  version: string
  digest: string
  instance: string
  server: string
  directory: string
  location: LocalPackage.Command["location"]
  window: number
  port: number
  hasServer: boolean
  expectsServerSide: boolean
  serverID?: string
  activationGeneration?: string
  requiresPendingFinish: boolean
}

function expectsServerSideActive(capabilities: readonly string[]) {
  return capabilities.some(
    (cap) => cap.startsWith("server.") || cap.startsWith("asset.") || cap === "window.session.compose",
  )
}

function isBackendReady(
  inventory: LocalPackage.Inventory,
  capabilities: readonly string[],
  id: string,
  digest: string,
) {
  const hasServer = capabilities.some((cap) => cap.startsWith("server."))

  if (expectsServerSideActive(capabilities) && !inventory.active?.includes(digest)) return false

  if (!hasServer) return true

  return Boolean(
    inventory.serverPackages?.some(
      (item) =>
        item.id === id && item.digest === digest && item.status === "active" && Boolean(item.activationGeneration),
    ),
  )
}

export class PackageRefusal extends Error {
  constructor() {
    super("refused")
  }
}

/** Reads never resume a write. After interruption a fresh confirmation can complete just the missing side. */
export function createPackageManager(options: Options) {
  const store = options.store
  const attempts = options.attempts ?? new Map<string, ActiveAttempt>()

  const attemptKeyOf = (instance: string, directory: string, id: string, window: number) =>
    JSON.stringify([instance, directory, id, window])

  const invalidateAttempts = (instance: string, directory: string, id: string) => {
    attempts.forEach((item, key) => {
      if (item.instance === instance && item.directory === directory && item.id === id) attempts.delete(key)
    })
  }

  const bind = (input: LocalPackage.Target) => {
    const caller = options.caller()
    const authority = options.authority?.()
    const approved = approvedList(options.current())

    const check = () => {
      const channel = options.current()

      if (
        !channel ||
        channel.instance !== input.instance ||
        !isDeepStrictEqual(approvedList(channel), approved) ||
        channel.server !== input.server ||
        (options.authority && (!authority || options.authority() !== authority)) ||
        !isDeepStrictEqual(caller, options.caller())
      )
        throw new Error("connectionChanged")
    }

    check()

    const read = async (command?: LocalPackage.Command, bytes?: Uint8Array, capabilities?: readonly string[]) => {
      check()

      const result = await options.request(
        {
          instance: input.instance,
          directory: input.directory,
          command,
          source: bytes && Buffer.from(bytes).toString("base64"),
        },
        capabilities,
      )

      check()

      if (
        result.instance !== input.instance ||
        result.location.directory !== input.directory ||
        (command && !isDeepStrictEqual(result.location, command.location))
      )
        throw new Error("wrongTarget")

      return { ...result, desktop: store.list(result.location), pending: store.pending(result.location) }
    }

    return { caller, approved, check, read }
  }

  const storageList = async (input: LocalPackage.Target) => {
    if (!options.storage || !options.database || !options.authority) throw new Error("unavailable")
    const bound = bind(input)
    const current = await bound.read()

    if (!options.database.policy.valid(current.location)) throw new Error("wrongTarget")
    const items: StorageItem[] = []

    for (;;) {
      bound.check()

      const result = await options.storage.control({
        action: "storageList",
        target: current.location,
        offset: items.length,
      })

      bound.check()

      if (result.action !== "storageList" || (result.more && !result.items.length)) throw new Error("connectionChanged")
      items.push(...result.items)

      if (!result.more) return items
    }
  }

  const changeStorage = async (input: LocalPackage.Target & { subject: StorageSubject }) => {
    const database = options.database

    if (!options.storage || !database || !options.authority) throw new Error("unavailable")
    const bound = bind(input)
    const subject = input.subject
    const inventory = await bound.read()
    const target = inventory.location
    const before = inventory.packages.find((row) => row.selected.id === subject.id)

    const destination =
      subject.kind === "migrate"
        ? [before?.selected, before?.candidate, before?.recovery].find((item) => item?.digest === subject.toDigest)
        : undefined

    const release = subject.kind === "import" ? before?.selected : destination
    const approval = release && database.storageAuthorization(target, release)

    if (subject.kind === "migrate" && (!approval || subject.digest === subject.toDigest))
      throw new Error("notAuthorized")

    if (
      subject.kind === "import" &&
      (!options.isolated ||
        !options.storage.pick ||
        !options.storage.importDigests?.includes(subject.digest) ||
        !approval ||
        before?.enabled ||
        subject.id !== legacyStorage.id ||
        release?.digest !== subject.digest)
    )
      throw new Error("notAuthorized")

    const unchanged = () => {
      bound.check()

      if (!database.policy.valid(target)) throw new Error("wrongTarget")

      return (
        !store.pending(target).some((row) => row.id === subject.id) &&
        isDeepStrictEqual(
          before,
          store.list(target).find((row) => row.selected.id === subject.id),
        ) &&
        (!release || database.storageAuthorization(target, release) === approval)
      )
    }

    if (!unchanged()) return "content_changed" as const
    const directory = subject.kind === "import" ? await options.storage.pick?.() : undefined

    if (!unchanged()) return "content_changed" as const
    const source = directory ? readLegacyStorage(directory, target) : undefined

    const review =
      subject.kind === "import"
        ? source && {
            action: "storageImport" as const,
            target,
            ...bound.caller,
            id: subject.id,
            digest: subject.digest,
            key: source.key,
            serverID: source.serverID,
            bytes: source.data.length,
            snapshotDigest: source.snapshotDigest,
          }
        : { action: "storagePreview" as const, target, subject, ...bound.caller }

    if (!review) return "canceled" as const
    const reply = await options.storage.control(review)

    if (!unchanged()) return "content_changed" as const

    if (reply.action !== review.action) throw new Error("connectionChanged")
    const preview = reply.preview

    if (
      !isDeepStrictEqual(preview.target, target) ||
      preview.id !== subject.id ||
      preview.digest !== subject.digest ||
      Boolean(preview.importing) !== Boolean(source) ||
      (source &&
        (preview.serverID !== source.serverID ||
          preview.version !== release?.version ||
          preview.keyCount !== 1 ||
          preview.totalBytes !== source.data.length + Buffer.byteLength(source.key) ||
          preview.snapshotDigest !== source.snapshotDigest)) ||
      preview.destination?.digest !== destination?.digest ||
      preview.destination?.version !== destination?.version
    )
      throw new Error("wrongTarget")
    const accepted = await options.storage.confirm(preview, directory)

    if (!unchanged()) return "content_changed" as const

    if (!accepted) return "canceled" as const
    const confirmed = Date.now()
    const fresh = await bound.read()

    if (
      !unchanged() ||
      !isDeepStrictEqual(fresh.location, target) ||
      !isDeepStrictEqual(
        fresh.packages.find((row) => row.selected.id === subject.id),
        before,
      )
    )
      return "content_changed" as const

    if (source && directory) {
      if (!isDeepStrictEqual(readLegacyStorage(directory, target), source)) return "content_changed" as const

      for (let offset = 0; offset < source.data.length; offset += storagePartBytes) {
        const part = source.data.subarray(offset, offset + storagePartBytes)

        const result = await options.storage.control({
          action: "storagePart",
          ticket: reply.ticket,
          offset,
          data: part.toString("base64"),
          ...bound.caller,
        })

        if (!unchanged() || result.action !== "storagePart" || result.offset !== offset + part.length)
          return "content_changed" as const
      }
    }

    const operation = randomUUID()

    const result = await options.storage.control({
      action: "storageCommit",
      ticket: reply.ticket,
      operation,
      confirmed,
      ...bound.caller,
    })

    bound.check()

    if (result.action !== "storageCommit" || result.operation !== operation) throw new Error("connectionChanged")

    return result.outcome
  }

  const run = async (
    input: LocalPackage.Action & Connection & { directory: string },
  ): Promise<LocalPackage.Receipt> => {
    const { caller, approved, check, read } = bind(input)
    const bytes = input.action !== "list" && input.source ? new Uint8Array(input.source) : undefined
    const result = await read()

    if (input.action === "list") return result
    const location = result.location
    const desktop = result.desktop.find((row) => row.selected.id === input.id)
    const server = result.packages.find((row) => row.selected.id === input.id)
    const pending = result.pending.find((row) => row.id === input.id)
    const resumingInstall = pending?.action === "install" && input.action === "install"

    if (resumingInstall && input.origin && !isDeepStrictEqual(pending.origin, input.origin))
      throw new Error("unfinished")
    const origin = resumingInstall ? pending.origin : input.origin

    const withdrawing =
      pending &&
      (((pending.action === "enable" || pending.action === "switch" || pending.action === "restore") &&
        input.action === "disable") ||
        (pending.action === "install" && !pending.before && input.action === "remove"))

    const restoringPendingSwitch =
      pending?.action === "switch" &&
      input.action === "restore" &&
      pending.before?.selected.digest === input.digest &&
      pending.before?.selected.version === input.version

    if (
      pending &&
      !restoringPendingSwitch &&
      ((!withdrawing && pending.action !== input.action) ||
        pending.digest !== input.digest ||
        pending.version !== input.version)
    )
      throw new Error("unfinished")

    if (!isDeepStrictEqual(server, desktop) && (!pending || !isDeepStrictEqual(pending.before, server ?? null)))
      throw new Error("outOfSync")
    const remoteDiffers = !isDeepStrictEqual(server, desktop)

    const disablingPriorEnabled = Boolean(
      withdrawing &&
        remoteDiffers &&
        (pending?.action === "switch" || pending?.action === "restore") &&
        input.action === "disable" &&
        pending.before?.enabled,
    )

    const effectiveDigest = disablingPriorEnabled && pending?.before ? pending.before.selected.digest : input.digest
    const effectiveVersion = disablingPriorEnabled && pending?.before ? pending.before.selected.version : input.version

    const intentBase: Omit<LocalPackage.Command, "origin"> = {
      action: input.action,
      id: input.id,
      version: effectiveVersion,
      digest: effectiveDigest,
      operation: randomUUID(),
      confirmed: 0,
      ...caller,
      location,
      before: server ?? null,
      phase: "backend",
    }

    const intent: LocalPackage.Command = origin ? { ...intentBase, origin } : intentBase

    const preview =
      input.action === "install" && (!pending || bytes)
        ? await (async () => {
            if (!bytes) throw new Error("invalidArchive")
            const preview = await options.preview(bytes)
            check()

            if (preview.contentDigest !== input.digest) throw new Error("contentChanged")

            const eligible = options.database
              ? preview.manifest.schema === "omnixa.local-package/1" &&
                !preview.installedVersion &&
                ((preview.issues?.length === 0 && Boolean(GuiExtension.documentKind(preview.manifest))) ||
                  (preview.issues?.length === 1 &&
                    preview.issues[0] === "executable" &&
                    Boolean(GuiExtension.executableKind(preview.manifest))))
              : GuiExtension.installable(preview, approved)

            if (preview.manifest.id !== input.id || preview.manifest.version !== input.version || !eligible)
              throw new Error("conflict")

            return preview
          })()
        : undefined

    const localOnly = Boolean(withdrawing && remoteDiffers && !disablingPriorEnabled)

    const alreadyEnabledSame = Boolean(
      !pending &&
        input.action === "enable" &&
        desktop?.enabled &&
        desktop.selected.digest === input.digest &&
        desktop.selected.version === input.version &&
        isDeepStrictEqual(server, desktop),
    )

    const attachWindowOnly = Boolean(
      alreadyEnabledSame && desktop && isBackendReady(result, desktop.selected.capabilities, input.id, input.digest),
    )

    const rollbackBeforePlan = remoteDiffers && (restoringPendingSwitch || disablingPriorEnabled)

    const plan =
      !options.database &&
      !attachWindowOnly &&
      (!pending || ((withdrawing || restoringPendingSwitch) && !localOnly && !rollbackBeforePlan))
        ? await store.prepare(location, intent, bytes)
        : undefined

    const previewRelease: LocalPackage.Release | undefined = preview
      ? {
          id: preview.manifest.id,
          name: preview.manifest.name,
          version: preview.manifest.version,
          digest: preview.contentDigest,
          capabilities: preview.manifest.schema === "omnixa.local-package/1" ? preview.manifest.capabilities : [],
          management: preview.manifest.schema === "omnixa.local-package/1" ? preview.manifest.management : undefined,
          origin,
        }
      : undefined

    const release =
      plan?.release ??
      previewRelease ??
      [desktop?.selected, desktop?.candidate, desktop?.recovery, pending?.before?.selected].find(
        (item) => item?.digest === effectiveDigest,
      )

    if (!release) throw new Error("notFound")

    // Ordinary services accept documents, or explicitly isolated server packages on a capable build.
    if (
      options.database &&
      (input.action === "enable" ||
        ((input.action === "switch" || input.action === "restore") && Boolean(desktop?.enabled)))
    ) {
      const content = await options.preview(store.export(location, release.digest))
      check()

      if (
        content.contentDigest !== release.digest ||
        content.manifest.schema !== "omnixa.local-package/1" ||
        (!GuiExtension.documentKind(content.manifest) &&
          !(
            options.isolated &&
            content.manifest.server?.protocol &&
            GuiExtension.executableKind(content.manifest) === "managed"
          ))
      )
        throw new Error("notAuthorized")
    }

    if (
      input.action !== "disable" &&
      input.action !== "remove" &&
      GuiExtension.isExecutableCapabilities(release.capabilities) &&
      (options.database
        ? input.action !== "install" && !options.database.policy.approved(location, release)
        : !GuiExtension.isApprovedDigest(release.digest, approved))
    )
      throw new Error("notAuthorized")
    check()

    if (!(await options.confirm(intent, release))) throw new Error("canceled")
    check()
    const confirmed = Date.now()
    const fresh = await read()

    if (Date.now() - confirmed < 0 || Date.now() - confirmed >= 60000 || !isDeepStrictEqual(fresh, result))
      throw new Error("staleSelection")
    const command: LocalPackage.Command = { ...intent, confirmed }

    // The remote side still has the original selection. Undo just the local half and never replay code.
    if (localOnly && pending) {
      invalidateAttempts(input.instance, location.directory, command.id)

      if (options.database)
        options.database.cancelPending({
          instance: input.instance,
          assertCurrent: check,
          command,
          previous: pending,
        })

      if (!options.database) store.rollback(location, pending)

      if (GuiExtension.isExecutableCapabilities(release.capabilities))
        options.revoke?.(input.instance, location.directory, command.id)

      return read()
    }

    if (!attachWindowOnly) {
      invalidateAttempts(input.instance, location.directory, command.id)
    }

    // The validation plan predates native confirmation. Persist the confirmed command.
    let committedPlan: Awaited<ReturnType<PackageDatabase["prepare"]>> | undefined = plan
      ? await store.prepare(location, command, bytes)
      : undefined

    if (!options.database && rollbackBeforePlan && pending) {
      store.rollback(location, pending)
      committedPlan = await store.prepare(location, command, bytes)
    }

    if (
      options.database &&
      !attachWindowOnly &&
      (!pending || ((withdrawing || restoringPendingSwitch) && !localOnly))
    ) {
      const prepareInput: PrepareInput = {
        instance: input.instance,
        assertCurrent: check,
        command,
        approval:
          command.action === "install" ? { capabilities: release.capabilities, source: "desktop_native" } : undefined,
        previous: rollbackBeforePlan && pending ? pending : undefined,
      }

      committedPlan = await options.database.prepare(prepareInput, bytes)
    }

    check()

    if (committedPlan) committedPlan.commit(true, !options.database && rollbackBeforePlan ? undefined : pending)
    const receipt = committedPlan ? command : (pending ?? command)
    const priorSelection = pending?.before ?? command.before

    if (
      command.action !== "install" &&
      command.action !== "enable" &&
      GuiExtension.isExecutableCapabilities(priorSelection?.selected.capabilities ?? [])
    ) {
      if (command.action === "disable" || command.action === "remove") {
        options.revoke?.(input.instance, location.directory, command.id)
      } else {
        const outgoingDigest = priorSelection?.selected.digest

        if (outgoingDigest && outgoingDigest !== command.digest) {
          options.revoke?.(input.instance, location.directory, command.id, outgoingDigest)
        }
      }
    }

    const current = store.list(location).find((row) => row.selected.id === input.id)

    const expectsActivation = Boolean(
      (command.action === "enable" || command.action === "switch" || command.action === "restore") &&
        current?.enabled &&
        current.selected.digest === command.digest,
    )

    const backendReady = (inventory: LocalPackage.Inventory) =>
      isBackendReady(inventory, current?.selected.capabilities ?? [], command.id, command.digest)

    // A new Server can remember the selection without having activated the package.
    // Reconfirm whenever activation is expected. Never replay an already completed disabled switch,
    // removal, or a second window attaching to an already active backend.
    const satisfied =
      (attachWindowOnly && backendReady(fresh)) ||
      (!committedPlan &&
        pending &&
        isDeepStrictEqual(server, desktop) &&
        (!expectsActivation || backendReady(fresh))) ||
      (rollbackBeforePlan && restoringPendingSwitch && isDeepStrictEqual(server, current) && backendReady(fresh))

    const done = satisfied
      ? fresh
      : await read(
          command,
          command.action === "install" ? store.export(location, command.digest) : undefined,
          command.action === "install" ? release.capabilities : undefined,
        ).catch(async (cause: unknown) => {
          if (cause instanceof PackageRefusal) {
            if (options.database) {
              check()
              store.updatePending(location, { ...receipt, phase: "backend", error: "server_refused" })
              throw cause
            }

            const latest = await read()

            if (
              isDeepStrictEqual(latest.location, location) &&
              isDeepStrictEqual(
                latest.packages.find((row) => row.selected.id === input.id),
                server,
              )
            )
              store.rollback(location, receipt)
          }

          throw cause
        })

    if (
      !isDeepStrictEqual(
        done.packages.find((row) => row.selected.id === input.id),
        current,
      )
    ) {
      if (!attachWindowOnly)
        store.updatePending(location, { ...receipt, phase: "backend", error: "selection_mismatch" })
      throw new Error("incomplete")
    }

    if (expectsActivation && !backendReady(done)) {
      const serverState = done.serverPackages?.find((item) => item.id === command.id && item.digest === command.digest)

      const reason =
        serverState?.error ?? (serverState?.status === "policy_blocked" ? "policy_blocked" : "backend_inactive")

      if (!attachWindowOnly) store.updatePending(location, { ...receipt, phase: "backend", error: reason })
      throw new Error("incomplete")
    }

    const hasWindow = current?.selected.capabilities.some((cap) => cap.startsWith("window.")) ?? false

    if (
      options.database ||
      !expectsActivation ||
      !hasWindow ||
      !GuiExtension.isApprovedDigest(command.digest, approved)
    ) {
      if (!attachWindowOnly) store.finish(location, receipt)

      return { ...done, desktop: store.list(location), pending: store.pending(location) }
    }

    const key = { id: command.id, version: command.version, digest: command.digest, location }

    const renderer = await store.renderer(key).catch((cause: unknown) => {
      const reason = cause instanceof Error ? cause.message : "renderer_invalid"

      if (!attachWindowOnly) {
        store.updatePending(location, {
          ...receipt,
          window: caller.window,
          port: caller.port,
          phase: "window",
          error: reason,
        })
      }

      throw new Error("incomplete")
    })

    check()
    const profile = renderer.manifest.assets.find((asset) => asset.kind === "profile")
    const requiresProfile = renderer.manifest.capabilities.includes("window.session.compose")

    if (requiresProfile && !profile) {
      if (!attachWindowOnly) {
        store.updatePending(location, {
          ...receipt,
          window: caller.window,
          port: caller.port,
          phase: "window",
          error: "missing_profile",
        })
      }

      throw new Error("incomplete")
    }

    // Keep the pending record in `window` phase until the confirming window reports mount success or failure.
    if (!attachWindowOnly) {
      const { error: _cleared, ...waitingPending } = {
        ...receipt,
        window: caller.window,
        port: caller.port,
        phase: "window" as const,
      }

      store.updatePending(location, waitingPending)
    }

    const status = { ...done, desktop: store.list(location), pending: store.pending(location) }

    const serverState = done.serverPackages?.find(
      (item) => item.id === command.id && item.digest === command.digest && item.status === "active",
    )

    const attempt = randomUUID()
    const hasServer = renderer.manifest.capabilities.some((cap) => cap.startsWith("server."))

    const active: ActiveAttempt = {
      attempt,
      operation: receipt.operation,
      id: command.id,
      version: command.version,
      digest: command.digest,
      instance: input.instance,
      server: input.server,
      directory: location.directory,
      location,
      window: caller.window,
      port: caller.port,
      hasServer,
      expectsServerSide: expectsServerSideActive(renderer.manifest.capabilities),
      requiresPendingFinish: !attachWindowOnly,
    }

    const entry: Types.Mutable<LocalPackage.Window> = {
      ...key,
      source: renderer.source,
      capabilities: renderer.manifest.capabilities,
      operation: receipt.operation,
      attempt,
    }

    if (profile) entry.profile = profile.path.slice("custom-profiles/".length)

    if (renderer.style !== undefined) entry.style = renderer.style

    if (renderer.manifest.imports?.renderer) entry.imports = renderer.manifest.imports.renderer

    if (renderer.manifest.management) entry.management = renderer.manifest.management

    if (renderer.manifest.server) {
      active.serverID = renderer.manifest.server.id
      entry.serverID = active.serverID
    }

    if (serverState?.activationGeneration) {
      active.activationGeneration = serverState.activationGeneration
      entry.activationGeneration = active.activationGeneration
    }

    attempts.set(attemptKeyOf(input.instance, location.directory, command.id, caller.window), active)

    return { ...status, entry }
  }

  const confirmWindow = async (input: WindowConfirmationInput) => {
    if (options.database) throw new Error("notAuthorized")
    const caller = options.caller()
    const approved = approvedList(options.current())
    const channel = options.current()

    if (
      !channel ||
      channel.instance !== input.instance ||
      channel.server !== input.server ||
      input.location.directory !== input.directory
    )
      throw new Error("connectionChanged")
    const attemptKey = attemptKeyOf(input.instance, input.directory, input.id, caller.window)
    const active = attempts.get(attemptKey)

    const attemptMatches = Boolean(
      active &&
        input.attempt &&
        active.attempt === input.attempt &&
        active.operation === input.operation &&
        active.id === input.id &&
        active.version === input.version &&
        active.digest === input.digest &&
        active.window === caller.window &&
        active.port === caller.port &&
        active.instance === input.instance &&
        active.server === input.server &&
        isDeepStrictEqual(active.location, input.location) &&
        (input.serverID === undefined || active.serverID === input.serverID) &&
        (input.activationGeneration === undefined || active.activationGeneration === input.activationGeneration),
    )

    if (!active || !attemptMatches) return { ok: false, pending: store.pending(input.location) }

    const findPending = () =>
      store
        .pending(input.location)
        .find(
          (item) =>
            item.id === input.id &&
            item.operation === input.operation &&
            item.digest === input.digest &&
            item.version === input.version &&
            item.phase === "window" &&
            item.window === caller.window &&
            item.port === caller.port,
        )

    const pending = active.requiresPendingFinish ? findPending() : undefined

    if (active.requiresPendingFinish && !pending) return { ok: false, pending: store.pending(input.location) }

    const failCurrent = (reason: string) => {
      if (attempts.get(attemptKey) !== active) return { ok: false, pending: store.pending(input.location) }
      attempts.delete(attemptKey)

      if (active.requiresPendingFinish) {
        const latestPending = findPending()

        if (latestPending) {
          store.updatePending(input.location, {
            ...latestPending,
            phase: "window",
            error: reason.slice(0, 4096) || "renderer_mount_failed",
          })
        }
      }

      return { ok: false, pending: store.pending(input.location) }
    }

    if (!input.ok) {
      return failCurrent(input.error || "renderer_mount_failed")
    }

    if (
      !GuiExtension.isApprovedDigest(input.digest, approved) ||
      !store.enabled(input.location, input.id, input.digest)
    ) {
      return failCurrent("notAuthorized")
    }

    // Re-verify live backend state (read-only) before completing window confirmation.
    const live = await options.request({ instance: input.instance, directory: input.directory }).catch(() => undefined)
    const currentChannel = options.current()

    if (
      !live ||
      !currentChannel ||
      currentChannel.instance !== input.instance ||
      currentChannel.server !== input.server ||
      !isDeepStrictEqual(approvedList(currentChannel), approved) ||
      !isDeepStrictEqual(options.caller(), caller) ||
      attempts.get(attemptKey) !== active
    ) {
      return failCurrent("connectionChanged")
    }

    if (
      live.instance !== input.instance ||
      !isDeepStrictEqual(live.location, input.location) ||
      !store.enabled(input.location, input.id, input.digest)
    ) {
      return failCurrent("staleSelection")
    }

    const remoteEnabled = live.packages.some(
      (row) =>
        row.enabled &&
        row.selected.id === input.id &&
        row.selected.version === input.version &&
        row.selected.digest === input.digest,
    )

    if (!remoteEnabled) return failCurrent("staleSelection")

    if (active.expectsServerSide && !live.active?.includes(input.digest)) {
      return failCurrent("backend_inactive")
    }

    if (active.hasServer) {
      const liveServer = live.serverPackages?.find(
        (item) =>
          item.id === input.id &&
          item.digest === input.digest &&
          item.status === "active" &&
          (active.serverID === undefined || item.serverID === active.serverID),
      )

      if (!liveServer || !liveServer.activationGeneration) return failCurrent("backend_inactive")

      if (liveServer.activationGeneration !== active.activationGeneration) return failCurrent("activation_changed")
    }

    if (attempts.get(attemptKey) !== active) return { ok: false, pending: store.pending(input.location) }
    attempts.delete(attemptKey)

    if (active.requiresPendingFinish) {
      const latestPending = findPending()

      if (!latestPending) return { ok: false, pending: store.pending(input.location) }
      store.finish(input.location, latestPending)
    }

    return { ok: true, pending: store.pending(input.location) }
  }

  return { run, confirmWindow, storageList, changeStorage }
}
