export * as PresetServiceCore from "./service-core"

import path from "path"
import { Effect, Option, Result, Schema } from "effect"
import type { AbsolutePath } from "@omnixa/schema/schema"
import type { WorkflowAsset } from "@omnixa/schema/workflow-asset"
import { FSUtil } from "@omnixa/util/fs-util"
import { Global } from "@omnixa/util/global"
import { Hash } from "@omnixa/util/hash"
import { AssetPlacement } from "../asset-placement"
import { Bus } from "../bus"
import { ConfigMarkdown } from "../config/markdown"
import { FileMutation } from "../file-mutation"
import { Location } from "../location"
import { LocationMutation } from "../location-mutation"
import { extractInvalidID } from "./invalid-id"

const PreferenceEntry = Schema.Struct({
  pinned: Schema.optional(Schema.Boolean),
  enabled: Schema.optional(Schema.Boolean),
})
type PreferenceEntry = typeof PreferenceEntry.Type

const PreferencesFile = Schema.Record(Schema.String, PreferenceEntry)
const PreferencesFileJson = Schema.fromJsonString(PreferencesFile)

const IdentitiesFile = Schema.Record(Schema.String, Schema.String)
const IdentitiesFileJson = Schema.fromJsonString(IdentitiesFile)

const PREFERENCES_FILENAME = "_preferences.json"
const IDENTITIES_FILENAME = "_identities.json"

export type ErrorTag = "parse_error" | "bad_frontmatter" | "bad_body" | "id_conflict"

export interface InvalidEntry {
  readonly scope: AssetPlacement.Scope
  readonly relativePath: string
  readonly id?: string | undefined
  readonly errorTag: ErrorTag
  readonly message: string
}

export interface ContentQuery {
  readonly scope?: AssetPlacement.Scope
  readonly relativePath?: string
  readonly id?: string
}

export interface PresetRecord {
  readonly id: string
  readonly revision: WorkflowAsset.Revision
  readonly guidance: string
  readonly relativePath?: string | undefined
  readonly pinned: boolean
  readonly enabled: boolean
  readonly content?: string | undefined
}

export interface ApplyInput<Candidate> {
  readonly scope: AssetPlacement.Scope
  readonly relativePath?: string | undefined
  readonly candidate: Candidate
  readonly baseRevision?: WorkflowAsset.Revision | undefined
  readonly overwrite: boolean
}

export interface RemoveInput {
  readonly scope: AssetPlacement.Scope
  readonly relativePath: string
  readonly baseRevision?: WorkflowAsset.Revision | undefined
}

export interface PreferenceInput {
  readonly id: string
  readonly scope?: "global" | "location" | undefined
  readonly pinned?: boolean | undefined
  readonly enabled?: boolean | undefined
}

function failureMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function sameStringRecord(left: Record<string, string>, right: Record<string, string>) {
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  if (leftKeys.length !== rightKeys.length) return false
  return leftKeys.every((key) => left[key] === right[key])
}

function validatePresetRelativePath(relativePath: string, rootLabel: string) {
  const normalized = relativePath.replaceAll("\\", "/")
  if (normalized.trim() === "" || normalized.startsWith("/") || normalized.endsWith("/")) {
    return { ok: false as const, reason: `Invalid preset path: ${relativePath}` }
  }
  const segments = normalized.split("/")
  if (segments.some((part) => part === "" || part === "." || part === "..")) {
    return { ok: false as const, reason: `Preset path must stay below ${rootLabel} root: ${relativePath}` }
  }
  const basename = path.posix.basename(normalized)
  if (!normalized.endsWith(".md") || basename === PREFERENCES_FILENAME || basename === IDENTITIES_FILENAME) {
    return { ok: false as const, reason: `Preset path must be a .md file: ${relativePath}` }
  }
  return { ok: true as const, path: normalized }
}

export function make<
  Preset extends PresetRecord,
  Candidate extends { readonly id: string },
  Frontmatter extends { readonly id: string },
  NotFound,
  BrokenOverride,
  Disabled,
  InvalidCandidate,
  StaleRevision,
  OverwriteRequired,
  ReadbackMismatch,
  RollbackFailed,
  ConcurrentModification,
  WriteFailed,
>(options: {
  readonly serviceName: string
  readonly placementKind: "assistant-preset" | "work-preset"
  readonly rootLabel: string
  readonly presetLabel: string
  readonly publishUpdated: (bus: Bus.Interface, id: string) => Effect.Effect<unknown>
  readonly listBuiltins: () => ReadonlyArray<Preset>
  readonly makeRevision: (hash: string) => WorkflowAsset.Revision
  readonly decodeFrontmatter: (data: unknown) => Option.Option<Frontmatter>
  readonly decodeCandidate: (candidate: unknown) => Option.Option<Candidate>
  readonly buildPreset: (args: {
    readonly frontmatter: Frontmatter
    readonly revision: WorkflowAsset.Revision
    readonly body: string
    readonly content: string
    readonly scope: AssetPlacement.Scope
    readonly relativePath: string
  }) => Preset
  readonly serializeMarkdown: (candidate: Candidate) => string
  readonly stripContent: (preset: Preset) => Preset
  readonly messages: {
    readonly badFrontmatter: string
    readonly badBody: string
    readonly invalidCandidate: string
  }
  readonly errors: {
    readonly notFound: (args: {
      readonly id: string
      readonly scope?: AssetPlacement.Scope
      readonly relativePath?: string
    }) => NotFound
    readonly brokenOverride: (args: {
      readonly id: string
      readonly scope: AssetPlacement.Scope
      readonly relativePath: string
      readonly errorTag: ErrorTag
      readonly reason: string
    }) => BrokenOverride
    readonly disabled: (args: { readonly id: string }) => Disabled
    readonly invalidCandidate: (args: { readonly reason: string }) => InvalidCandidate
    readonly staleRevision: (args: { readonly relativePath: string }) => StaleRevision
    readonly overwriteRequired: (args: { readonly relativePath: string }) => OverwriteRequired
    readonly readbackMismatch: (args: { readonly relativePath: string }) => ReadbackMismatch
    readonly rollbackFailed: (args: { readonly relativePath: string; readonly reason: string }) => RollbackFailed
    readonly concurrentModification: (args: { readonly relativePath: string }) => ConcurrentModification
    readonly writeFailed: (args: { readonly relativePath: string; readonly reason: string }) => WriteFailed
  }
}) {
  return Effect.gen(function* () {
    const fs = yield* FSUtil.Service
    const location = yield* Location.Service
    const mutation = yield* LocationMutation.Service
    const global = yield* Global.Service
    const files = yield* FileMutation.Service
    const eventsOpt = yield* Effect.serviceOption(Bus.Service)

    const sources = { fs, mutation, location, global }

    const readBytes = (absolute: string) =>
      fs.readFile(absolute).pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(null)))

    const resolveScopeTarget = (scope: AssetPlacement.Scope) =>
      AssetPlacement.resolve(scope, sources, undefined, options.placementKind)

    const loadIdentities = Effect.fnUntraced(function* (root: AbsolutePath) {
      const target = yield* AssetPlacement.resolveWithin(root, IDENTITIES_FILENAME, sources, "file").pipe(Effect.result)
      if (Result.isFailure(target)) return { entries: {} as Record<string, string>, existed: false }
      const raw = yield* readBytes(target.success.absolute)
      if (!raw) return { entries: {} as Record<string, string>, existed: false }
      const text = new TextDecoder().decode(raw)
      const decoded = Schema.decodeUnknownOption(IdentitiesFileJson)(text)
      if (Option.isNone(decoded)) {
        yield* Effect.logWarning(`Ignoring invalid ${options.presetLabel} identities file`, {
          path: target.success.absolute,
        })
        return { entries: {} as Record<string, string>, existed: true }
      }
      return { entries: decoded.value, existed: true }
    })

    const updateIdentityEntry = Effect.fnUntraced(function* (
      root: AbsolutePath,
      relativePath: string,
      presetID?: string,
    ) {
      const target = yield* AssetPlacement.resolveWithin(root, IDENTITIES_FILENAME, sources, "file")
      return yield* files.withLock([target.absolute])(
        Effect.uninterruptible(
          Effect.gen(function* () {
            const loaded = yield* loadIdentities(root)
            const next = { ...loaded.entries }
            if (presetID === undefined) delete next[relativePath]
            if (presetID !== undefined) next[relativePath] = presetID
            if (sameStringRecord(loaded.entries, next)) return
            if (Object.keys(next).length === 0) {
              if (loaded.existed) yield* files.remove({ target }).pipe(Effect.ignore)
              return
            }
            const encoded = Schema.encodeSync(IdentitiesFileJson)(next)
            yield* files.writeAtomic({ target, content: `${encoded}\n` })
          }),
        ),
      )
    })

    const scanScope = Effect.fnUntraced(function* (scope: AssetPlacement.Scope, root: AbsolutePath) {
      const valid = new Map<string, Preset>()
      const invalid = new Map<string, InvalidEntry>()
      const byId = new Map<string, string[]>()
      const exists = yield* fs.existsSafe(root)
      if (!exists) return { valid, invalid, identities: {} as Record<string, string> }

      // Only explicit saves and removals change the durable identity ledger.
      const identities = (yield* loadIdentities(root)).entries
      const scanned = yield* fs.scan("**/*.md", { cwd: root, absolute: true, include: "file", dot: false })
      const sortedFiles = scanned.toSorted((a, b) => a.localeCompare(b))
      for (const file of sortedFiles) {
        const relativePath = path.relative(root, file).replaceAll("\\", "/")
        const basename = path.posix.basename(relativePath)
        if (basename === PREFERENCES_FILENAME || basename === IDENTITIES_FILENAME) continue
        const slug = path.posix.basename(relativePath, ".md")
        const rememberedID = identities[relativePath]

        // Enforce path containment and reject symlinks inside scope root.
        const contained = yield* AssetPlacement.resolveWithin(root, relativePath, sources, "file").pipe(Effect.result)
        if (Result.isFailure(contained)) {
          const id = rememberedID ?? (slug.length > 0 ? slug : undefined)
          invalid.set(relativePath, {
            scope,
            relativePath,
            ...(id ? { id } : {}),
            errorTag: "parse_error",
            message: failureMessage(contained.failure),
          })
          continue
        }

        const raw = yield* readBytes(contained.success.absolute)
        if (!raw) continue

        const text = new TextDecoder().decode(raw)
        const parsed = ConfigMarkdown.parseOption(text)
        if (!parsed || Object.keys(parsed.data).length === 0) {
          const parsedID = extractInvalidID(undefined, text)
          const id = parsedID ?? rememberedID ?? (slug.length > 0 ? slug : undefined)
          invalid.set(relativePath, {
            scope,
            relativePath,
            ...(id ? { id } : {}),
            errorTag: "parse_error",
            message: "Failed to parse YAML frontmatter",
          })
          continue
        }

        const frontmatter = options.decodeFrontmatter(parsed.data)
        if (Option.isNone(frontmatter)) {
          const parsedID = extractInvalidID(parsed.data, text)
          const id = parsedID ?? rememberedID ?? (slug.length > 0 ? slug : undefined)
          invalid.set(relativePath, {
            scope,
            relativePath,
            ...(id ? { id } : {}),
            errorTag: "bad_frontmatter",
            message: options.messages.badFrontmatter,
          })
          continue
        }

        const body = parsed.content.trim()
        if (body.length === 0) {
          invalid.set(relativePath, {
            scope,
            relativePath,
            id: frontmatter.value.id,
            errorTag: "bad_body",
            message: options.messages.badBody,
          })
          continue
        }

        const presetID = frontmatter.value.id
        const conflicts = byId.get(presetID)
        if (conflicts) {
          conflicts.push(relativePath)
          for (const conflictPath of conflicts) {
            valid.delete(conflictPath)
            invalid.set(conflictPath, {
              scope,
              relativePath: conflictPath,
              id: presetID,
              errorTag: "id_conflict",
              message: `Duplicate preset id "${presetID}" in ${scope} scope`,
            })
          }
          continue
        }
        byId.set(presetID, [relativePath])

        const revision = options.makeRevision(Hash.sha256(Buffer.from(raw)))
        valid.set(
          relativePath,
          options.buildPreset({
            frontmatter: frontmatter.value,
            revision,
            body,
            content: parsed.content,
            scope,
            relativePath,
          }),
        )
      }

      return { valid, invalid, identities }
    })

    const loadPreferences = Effect.fnUntraced(function* (root: AbsolutePath) {
      const target = yield* AssetPlacement.resolveWithin(root, PREFERENCES_FILENAME, sources, "file").pipe(
        Effect.result,
      )
      if (Result.isFailure(target)) return {} as Record<string, PreferenceEntry>
      const raw = yield* readBytes(target.success.absolute)
      if (!raw) return {} as Record<string, PreferenceEntry>
      const text = new TextDecoder().decode(raw)
      const decoded = Schema.decodeUnknownOption(PreferencesFileJson)(text)
      if (Option.isNone(decoded)) {
        yield* Effect.logWarning(`Ignoring invalid ${options.presetLabel} preferences file`, {
          path: target.success.absolute,
        })
        return {} as Record<string, PreferenceEntry>
      }
      return decoded.value
    })

    const loadCatalog = Effect.fnUntraced(function* () {
      const globalTarget = yield* resolveScopeTarget("global")
      const projectTarget = yield* resolveScopeTarget("project")
      const locationTarget = yield* resolveScopeTarget("location")

      // Deduplicate scopes that map to the same directory (location > project > global).
      const orderedScopes: Array<{ readonly scope: AssetPlacement.Scope; readonly root: AbsolutePath }> = []
      if (globalTarget.root !== locationTarget.root && globalTarget.root !== projectTarget.root) {
        orderedScopes.push({ scope: "global", root: globalTarget.root })
      }
      if (projectTarget.root !== locationTarget.root) {
        orderedScopes.push({ scope: "project", root: projectTarget.root })
      }
      orderedScopes.push({ scope: "location", root: locationTarget.root })

      const resolved = new Map<string, Preset>()
      const broken = new Map<string, InvalidEntry>()
      const allInvalid: InvalidEntry[] = []

      for (const preset of options.listBuiltins()) {
        resolved.set(preset.id, { ...preset, content: preset.guidance })
      }

      for (const entry of orderedScopes) {
        const scanned = yield* scanScope(entry.scope, entry.root)
        for (const preset of scanned.valid.values()) {
          resolved.set(preset.id, preset)
          broken.delete(preset.id)
        }
        for (const inv of scanned.invalid.values()) {
          allInvalid.push(inv)
          const slug = path.posix.basename(inv.relativePath, ".md")
          const mappedID = scanned.identities[inv.relativePath]
          const ids = new Set([inv.id, mappedID, slug].filter((value): value is string => Boolean(value)))
          for (const brokenId of ids) {
            resolved.delete(brokenId)
            broken.set(brokenId, inv)
          }
        }
      }

      const globalPrefs = yield* loadPreferences(globalTarget.root)
      const locationPrefs = locationTarget.root === globalTarget.root ? {} : yield* loadPreferences(locationTarget.root)

      const applyPrefs = (preset: Preset): Preset => {
        const glob = globalPrefs[preset.id]
        const loc = locationPrefs[preset.id]
        return {
          ...preset,
          pinned: loc?.pinned ?? glob?.pinned ?? preset.pinned,
          enabled: loc?.enabled ?? glob?.enabled ?? preset.enabled,
        }
      }

      const withPrefs = new Map<string, Preset>()
      for (const [id, preset] of resolved.entries()) {
        withPrefs.set(id, applyPrefs(preset))
      }

      return { resolved: withPrefs, broken, invalid: allInvalid }
    })

    const list = Effect.fn(`${options.serviceName}.list`)(function* () {
      const catalog = yield* loadCatalog()
      return {
        presets: Array.from(catalog.resolved.values(), options.stripContent),
        invalid: catalog.invalid,
      }
    })

    const get = Effect.fn(`${options.serviceName}.get`)(function* (id: string) {
      const catalog = yield* loadCatalog()
      const broken = catalog.broken.get(id)
      if (broken) {
        return yield* Effect.fail(
          options.errors.brokenOverride({
            id,
            scope: broken.scope,
            relativePath: broken.relativePath,
            errorTag: broken.errorTag,
            reason: broken.message,
          }),
        )
      }
      const preset = catalog.resolved.get(id)
      if (!preset) return yield* Effect.fail(options.errors.notFound({ id }))
      return options.stripContent(preset)
    })

    const resolveForAdoption = Effect.fn(`${options.serviceName}.resolveForAdoption`)(function* (id: string) {
      const preset = yield* get(id)
      if (!preset.enabled) return yield* Effect.fail(options.errors.disabled({ id }))
      return preset
    })

    const content = Effect.fn(`${options.serviceName}.content`)(function* (query: ContentQuery) {
      const catalog = yield* loadCatalog()
      if (query.scope !== undefined && query.relativePath !== undefined) {
        const validated = validatePresetRelativePath(query.relativePath, options.rootLabel)
        if (!validated.ok) {
          return yield* Effect.fail(
            options.errors.notFound({
              id: query.id ?? validated.reason,
              scope: query.scope,
              relativePath: query.relativePath,
            }),
          )
        }
        const relativePath = validated.path
        const target = yield* resolveScopeTarget(query.scope)
        const scanned = yield* scanScope(query.scope, target.root)
        const inv = scanned.invalid.get(relativePath)
        if (inv) {
          return yield* Effect.fail(
            options.errors.brokenOverride({
              id: inv.id ?? path.posix.basename(relativePath, ".md"),
              scope: inv.scope,
              relativePath: inv.relativePath,
              errorTag: inv.errorTag,
              reason: inv.message,
            }),
          )
        }
        const found = scanned.valid.get(relativePath)
        if (!found) {
          return yield* Effect.fail(
            options.errors.notFound({
              id: query.id ?? path.posix.basename(relativePath, ".md"),
              scope: query.scope,
              relativePath,
            }),
          )
        }
        const resolvedById = catalog.resolved.get(found.id)
        return {
          ...found,
          pinned: resolvedById?.pinned ?? found.pinned,
          enabled: resolvedById?.enabled ?? found.enabled,
        }
      }
      const targetId = query.id ?? ""
      const broken = catalog.broken.get(targetId)
      if (broken) {
        return yield* Effect.fail(
          options.errors.brokenOverride({
            id: targetId,
            scope: broken.scope,
            relativePath: broken.relativePath,
            errorTag: broken.errorTag,
            reason: broken.message,
          }),
        )
      }
      const preset = catalog.resolved.get(targetId)
      if (!preset) return yield* Effect.fail(options.errors.notFound({ id: targetId }))
      return preset
    })

    const rollback = Effect.fnUntraced(function* (
      relativePath: string,
      target: LocationMutation.Target,
      previous: Uint8Array | null,
      expected: Uint8Array,
    ) {
      const current = yield* readBytes(target.absolute).pipe(
        Effect.mapError(() => options.errors.rollbackFailed({ relativePath, reason: "Cannot read rollback target" })),
      )
      if (!FileMutation.sameBytes(current, expected)) {
        yield* Effect.fail(options.errors.concurrentModification({ relativePath }))
        return
      }
      if (previous === null) {
        yield* files
          .remove({ target })
          .pipe(
            Effect.mapError((error) => options.errors.rollbackFailed({ relativePath, reason: failureMessage(error) })),
          )
      }
      if (previous !== null) {
        yield* files
          .writeAtomic({ target, content: previous })
          .pipe(
            Effect.mapError((error) => options.errors.rollbackFailed({ relativePath, reason: failureMessage(error) })),
          )
      }
      const restored = yield* readBytes(target.absolute).pipe(
        Effect.mapError(() => options.errors.rollbackFailed({ relativePath, reason: "Cannot verify restored preset" })),
      )
      if (!FileMutation.sameBytes(restored, previous)) {
        yield* Effect.fail(
          options.errors.rollbackFailed({
            relativePath,
            reason: "Restored content differs from original preset file",
          }),
        )
      }
    })

    const apply = Effect.fn(`${options.serviceName}.apply`)(function* (input: ApplyInput<Candidate>) {
      const candidateCheck = options.decodeCandidate(input.candidate)
      if (Option.isNone(candidateCheck)) {
        return yield* Effect.fail(options.errors.invalidCandidate({ reason: options.messages.invalidCandidate }))
      }
      const candidate = candidateCheck.value
      const rawRelative = input.relativePath ?? `${candidate.id}.md`
      const validated = validatePresetRelativePath(rawRelative, options.rootLabel)
      if (!validated.ok) return yield* Effect.fail(options.errors.invalidCandidate({ reason: validated.reason }))
      const relativePath = validated.path

      const scopeTarget = yield* resolveScopeTarget(input.scope)
      const fileTarget = yield* AssetPlacement.resolveWithin(scopeTarget.root, relativePath, sources, "file")

      return yield* files.withLock([fileTarget.absolute])(
        Effect.uninterruptible(
          Effect.gen(function* () {
            const currentScope = yield* scanScope(input.scope, scopeTarget.root)
            for (const existing of currentScope.valid.values()) {
              if (existing.id === candidate.id && existing.relativePath !== relativePath) {
                return yield* Effect.fail(
                  options.errors.invalidCandidate({
                    reason: `Preset id "${candidate.id}" already exists at ${existing.relativePath} in ${input.scope} scope`,
                  }),
                )
              }
            }

            const previous = yield* readBytes(fileTarget.absolute)
            const currentRevision = previous === null ? null : options.makeRevision(Hash.sha256(Buffer.from(previous)))

            if (input.baseRevision !== undefined) {
              if (currentRevision !== input.baseRevision)
                return yield* Effect.fail(options.errors.staleRevision({ relativePath }))
            }
            if (input.baseRevision === undefined && previous !== null && !input.overwrite) {
              return yield* Effect.fail(options.errors.overwriteRequired({ relativePath }))
            }

            const serialized = options.serializeMarkdown(candidate)
            const expected = new TextEncoder().encode(serialized)
            const writtenRevision = options.makeRevision(Hash.sha256(Buffer.from(expected)))

            yield* files
              .writeAtomic({ target: fileTarget, content: expected })
              .pipe(
                Effect.mapError((error) => options.errors.writeFailed({ relativePath, reason: failureMessage(error) })),
              )

            const verified = yield* Effect.gen(function* () {
              const readBack = yield* readBytes(fileTarget.absolute).pipe(
                Effect.mapError((error) =>
                  options.errors.writeFailed({
                    relativePath,
                    reason: `Readback failed: ${failureMessage(error)}`,
                  }),
                ),
              )
              if (!FileMutation.sameBytes(readBack, expected))
                return yield* Effect.fail(options.errors.readbackMismatch({ relativePath }))
              const reScanned = yield* scanScope(input.scope, scopeTarget.root)
              const loaded = reScanned.valid.get(relativePath)
              if (!loaded || loaded.revision !== writtenRevision || loaded.id !== candidate.id) {
                return yield* Effect.fail(options.errors.readbackMismatch({ relativePath }))
              }
              return loaded
            }).pipe(Effect.tapError(() => rollback(relativePath, fileTarget, previous, expected)))

            yield* updateIdentityEntry(scopeTarget.root, relativePath, verified.id).pipe(
              Effect.mapError((error) =>
                options.errors.writeFailed({ relativePath: IDENTITIES_FILENAME, reason: failureMessage(error) }),
              ),
            )

            if (Option.isSome(eventsOpt)) {
              yield* options.publishUpdated(eventsOpt.value, verified.id)
            }
            const catalog = yield* loadCatalog()
            const resolved = catalog.resolved.get(verified.id)
            return resolved ? options.stripContent(resolved) : options.stripContent(verified)
          }),
        ),
      )
    })

    const remove = Effect.fn(`${options.serviceName}.remove`)(function* (input: RemoveInput) {
      const validated = validatePresetRelativePath(input.relativePath, options.rootLabel)
      if (!validated.ok) {
        yield* Effect.fail(options.errors.invalidCandidate({ reason: validated.reason }))
        return
      }
      const relativePath = validated.path

      const scopeTarget = yield* resolveScopeTarget(input.scope)
      const fileTarget = yield* AssetPlacement.resolveWithin(scopeTarget.root, relativePath, sources, "file")

      yield* files.withLock([fileTarget.absolute])(
        Effect.uninterruptible(
          Effect.gen(function* () {
            const current = yield* readBytes(fileTarget.absolute)
            if (current === null) {
              yield* Effect.fail(
                options.errors.notFound({
                  id: path.posix.basename(relativePath, ".md"),
                  scope: input.scope,
                  relativePath,
                }),
              )
              return
            }
            const currentRevision = options.makeRevision(Hash.sha256(Buffer.from(current)))
            if (input.baseRevision !== undefined && currentRevision !== input.baseRevision) {
              yield* Effect.fail(options.errors.staleRevision({ relativePath }))
              return
            }
            const knownBefore = yield* loadIdentities(scopeTarget.root)
            const removedID = knownBefore.entries[relativePath] ?? path.posix.basename(relativePath, ".md")
            yield* files
              .remove({ target: fileTarget })
              .pipe(
                Effect.mapError((error) => options.errors.writeFailed({ relativePath, reason: failureMessage(error) })),
              )
            yield* updateIdentityEntry(scopeTarget.root, relativePath, undefined).pipe(Effect.ignore)
            if (Option.isSome(eventsOpt)) {
              yield* options.publishUpdated(eventsOpt.value, removedID)
            }
          }),
        ),
      )
    })

    const setPreferences = Effect.fn(`${options.serviceName}.setPreferences`)(function* (input: PreferenceInput) {
      yield* get(input.id)
      const targetScope = input.scope ?? "location"
      const scopeTarget = yield* resolveScopeTarget(targetScope)
      const prefTarget = yield* AssetPlacement.resolveWithin(scopeTarget.root, PREFERENCES_FILENAME, sources, "file")

      yield* files.withLock([prefTarget.absolute])(
        Effect.uninterruptible(
          Effect.gen(function* () {
            const current = yield* loadPreferences(scopeTarget.root)
            const prevEntry = current[input.id] ?? {}
            const nextEntry: PreferenceEntry = {
              ...prevEntry,
              ...(input.pinned === undefined ? {} : { pinned: input.pinned }),
              ...(input.enabled === undefined ? {} : { enabled: input.enabled }),
            }
            const nextMap = { ...current, [input.id]: nextEntry }
            const encoded = Schema.encodeSync(PreferencesFileJson)(nextMap)
            yield* files
              .writeAtomic({ target: prefTarget, content: `${encoded}\n` })
              .pipe(
                Effect.mapError((error) =>
                  options.errors.writeFailed({ relativePath: PREFERENCES_FILENAME, reason: failureMessage(error) }),
                ),
              )
          }),
        ),
      )

      if (Option.isSome(eventsOpt)) {
        yield* options.publishUpdated(eventsOpt.value, input.id)
      }
      return yield* get(input.id)
    })

    return { list, get, resolveForAdoption, content, apply, remove, setPreferences }
  })
}
