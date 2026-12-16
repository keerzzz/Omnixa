import type { LocalPackage } from "@omnixa/schema/local-package"

// One receiver per window. Neither listing packages nor notifications can evaluate an entry.
type Receiver = (target: LocalPackage.Target, entry?: LocalPackage.Window, packageID?: string) => Promise<boolean>
type BindingEntry = Pick<
  LocalPackage.Window,
  "id" | "version" | "digest" | "location" | "activationGeneration" | "capabilities" | "serverID"
>
type Binding = {
  target: LocalPackage.Target
  packageID: string
  entry?: BindingEntry
  ready: boolean
}

export interface WindowConfirmationRequest extends LocalPackage.Target {
  readonly location: LocalPackage.Window["location"]
  readonly id: string
  readonly version: string
  readonly digest: string
  readonly operation: string
  readonly attempt?: string
  readonly serverID?: string
  readonly activationGeneration?: string
  readonly ok: boolean
  readonly error?: string
}

export interface PackageWindowOptions {
  readonly confirmWindow?: (
    input: WindowConfirmationRequest,
  ) => Promise<{ readonly ok: boolean; readonly pending: readonly LocalPackage.Command[] }>
}

export function createPackageWindow(options?: PackageWindowOptions) {
  const bindings = new Map<string, Binding>()
  const packageVersion = new Map<string, { seq: number; digest: string; version: string }>()
  let mountSeq = 0
  let receiver: Receiver | undefined
  const keyOf = (target: LocalPackage.Target, packageID: string) =>
    JSON.stringify([target.server, target.instance, target.directory, packageID])
  const sameTarget = (a: LocalPackage.Target, b: LocalPackage.Target) =>
    a.server === b.server && a.instance === b.instance && a.directory === b.directory
  const withdraw = (binding: Binding) => {
    if (binding.entry) void receiver?.(binding.target, undefined, binding.packageID).catch(() => false)
    binding.entry = undefined
    binding.ready = false
  }
  const revoke = (instance: string, directory?: string, packageID?: string, digest?: string) => {
    bindings.forEach((binding, key) => {
      if (
        binding.target.instance !== instance ||
        (directory !== undefined && binding.target.directory !== directory) ||
        (packageID !== undefined && binding.packageID !== packageID)
      )
        return
      // Scoped digest revocations (during switch/restore) withdraw the outgoing release without cancelling an in-flight mount for a different digest.
      if (digest !== undefined) {
        if (binding.entry?.digest === digest) withdraw(binding)
        return
      }
      bindings.delete(key)
      withdraw(binding)
    })
  }
  return {
    revoke,
    onPackage(listener: Receiver) {
      if (receiver) throw new Error("duplicatePackageHost")
      receiver = listener
      return () => {
        if (receiver !== listener) return
        bindings.clear()
        packageVersion.clear()
        receiver = undefined
      }
    },
    async run(
      input: LocalPackage.Target & { operation: LocalPackage.Action },
      request: () => Promise<LocalPackage.Receipt>,
    ): Promise<LocalPackage.Status> {
      const target = { server: input.server, instance: input.instance, directory: input.directory }
      const operation = input.operation
      const opPackageID = operation.action === "list" ? undefined : operation.id
      const opKey = opPackageID ? keyOf(target, opPackageID) : undefined
      let opBinding = opKey ? bindings.get(opKey) : undefined
      if (opKey && opPackageID && !opBinding) {
        opBinding = { target, packageID: opPackageID, ready: false }
        bindings.set(opKey, opBinding)
      }
      // Snapshot entries observed before the IPC call so an older list never tears down a newer enable.
      const observed = new Map<string, { binding: Binding; entry: NonNullable<Binding["entry"]> }>()
      bindings.forEach((binding, key) => {
        if (sameTarget(binding.target, target) && binding.entry) {
          observed.set(key, { binding, entry: binding.entry })
        }
      })
      const { entry, ...initialStatus } = await request()
      let status: LocalPackage.Status = initialStatus
      const unavailable = { ...status, mounted: [] }
      if (status.instance !== target.instance || status.location.directory !== target.directory) return unavailable
      if (opKey && opBinding && bindings.get(opKey) !== opBinding) return unavailable

      const mountingAction =
        operation.action === "enable" || operation.action === "switch" || operation.action === "restore"
      let opIntent: BindingEntry | undefined
      if (
        mountingAction &&
        opKey &&
        opBinding &&
        entry &&
        entry.digest === operation.digest &&
        entry.id === operation.id &&
        entry.version === operation.version &&
        confirmed(status, entry, entry.operation)
      ) {
        const waitingPending = Boolean(
          entry.operation &&
            status.pending.some(
              (cmd) =>
                cmd.id === entry.id &&
                cmd.operation === entry.operation &&
                cmd.digest === entry.digest &&
                cmd.version === entry.version &&
                cmd.phase === "window",
            ),
        )
        const needsConfirm = Boolean(options?.confirmWindow && entry.operation && (waitingPending || entry.attempt))
        const replaceWindow = Boolean(operation.replaceWindow)
        const intent: BindingEntry = {
          id: entry.id,
          digest: entry.digest,
          version: entry.version,
          location: entry.location,
          ...(entry.activationGeneration !== undefined ? { activationGeneration: entry.activationGeneration } : {}),
          ...(entry.capabilities !== undefined ? { capabilities: entry.capabilities } : {}),
          ...(entry.serverID !== undefined ? { serverID: entry.serverID } : {}),
        }
        opIntent = intent
        opBinding.entry = intent
        opBinding.ready = false
        const seq = ++mountSeq
        const mountEntry: LocalPackage.Window = replaceWindow ? { ...entry, replaceWindow: true } : entry
        let mountError: string | undefined
        const ready = receiver
          ? await receiver(target, mountEntry, entry.id).catch((error: unknown) => {
              mountError = error instanceof Error ? error.message : "renderer_mount_failed"
              return false
            })
          : false
        if (!receiver) mountError = "window_receiver_unavailable"
        const confirmPayload = (ok: boolean, error?: string): WindowConfirmationRequest => ({
          ...target,
          location: entry.location,
          id: entry.id,
          version: entry.version,
          digest: entry.digest,
          operation: entry.operation ?? "",
          ...(entry.attempt ? { attempt: entry.attempt } : {}),
          ...(entry.serverID ? { serverID: entry.serverID } : {}),
          ...(entry.activationGeneration ? { activationGeneration: entry.activationGeneration } : {}),
          ok,
          ...(error ? { error } : {}),
        })
        if (bindings.get(opKey) !== opBinding || opBinding.entry !== intent) return unavailable
        const latest = packageVersion.get(entry.id)
        if (latest && latest.seq > seq && (latest.digest !== entry.digest || latest.version !== entry.version)) {
          if (ready) {
            withdraw(opBinding)
          } else {
            opBinding.entry = undefined
            opBinding.ready = false
          }
          if (needsConfirm && options?.confirmWindow) {
            await options
              .confirmWindow(confirmPayload(false, "window_mount_superseded"))
              .catch(() => ({ ok: false, pending: status.pending }))
          }
          return unavailable
        }
        if (ready || (replaceWindow && receiver)) {
          packageVersion.set(entry.id, { seq, digest: entry.digest, version: entry.version })
        }
        if (replaceWindow && receiver) {
          bindings.forEach((other) => {
            if (
              other !== opBinding &&
              other.packageID === entry.id &&
              other.entry &&
              (other.entry.digest !== entry.digest || other.entry.version !== entry.version)
            ) {
              other.entry = undefined
              other.ready = false
            }
          })
        }
        if (ready) {
          if (needsConfirm && options?.confirmWindow) {
            const ack = await options
              .confirmWindow(confirmPayload(true))
              .catch(() => ({ ok: false, pending: status.pending }))
            if (bindings.get(opKey) !== opBinding || opBinding.entry !== intent) {
              return unavailable
            }
            status = { ...status, pending: ack.pending }
            opBinding.ready = ack.ok
            if (!ack.ok) {
              withdraw(opBinding)
            }
          } else {
            opBinding.ready = !waitingPending
            if (!opBinding.ready) withdraw(opBinding)
          }
        } else {
          opBinding.ready = false
          opBinding.entry = undefined
          if (needsConfirm && options?.confirmWindow) {
            const ack = await options
              .confirmWindow(confirmPayload(false, mountError ?? "renderer_mount_failed"))
              .catch(() => ({ ok: false, pending: status.pending }))
            status = { ...status, pending: ack.pending }
          }
        }
      }

      observed.forEach(({ binding, entry: prior }, key) => {
        if (bindings.get(key) !== binding) return
        if (binding.entry === prior && !confirmed(status, prior)) {
          withdraw(binding)
        }
      })

      if (opBinding && opIntent && opBinding.entry === opIntent && !confirmed(status, opBinding.entry)) {
        withdraw(opBinding)
      }

      const mounted: string[] = []
      bindings.forEach((binding) => {
        if (!sameTarget(binding.target, target)) return
        if (binding.ready && binding.entry && confirmed(status, binding.entry)) {
          mounted.push(binding.entry.digest)
        }
      })
      const windowConflicts: LocalPackage.WindowConflict[] = []
      for (const row of status.desktop) {
        if (!row.enabled || !row.selected.capabilities.some((cap) => cap.startsWith("window."))) continue
        let conflicting: BindingEntry | undefined
        bindings.forEach((binding) => {
          if (
            !conflicting &&
            binding.ready &&
            binding.packageID === row.selected.id &&
            binding.entry &&
            (binding.entry.digest !== row.selected.digest || binding.entry.version !== row.selected.version)
          ) {
            conflicting = binding.entry
          }
        })
        if (conflicting) {
          windowConflicts.push({
            id: row.selected.id,
            currentVersion: conflicting.version,
            currentDigest: conflicting.digest,
            targetVersion: row.selected.version,
            targetDigest: row.selected.digest,
          })
        }
      }
      return { ...status, mounted, ...(windowConflicts.length ? { windowConflicts } : {}) }
    },
  }
}

function confirmed(status: LocalPackage.Status, entry: BindingEntry, awaitingOperation?: string) {
  const selected = (row: LocalPackage.Selection) =>
    row.enabled &&
    row.selected.id === entry.id &&
    row.selected.version === entry.version &&
    row.selected.digest === entry.digest
  const pendingForPackage = status.pending.filter((command) => command.id === entry.id)
  const pendingOk =
    pendingForPackage.length === 0 ||
    (awaitingOperation !== undefined &&
      pendingForPackage.length === 1 &&
      pendingForPackage[0].operation === awaitingOperation &&
      pendingForPackage[0].phase === "window" &&
      pendingForPackage[0].digest === entry.digest &&
      pendingForPackage[0].version === entry.version)
  if (!pendingOk) return false
  const desktopRow = status.desktop.find(selected)
  if (!desktopRow || !status.packages.some(selected)) return false
  const expectsServerSide =
    Boolean(entry.serverID) ||
    Boolean(entry.activationGeneration) ||
    desktopRow.selected.capabilities.some(
      (cap) => cap.startsWith("server.") || cap.startsWith("asset.") || cap === "window.session.compose",
    ) ||
    Boolean(
      entry.capabilities?.some(
        (cap) => cap.startsWith("server.") || cap.startsWith("asset.") || cap === "window.session.compose",
      ),
    )
  if (expectsServerSide && !status.active?.includes(entry.digest)) return false
  const project = status.location.project
  if (
    status.location.directory !== entry.location.directory ||
    project.id !== entry.location.project.id ||
    project.canonical !== entry.location.project.canonical ||
    project.directory !== entry.location.project.directory
  )
    return false
  const needsServer =
    Boolean(entry.serverID) ||
    Boolean(entry.activationGeneration) ||
    desktopRow.selected.capabilities.some((cap) => cap.startsWith("server.")) ||
    Boolean(entry.capabilities?.some((cap) => cap.startsWith("server.")))
  if (!needsServer) return true
  const serverState = status.serverPackages?.find(
    (item) =>
      item.id === entry.id &&
      item.digest === entry.digest &&
      item.status === "active" &&
      Boolean(item.activationGeneration) &&
      (entry.serverID === undefined || item.serverID === entry.serverID),
  )
  return Boolean(serverState && serverState.activationGeneration === entry.activationGeneration)
}
