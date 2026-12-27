export * as IsolatedStorage from "./isolated-storage"

import { createHash } from "node:crypto"
import { isDeepStrictEqual } from "node:util"
import { PluginHostProtocol } from "@omnixa/plugin/plugin-host-protocol"
import type { Location } from "@omnixa/schema/location"
import { and, asc, eq, gt, gte, lt, sql } from "drizzle-orm"
import { Effect, Schema } from "effect"
import { Database } from "../database/database"
import type { KV } from "../kv"
import { KVTable } from "../kv/sql"
import type { IsolatedSession } from "./isolated-session"

export const limits = {
  keyLength: 128,
  valueBytes: 64 * 1024,
  digestBytes: 1024 * 1024,
  targetBytes: 2 * 1024 * 1024,
} as const
export interface Target {
  readonly packageID: string
  readonly serverID: string
  readonly location: Location.Ref
}
export interface Identity extends Target {
  readonly digest: string
}
export interface Input {
  readonly identity: Identity
  /** Current instance, activation generation, and server.storage grant must all remain valid. */
  readonly current: () => boolean
}
export interface PurgePreview extends Identity {
  readonly keyCount: number
  readonly totalBytes: number
  readonly snapshotDigest: string
}
export interface MigrationPreview extends Target {
  readonly fromDigest: string
  readonly toDigest: string
  readonly keys: readonly string[]
  readonly keyCount: number
  readonly totalBytes: number
  readonly snapshotDigest: string
  readonly authorizationRevision: string
}
export interface MaintenanceInput {
  readonly target: Target
  readonly valid: () => boolean
  /** A non-secret revision of the target grant; undefined means server.storage is unavailable. */
  readonly authorization: (digest: string) => string | undefined
  /** Must be a host-native confirmation, never a child or renderer supplied boolean. */
  readonly confirm?: (
    request:
      | { action: "purge"; preview: PurgePreview }
      | { action: "migrate"; preview: MigrationPreview }
      | { action: "import"; preview: PurgePreview & { authorizationRevision: string } },
  ) => Promise<boolean>
  /** The host's durable success audit must succeed before the storage transaction can commit. */
  readonly audit?: () => void
}
export class Failure extends Error {
  constructor(readonly code: string) {
    super(code)
    this.name = "IsolatedStorageFailure"
  }
}
type Row = { key: string; value: KV.Value }
type Operation =
  | { method: "get" | "remove"; key: string }
  | { method: "set"; key: string; value: PluginHostProtocol.Json }
  | { method: "scan"; prefix: string; after?: string; limit: number }

/** A bound host.request handler. The child never chooses any component of the identity. */
export const create = Effect.fn("IsolatedStorage.create")(function* (input: Input) {
  const database = yield* Database.Service
  const identity = structuredClone(input.identity)
  yield* checked(() => requireDigest(identity.digest))
  const base = targetPrefix(identity)
  const namespace = digestPrefix(base, identity.digest)
  const live = (context?: IsolatedSession.Context) =>
    input.current() &&
    (!context ||
      (!context.signal.aborted && context.deadline > Date.now() && context.permissions.includes("server.storage")))
  const allow = (request: PluginHostProtocol.HostRequest, context?: IsolatedSession.Context) =>
    request.service === "storage" && ["get", "set", "remove", "scan"].includes(request.method) && live(context)
  const handle = Effect.fn("IsolatedStorage.handle")(function* (
    request: PluginHostProtocol.HostRequest,
    context: IsolatedSession.Context,
  ) {
    const operation = yield* checked(() => {
      if (!allow(request, context)) throw new Failure("storage_unavailable")
      return decode(request)
    })
    return yield* database.db
      .transaction(
        (tx) =>
          Effect.gen(function* () {
            yield* checked(() => {
              if (!live(context)) throw new Failure("storage_unavailable")
            })
            if (operation.method === "get") {
              const row = yield* tx
                .select({ value: KVTable.value })
                .from(KVTable)
                .where(eq(KVTable.key, namespace + encode(operation.key)))
                .get()
              return yield* checked(() => {
                if (!live(context)) throw new Failure("storage_unavailable")
                return response(row ? { found: true, value: row.value } : { found: false })
              })
            }
            if (operation.method === "scan") {
              const prefix = namespace + encode(operation.prefix)
              const rows = yield* tx
                .select({ key: KVTable.key, value: KVTable.value })
                .from(KVTable)
                .where(
                  and(
                    gte(KVTable.key, prefix),
                    lt(KVTable.key, prefixEnd(prefix)),
                    operation.after === undefined ? undefined : gt(KVTable.key, namespace + encode(operation.after)),
                  ),
                )
                .orderBy(asc(KVTable.key))
                .limit(operation.limit + 1)
                .all()
              return yield* checked(() => {
                if (!live(context)) throw new Failure("storage_unavailable")
                const entries: { key: string; value: KV.Value }[] = []
                for (const row of rows.slice(0, operation.limit)) {
                  const candidate = { key: externalKey(row.key), value: row.value }
                  // Leave envelope space and paginate by bytes as well as count. Never exceed the framed transport.
                  if (
                    entries.length &&
                    jsonBytes({ entries: [...entries, candidate], next: candidate.key }) >
                      PluginHostProtocol.limits.frameBytes - 4096
                  )
                    break
                  entries.push(candidate)
                }
                return response(rows.length > entries.length ? { entries, next: entries.at(-1)!.key } : { entries })
              })
            }
            if (operation.method === "set") {
              const rows = yield* readRows(tx, base)
              yield* checked(() =>
                quota(rows, namespace, [{ key: namespace + encode(operation.key), value: operation.value }]),
              )
              yield* put(tx, { key: namespace + encode(operation.key), value: operation.value })
            }
            if (operation.method === "remove")
              yield* tx
                .delete(KVTable)
                .where(eq(KVTable.key, namespace + encode(operation.key)))
                .run()
            return yield* checked(() => {
              if (!live(context)) throw new Failure("storage_unavailable")
              return null
            })
          }),
        { behavior: operation.method === "get" || operation.method === "scan" ? "deferred" : "immediate" },
      )
      .pipe(Effect.mapError(failure))
  })
  return { allow, handle }
})

const isolatedPrefix = "plugin-isolated:"
const encodedDigestLength = encode("0".repeat(64)).length
const decodeTarget = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String, Schema.String, Schema.NullOr(Schema.String)])),
)

/** Removed versions no longer have an archive. Read only distinct namespace headers, never keys or values. */
export const retained = Effect.fn("IsolatedStorage.retained")(function* (location: Location.Ref) {
  const database = yield* Database.Service
  const start = isolatedPrefix.length + 1
  const suffix = encode(JSON.stringify([location.directory, location.workspaceID ?? null]).slice(1)) + ":"
  const rows = yield* database.db
    .selectDistinct({
      header: sql<string>`substr(${KVTable.key}, ${start}, instr(substr(${KVTable.key}, ${start}), ':') + ${encodedDigestLength})`,
    })
    .from(KVTable)
    .where(
      and(
        gte(KVTable.key, isolatedPrefix),
        lt(KVTable.key, prefixEnd(isolatedPrefix)),
        sql`instr(${KVTable.key}, ${suffix}) > 0`,
      ),
    )
    .all()
    .pipe(Effect.mapError(failure))
  return yield* checked(() =>
    rows.flatMap((row) => {
      const parts = row.header.split(":")
      if (parts.length !== 2) throw new Failure("storage_corrupt")
      const decoded = decodeTarget(decodePart(parts[0]))
      if (decoded._tag === "None") throw new Failure("storage_corrupt")
      const [packageID, serverID, directory, workspaceID] = decoded.value
      if (directory !== location.directory || workspaceID !== (location.workspaceID ?? null)) return []
      const digest = decodePart(parts[1])
      requireDigest(digest)
      return [{ packageID, serverID, digest }]
    }),
  )
})

/** Host-only native maintenance. Kept out of the child handler and independent of live plugin instances. */
export const maintenance = Effect.fn("IsolatedStorage.maintenance")(function* (input: MaintenanceInput) {
  const database = yield* Database.Service
  const target = {
    packageID: input.target.packageID,
    serverID: input.target.serverID,
    location: structuredClone(input.target.location),
  }
  const base = targetPrefix(target)
  const previewPurge = Effect.fn("IsolatedStorage.previewPurge")(function* (digest: string) {
    yield* checked(() => requireDigest(digest))
    const rows = yield* readRows(database.db, digestPrefix(base, digest)).pipe(Effect.mapError(failure))
    return yield* checked(() => purgePreview(target, digest, rows))
  })
  const previewMigration = Effect.fn("IsolatedStorage.previewMigration")(function* (
    fromDigest: string,
    toDigest: string,
    keys?: readonly string[],
  ) {
    yield* checked(() => {
      requireDigest(fromDigest)
      requireDigest(toDigest)
      if (fromDigest === toDigest) throw new Failure("invalid_migration")
    })
    const rows = yield* readRows(database.db, digestPrefix(base, fromDigest)).pipe(Effect.mapError(failure))
    return yield* checked(() =>
      migrationPreview(target, fromDigest, toDigest, rows, input.authorization(toDigest), keys),
    )
  })
  const confirm = Effect.fn("IsolatedStorage.confirm")(function* (
    request: Parameters<NonNullable<MaintenanceInput["confirm"]>>[0],
  ) {
    yield* checked(() => {
      if (!input.valid()) throw new Failure("confirmation_unavailable")
      if (!input.confirm) throw new Failure("confirmation_unavailable")
    })
    const approved = yield* Effect.tryPromise({
      try: () => input.confirm!(structuredClone(request)),
      catch: () => new Failure("confirmation_failed"),
    })
    yield* checked(() => {
      if (!input.valid()) throw new Failure("confirmation_unavailable")
      if (!approved) throw new Failure("confirmation_declined")
    })
  })
  const purge = Effect.fn("IsolatedStorage.purge")(function* (preview: PurgePreview) {
    const captured = yield* previewPurge(preview.digest)
    yield* checked(() => {
      if (!isDeepStrictEqual(preview, captured)) throw new Failure("content_changed")
    })
    yield* confirm({ action: "purge", preview: captured })
    return yield* database.db
      .transaction(
        (tx) =>
          Effect.gen(function* () {
            const namespace = digestPrefix(base, captured.digest)
            const rows = yield* readRows(tx, namespace)
            yield* checked(() => {
              if (!input.valid()) throw new Failure("confirmation_unavailable")
              if (!isDeepStrictEqual(captured, purgePreview(target, captured.digest, rows)))
                throw new Failure("content_changed")
            })
            yield* tx
              .delete(KVTable)
              .where(and(gte(KVTable.key, namespace), lt(KVTable.key, prefixEnd(namespace))))
              .run()
            yield* checked(() => {
              if (!input.valid()) throw new Failure("confirmation_unavailable")
              input.audit?.()
            })
            return { deletedKeys: captured.keyCount, deletedBytes: captured.totalBytes }
          }),
        { behavior: "immediate" },
      )
      .pipe(Effect.mapError(failure))
  })
  const migrate = Effect.fn("IsolatedStorage.migrate")(function* (preview: MigrationPreview) {
    const captured = yield* previewMigration(preview.fromDigest, preview.toDigest, preview.keys)
    yield* checked(() => {
      if (!isDeepStrictEqual(preview, captured)) throw new Failure("content_changed")
    })
    yield* confirm({ action: "migrate", preview: captured })
    return yield* database.db
      .transaction(
        (tx) =>
          Effect.gen(function* () {
            const rows = yield* readRows(tx, base)
            const source = digestPrefix(base, captured.fromDigest)
            const namespace = digestPrefix(base, captured.toDigest)
            const selected = yield* checked(() => {
              if (!input.valid()) throw new Failure("confirmation_unavailable")
              const authorization = input.authorization(captured.toDigest)
              if (authorization !== captured.authorizationRevision) throw new Failure("content_changed")
              const original = rows.filter((row) => row.key.startsWith(source))
              if (snapshot(original).snapshotDigest !== captured.snapshotDigest) throw new Failure("content_changed")
              const keys = new Set(captured.keys)
              return original
                .filter((row) => keys.has(externalKey(row.key)))
                .map((row) => ({ key: namespace + encode(externalKey(row.key)), value: row.value }))
            })
            yield* checked(() => quota(rows, namespace, selected))
            yield* Effect.forEach(selected, (row) => put(tx, row), { discard: true })
            yield* checked(() => {
              if (!input.valid()) throw new Failure("confirmation_unavailable")
              if (input.authorization(captured.toDigest) !== captured.authorizationRevision)
                throw new Failure("content_changed")
              input.audit?.()
            })
            return { copiedKeys: captured.keyCount, copiedBytes: captured.totalBytes }
          }),
        { behavior: "immediate" },
      )
      .pipe(Effect.mapError(failure))
  })
  // Only a stopped, empty destination may be initialized. Never overwrite data saved since the picker opened.
  const importValue = Effect.fn("IsolatedStorage.importValue")(function* (digest: string, key: string, value: unknown) {
    const namespace = digestPrefix(base, digest)
    const row = yield* checked(() => {
      requireDigest(digest)
      requireKey(key)
      PluginHostProtocol.assertJson(value)
      if (jsonBytes(value) > limits.valueBytes) throw new Failure("value_too_large")
      return { key: namespace + encode(key), value }
    })
    const authorizationRevision = yield* checked(() => {
      const revision = input.authorization(digest)
      if (!revision) throw new Failure("confirmation_unavailable")
      return revision
    })
    yield* confirm({ action: "import", preview: { ...target, digest, authorizationRevision, ...snapshot([row]) } })
    const check = () => {
      if (!input.valid() || input.authorization(digest) !== authorizationRevision) throw new Failure("content_changed")
    }
    yield* database.db
      .transaction(
        (tx) =>
          Effect.gen(function* () {
            const rows = yield* readRows(tx, base)
            yield* checked(() => {
              check()
              if (rows.some((entry) => entry.key.startsWith(namespace))) throw new Failure("content_changed")
              quota(rows, namespace, [row])
            })
            yield* put(tx, row)
            yield* checked(() => {
              check()
              input.audit?.()
            })
          }),
        { behavior: "immediate" },
      )
      .pipe(Effect.mapError(failure))
  })
  return { previewPurge, purge, previewMigration, migrate, importValue }
})

function put(tx: Pick<Database.Interface["db"], "insert">, row: Row) {
  // Drizzle skips its JSON encoder for null. The KV column requires JSON text, not SQL NULL.
  const value = row.value === null ? sql`'null'` : row.value
  return tx
    .insert(KVTable)
    .values({ key: row.key, value })
    .onConflictDoUpdate({ target: KVTable.key, set: { value, time_updated: Date.now() } })
    .run()
}

function decode(request: PluginHostProtocol.HostRequest): Operation {
  const input = request.input
  if (input === null || typeof input !== "object" || Array.isArray(input)) throw new Failure("invalid_storage_input")
  const required = request.method === "set" ? ["key", "value"] : request.method === "scan" ? ["prefix"] : ["key"]
  const optional = request.method === "scan" ? ["after", "limit"] : []
  if (
    required.some((key) => !Object.hasOwn(input, key)) ||
    Object.keys(input).some((key) => ![...required, ...optional].includes(key))
  )
    throw new Failure("invalid_storage_input")
  if (request.method === "scan") {
    const prefix = requireKey(input.prefix, true)
    const after = input.after === undefined ? undefined : requireKey(input.after)
    const limit = input.limit === undefined ? 100 : input.limit
    if (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 1 || limit > 1000)
      throw new Failure("invalid_storage_input")
    return { method: "scan", prefix, after, limit }
  }
  const key = requireKey(input.key)
  if (request.method === "get" || request.method === "remove") return { method: request.method, key }
  if (request.method !== "set") throw new Failure("invalid_storage_input")
  if (input.value === undefined) throw new Failure("invalid_storage_input")
  if (jsonBytes(input.value) > limits.valueBytes) throw new Failure("value_too_large")
  response({ entries: [{ key, value: input.value }], next: key })
  return { method: "set", key, value: input.value }
}
function requireKey(value: PluginHostProtocol.Json | undefined, empty = false) {
  if (typeof value !== "string" || value.length > limits.keyLength || (!empty && !value.length))
    throw new Failure("invalid_storage_key")
  return value
}
function requireDigest(digest: string) {
  if (!/^[a-f0-9]{64}$/.test(digest)) throw new Failure("invalid_storage_digest")
}
function targetPrefix(target: Target) {
  return (
    isolatedPrefix +
    encode(
      JSON.stringify([
        target.packageID,
        target.serverID,
        target.location.directory,
        target.location.workspaceID ?? null,
      ]),
    ) +
    ":"
  )
}
function digestPrefix(base: string, digest: string) {
  return base + encode(digest) + ":"
}
// Encoding UTF-16 code units preserves arbitrary JSON strings, even lone surrogates, through SQLite text binding.
function encode(value: string) {
  return value
    .split("")
    .map((part) => part.charCodeAt(0).toString(16).padStart(4, "0"))
    .join("")
}
function externalKey(key: string) {
  return decodePart(key.slice(key.lastIndexOf(":") + 1))
}
function decodePart(encoded: string) {
  if (!/^(?:[a-f0-9]{4})+$/.test(encoded)) throw new Failure("storage_corrupt")
  return encoded
    .match(/.{4}/g)!
    .map((part) => String.fromCharCode(Number.parseInt(part, 16)))
    .join("")
}
function prefixEnd(prefix: string) {
  return prefix.slice(0, -1) + String.fromCharCode(prefix.charCodeAt(prefix.length - 1) + 1)
}
function readRows(db: Pick<Database.Interface["db"], "select">, prefix: string) {
  return db
    .select({ key: KVTable.key, value: KVTable.value })
    .from(KVTable)
    .where(and(gte(KVTable.key, prefix), lt(KVTable.key, prefixEnd(prefix))))
    .orderBy(asc(KVTable.key))
    .all()
}
function jsonBytes(value: unknown) {
  return Buffer.byteLength(JSON.stringify(value), "utf8")
}
function rowBytes(row: Row) {
  return Buffer.byteLength(externalKey(row.key), "utf8") + jsonBytes(row.value)
}
function quota(rows: readonly Row[], namespace: string, replacements: readonly Row[]) {
  const replacement = new Map(replacements.map((row) => [row.key, row]))
  const current = rows.filter((row) => !replacement.has(row.key))
  const next = [...current, ...replacements]
  if (
    next.filter((row) => row.key.startsWith(namespace)).reduce((sum, row) => sum + rowBytes(row), 0) >
    limits.digestBytes
  )
    throw new Failure("digest_quota_exceeded")
  if (next.reduce((sum, row) => sum + rowBytes(row), 0) > limits.targetBytes) throw new Failure("target_quota_exceeded")
}
function snapshot(rows: readonly Row[]) {
  const hash = createHash("sha256")
  rows.forEach((row) => {
    hash.update(JSON.stringify([externalKey(row.key), row.value]))
    hash.update("\n")
  })
  return {
    keyCount: rows.length,
    totalBytes: rows.reduce((sum, row) => sum + rowBytes(row), 0),
    snapshotDigest: hash.digest("hex"),
  }
}
function purgePreview(target: Target, digest: string, rows: readonly Row[]): PurgePreview {
  return { ...structuredClone(target), digest, ...snapshot(rows) }
}
function migrationPreview(
  target: Target,
  fromDigest: string,
  toDigest: string,
  rows: readonly Row[],
  authorization: string | undefined,
  keys?: readonly string[],
): MigrationPreview {
  if (!authorization) throw new Failure("storage_unavailable")
  const selected = keys === undefined ? rows.map((row) => externalKey(row.key)) : [...keys].sort()
  const wanted = new Set(selected.map((key) => requireKey(key)))
  const chosen = keys === undefined ? rows : rows.filter((row) => wanted.has(externalKey(row.key)))
  if (wanted.size !== selected.length || chosen.length !== selected.length)
    throw new Failure("invalid_storage_selection")
  return {
    ...structuredClone(target),
    fromDigest,
    toDigest,
    keys: selected,
    keyCount: chosen.length,
    totalBytes: chosen.reduce((sum, row) => sum + rowBytes(row), 0),
    snapshotDigest: snapshot(rows).snapshotDigest,
    authorizationRevision: authorization,
  }
}
function response(value: unknown): PluginHostProtocol.Json {
  PluginHostProtocol.assertJson(value)
  if (jsonBytes(value) > PluginHostProtocol.limits.frameBytes - 4096) throw new Failure("storage_response_too_large")
  const id = "x".repeat(PluginHostProtocol.limits.id)
  PluginHostProtocol.encodeFrame({ v: 1, type: "result", instance: id, id, replyTo: id, inflight: id, payload: value })
  return value
}
function failure(error: unknown) {
  return error instanceof Failure ? error : new Failure("storage_unavailable")
}
function checked<A>(run: () => A) {
  return Effect.try({ try: run, catch: failure })
}
