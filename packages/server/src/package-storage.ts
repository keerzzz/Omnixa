import { randomUUID } from "node:crypto"
import { isDeepStrictEqual } from "node:util"
import { Database } from "@omnixa/core/database/database"
import { IsolatedStorage } from "@omnixa/core/plugin/isolated-storage"
import { MANAGEMENT_LEASE_MAX_FRAME_BYTES } from "@omnixa/plugin/management-lease"
import type { PackageDatabase } from "@omnixa/plugin/package-database"
import {
  storagePartBytes,
  type LifecycleCommand,
  type LifecycleResult,
  type StorageItem,
  type StoragePreview,
} from "@omnixa/plugin/package-lifecycle"
import type { LocalPackage } from "@omnixa/schema/local-package"
import { Location } from "@omnixa/schema/location"
import { Cause, Context, Effect, Exit, Schema } from "effect"
import type { PackageGrant } from "./package-grant"

type PreviewCommand = Extract<LifecycleCommand, { action: "storageList" | "storagePreview" | "storageImport" }>
type PartCommand = Extract<LifecycleCommand, { action: "storagePart" }>
type CommitCommand = Extract<LifecycleCommand, { action: "storageCommit" }>
const decodeValue = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))
type Pending = {
  ticket: string
  port: number
  lease: string
  registration: string
  preview: StoragePreview
  before: LocalPackage.Selection | undefined
  authorization: string | undefined
  upload?: { key: string; bytes: number; data: Buffer }
}

/** Only the ordinary private package channel owns these previews. No plugin activation is required. */
export function createStorageControl(input: {
  readonly database: PackageDatabase
  readonly storage: Database.Interface
  readonly instance: string
  readonly grant: NonNullable<PackageGrant["lifecycle"]>
}) {
  const database = input.database
  const context = Context.make(Database.Service, input.storage)
  const run = Effect.runPromiseWith(context)
  const pending = new Map<number, Pending>()
  const registration = (target: Location.PublicInfo) => {
    const match = database.registeredTargets().find((row) => row.active && isDeepStrictEqual(row.target, target))
    if (!match) throw new Error("wrongTarget")
    return match.operation
  }
  const selection = (target: Location.PublicInfo, id: string) => {
    if (database.store.pending(target).some((row) => row.id === id)) throw new Error("unfinished")
    return database.store.list(target).find((row) => row.selected.id === id)
  }
  const preview = async (command: PreviewCommand, assertCurrent: () => void): Promise<LifecycleResult> => {
    const target = command.target
    const lease = input.grant.assertTarget(target)
    const registered = registration(target)
    const check = () => {
      assertCurrent()
      if (input.grant.assertTarget(target) !== lease || registration(target) !== registered)
        throw new Error("wrongTarget")
    }
    for (const [window, entry] of pending) if (entry.lease !== lease) pending.delete(window)
    if (command.action !== "storageList") pending.delete(command.window)
    const location = Location.Ref.make({ directory: target.directory })
    const retained = await run(IsolatedStorage.retained(location))
    check()
    if (command.action === "storageList") {
      const items: StorageItem[] = []
      const servers = new Map<string, string | undefined>()
      const selections = new Map(database.store.list(target).map((row) => [row.selected.id, row]))
      const rows = retained
        .flatMap((source) => {
          const version = database.storageVersion(target, source.packageID, source.digest)
          return version ? [{ ...source, version }] : []
        })
        .sort(
          (a, b) =>
            a.packageID.localeCompare(b.packageID) ||
            a.version.localeCompare(b.version) ||
            a.digest.localeCompare(b.digest),
        )
      for (const source of rows.slice(command.offset)) {
        const id = source.packageID
        const before = selections.get(id)
        const destinations = []
        for (const release of [before?.selected, before?.candidate, before?.recovery]) {
          if (!release || release.digest === source.digest || release.id !== id) continue
          // A broken or withdrawn destination must never make a retained source impossible to clear.
          if (!servers.has(release.digest)) {
            servers.set(release.digest, await database.store.storageServer(target, release).catch(() => undefined))
            check()
          }
          if (servers.get(release.digest) === source.serverID)
            destinations.push({ version: release.version, digest: release.digest })
        }
        items.push({ id, version: source.version, digest: source.digest, destinations })
        const result = { action: command.action, items, more: false }
        const frame = { v: 2, type: "result", id: "x".repeat(64), leaseID: "x".repeat(64), result }
        if (Buffer.byteLength(JSON.stringify(frame)) + 1 > MANAGEMENT_LEASE_MAX_FRAME_BYTES) {
          items.pop()
          if (!items.length) throw new Error("frameTooLarge")
          return { action: command.action, items, more: true }
        }
      }
      return { action: command.action, items, more: false }
    }
    if (command.action === "storageImport") {
      const before = selection(target, command.id)
      const release = before?.selected
      if (
        !release ||
        before.enabled ||
        release.digest !== command.digest ||
        !command.bytes ||
        command.bytes > IsolatedStorage.limits.valueBytes ||
        retained.some((row) => row.packageID === command.id && row.digest === command.digest) ||
        (await database.store.storageServer(target, release)) !== command.serverID
      )
        throw new Error("notAuthorized")
      check()
      const authorization = database.storageAuthorization(target, release)
      if (!authorization || !isDeepStrictEqual(before, selection(target, command.id))) throw new Error("contentChanged")
      const preview: StoragePreview = {
        target,
        id: release.id,
        version: release.version,
        serverID: command.serverID,
        digest: release.digest,
        importing: true,
        keyCount: 1,
        totalBytes: command.bytes + Buffer.byteLength(command.key),
        snapshotDigest: command.snapshotDigest,
      }
      const ticket = randomUUID()
      pending.set(command.window, {
        ticket,
        port: command.port,
        lease,
        registration: registered,
        before,
        preview: structuredClone(preview),
        authorization,
        upload: { key: command.key, bytes: command.bytes, data: Buffer.alloc(0) },
      })
      return { action: command.action, preview, ticket }
    }
    const subject = command.subject
    const sources = retained.filter((row) => row.packageID === subject.id && row.digest === subject.digest)
    const version = database.storageVersion(target, subject.id, subject.digest)
    if (sources.length !== 1 || !version) throw new Error("notFound")
    const source = sources[0]
    const before = selection(target, subject.id)
    const release =
      subject.kind === "migrate"
        ? [before?.selected, before?.candidate, before?.recovery].find((item) => item?.digest === subject.toDigest)
        : undefined
    if (subject.kind === "migrate") {
      if (
        !release ||
        release.id !== subject.id ||
        release.digest === subject.digest ||
        (await database.store.storageServer(target, release)) !== source.serverID
      )
        throw new Error("notAuthorized")
      check()
    }
    const maintenance = await run(
      IsolatedStorage.maintenance({
        target: { packageID: subject.id, serverID: source.serverID, location },
        valid: () => false,
        authorization: () => release && database.storageAuthorization(target, release),
      }),
    )
    const snapshot = release
      ? await run(maintenance.previewMigration(source.digest, release.digest))
      : await run(maintenance.previewPurge(source.digest))
    check()
    if (!snapshot.keyCount || !isDeepStrictEqual(before, selection(target, subject.id)))
      throw new Error("contentChanged")
    const preview: StoragePreview = {
      target,
      id: subject.id,
      version,
      serverID: source.serverID,
      digest: source.digest,
      ...(release ? { destination: { version: release.version, digest: release.digest } } : {}),
      keyCount: snapshot.keyCount,
      totalBytes: snapshot.totalBytes,
      snapshotDigest: snapshot.snapshotDigest,
    }
    const ticket = randomUUID()
    pending.set(command.window, {
      ticket,
      port: command.port,
      lease,
      registration: registered,
      before,
      preview: structuredClone(preview),
      authorization: "authorizationRevision" in snapshot ? snapshot.authorizationRevision : undefined,
    })
    return { action: command.action, preview, ticket }
  }
  const ticket = (command: PartCommand | CommitCommand) => {
    const saved = pending.get(command.window)
    if (!saved || saved.port !== command.port || saved.ticket !== command.ticket) throw new Error("staleConfirmation")
    return saved
  }
  const part = (command: PartCommand, assertCurrent: () => void): LifecycleResult => {
    const saved = ticket(command)
    assertCurrent()
    const upload = saved.upload
    const chunk = Buffer.from(command.data, "base64")
    if (
      !upload ||
      input.grant.assertTarget(saved.preview.target) !== saved.lease ||
      command.offset !== upload.data.length ||
      !chunk.length ||
      chunk.length > storagePartBytes ||
      command.offset + chunk.length > upload.bytes ||
      chunk.toString("base64") !== command.data
    )
      throw new Error("invalidPart")
    upload.data = Buffer.concat([upload.data, chunk])
    return { action: command.action, offset: upload.data.length }
  }
  const commit = async (command: CommitCommand, assertCurrent: () => void): Promise<LifecycleResult> => {
    const saved = ticket(command)
    pending.delete(command.window)
    const preview = saved.preview
    const target = preview.target
    const release = [saved.before?.selected, saved.before?.candidate, saved.before?.recovery].find(
      (item) => item && item.digest === (preview.importing ? preview.digest : preview.destination?.digest),
    )
    const check = () => {
      assertCurrent()
      const age = Date.now() - command.confirmed
      if (age < 0 || age >= 60_000 || input.grant.assertTarget(target) !== saved.lease)
        throw new Error("staleConfirmation")
    }
    check()
    const audit = database.beginStorage({
      ...preview,
      instance: input.instance,
      operation: command.operation,
      confirmed: command.confirmed,
      assertCurrent: check,
    })
    const write = Effect.gen(function* () {
      const maintenance = yield* IsolatedStorage.maintenance({
        target: {
          packageID: preview.id,
          serverID: preview.serverID,
          location: Location.Ref.make({ directory: target.directory }),
        },
        valid: () => {
          check()
          return (
            registration(target) === saved.registration &&
            isDeepStrictEqual(selection(target, preview.id), saved.before)
          )
        },
        authorization: () => {
          const revision = release && database.storageAuthorization(target, release)
          if (revision !== saved.authorization) throw new IsolatedStorage.Failure("content_changed")
          return revision
        },
        // Main returned this window's one-use ticket after native approval. Bind it to the full source snapshot.
        confirm: async (request) =>
          request.preview.snapshotDigest === preview.snapshotDigest &&
          request.preview.keyCount === preview.keyCount &&
          request.preview.totalBytes === preview.totalBytes &&
          (request.action === "purge"
            ? !preview.destination && !preview.importing
            : (request.action === "import"
                ? preview.importing === true && request.preview.digest === preview.digest
                : request.preview.toDigest === preview.destination?.digest) &&
              request.preview.authorizationRevision === saved.authorization),
        audit: audit.commit,
      })
      if (saved.upload) {
        const value = decodeValue(saved.upload.data.toString("utf8"))
        if (saved.upload.bytes !== saved.upload.data.length || value._tag === "None")
          return yield* Effect.fail(new IsolatedStorage.Failure("content_changed"))
        yield* maintenance.importValue(preview.digest, saved.upload.key, value.value)
      } else if (preview.destination) {
        const source = yield* maintenance.previewMigration(preview.digest, preview.destination.digest)
        yield* maintenance.migrate(source)
      } else yield* maintenance.purge(yield* maintenance.previewPurge(preview.digest))
      return undefined
    })
    const result = await Effect.runPromiseExitWith(context)(write)
    const response = { action: command.action, operation: command.operation } as const
    if (Exit.isSuccess(result)) return { ...response, outcome: "committed" }
    const error = Cause.squash(result.cause)
    const code = error instanceof IsolatedStorage.Failure ? error.code : "failed"
    // Here only a mismatch with the reviewed snapshot or selection can decline the one-use approval.
    const outcome =
      code === "digest_quota_exceeded" || code === "target_quota_exceeded"
        ? "quota_exceeded"
        : [
              "content_changed",
              "confirmation_declined",
              "confirmation_unavailable",
              "invalid_storage_selection",
            ].includes(code)
          ? "content_changed"
          : "failed"
    audit.fail(outcome)
    return { ...response, outcome }
  }
  return { preview, part, commit }
}
