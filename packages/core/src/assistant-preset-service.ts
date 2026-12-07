export * as AssistantPresetService from "./assistant-preset-service"

import path from "path"
import { Context, Effect, Layer, Option, Result, Schema } from "effect"
import { AssistantPreset } from "@omnixa/schema/assistant-preset"
import { AbsolutePath, optional } from "@omnixa/schema/schema"
import { makeLocationNode } from "@omnixa/util/effect/app-node"
import { FSUtil } from "@omnixa/util/fs-util"
import { Global } from "@omnixa/util/global"
import { Hash } from "@omnixa/util/hash"
import { AssetPlacement } from "./asset-placement"
import { Bus } from "./bus"
import { ConfigMarkdown } from "./config/markdown"
import { FileMutation } from "./file-mutation"
import { Location } from "./location"
import { LocationMutation } from "./location-mutation"
import { AssistantPresetRegistry } from "./session/assistant-preset"
import { AssetYaml } from "./util/asset-yaml"

function failureMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function sameBytes(left: Uint8Array | null, right: Uint8Array | null) {
  if (left === null || right === null) return left === right
  if (left.length !== right.length) return false
  return left.every((byte, index) => byte === right[index])
}

export const Event = {
  Updated: Bus.ephemeral({
    type: "assistant.preset.updated",
    schema: {
      id: Schema.String,
    },
  }),
}

export class NotFoundError extends Schema.TaggedError<NotFoundError>()("AssistantPresetService.NotFound", {
  id: Schema.String,
  scope: Schema.optional(AssetPlacement.Scope),
  relativePath: Schema.optional(Schema.String),
}) {
  override get message() {
    return this.relativePath
      ? `Assistant preset not found: ${this.relativePath}`
      : `Unknown assistant preset: ${this.id}`
  }
}

export class BrokenOverrideError extends Schema.TaggedError<BrokenOverrideError>()(
  "AssistantPresetService.BrokenOverride",
  {
    id: Schema.String,
    scope: AssetPlacement.Scope,
    relativePath: Schema.String,
    errorTag: AssistantPreset.ErrorTag,
    reason: Schema.String,
  },
) {
  override get message() {
    return `Assistant preset "${this.id}" is broken in ${this.scope} scope (${this.relativePath}): ${this.reason}`
  }
}

export class DisabledError extends Schema.TaggedError<DisabledError>()("AssistantPresetService.Disabled", {
  id: Schema.String,
}) {
  override get message() {
    return `Assistant preset "${this.id}" is disabled`
  }
}

export class InvalidCandidateError extends Schema.TaggedError<InvalidCandidateError>()(
  "AssistantPresetService.InvalidCandidate",
  { reason: Schema.String },
) {
  override get message() {
    return this.reason
  }
}

export class StaleRevisionError extends Schema.TaggedError<StaleRevisionError>()(
  "AssistantPresetService.StaleRevision",
  {
    relativePath: Schema.String,
  },
) {
  override get message() {
    return `Stale revision for ${this.relativePath}`
  }
}

export class OverwriteRequiredError extends Schema.TaggedError<OverwriteRequiredError>()(
  "AssistantPresetService.OverwriteRequired",
  { relativePath: Schema.String },
) {
  override get message() {
    return `Overwrite required for ${this.relativePath}`
  }
}

export class ReadbackMismatchError extends Schema.TaggedError<ReadbackMismatchError>()(
  "AssistantPresetService.ReadbackMismatch",
  { relativePath: Schema.String },
) {
  override get message() {
    return `Readback mismatch for ${this.relativePath}`
  }
}

export class RollbackFailedError extends Schema.TaggedError<RollbackFailedError>()(
  "AssistantPresetService.RollbackFailed",
  {
    relativePath: Schema.String,
    reason: Schema.String,
  },
) {
  override get message() {
    return `Rollback failed for ${this.relativePath}: ${this.reason}`
  }
}

export class ConcurrentModificationError extends Schema.TaggedError<ConcurrentModificationError>()(
  "AssistantPresetService.ConcurrentModification",
  { relativePath: Schema.String },
) {
  override get message() {
    return `Concurrent modification of ${this.relativePath}`
  }
}

export class WriteFailedError extends Schema.TaggedError<WriteFailedError>()("AssistantPresetService.WriteFailed", {
  relativePath: Schema.String,
  reason: Schema.String,
}) {
  override get message() {
    return `Write failed for ${this.relativePath}: ${this.reason}`
  }
}

export type ReadError = NotFoundError | BrokenOverrideError | AssetPlacement.Error | FSUtil.Error
export type AdoptError = ReadError | DisabledError
export type ApplyError =
  | InvalidCandidateError
  | StaleRevisionError
  | OverwriteRequiredError
  | ReadbackMismatchError
  | RollbackFailedError
  | ConcurrentModificationError
  | WriteFailedError
  | AssetPlacement.Error
  | FSUtil.Error
export type RemoveError =
  | NotFoundError
  | InvalidCandidateError
  | StaleRevisionError
  | WriteFailedError
  | AssetPlacement.Error
  | FSUtil.Error
export type PreferenceError =
  | NotFoundError
  | BrokenOverrideError
  | InvalidCandidateError
  | WriteFailedError
  | AssetPlacement.Error
  | FSUtil.Error

const Frontmatter = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9_-]+$/)),
  title: Schema.String.check(Schema.isMinLength(1)),
  description: Schema.String,
  icon: Schema.String.pipe(optional),
  recommendedAgent: AssistantPreset.RecommendedAgent.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed("meta" as AssistantPreset.RecommendedAgent)),
  ),
  capabilities: AssistantPreset.Capabilities.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(AssistantPreset.defaultCapabilities)),
  ),
  linkedAssets: Schema.Array(AssistantPreset.LinkedAssetRef).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed([] as ReadonlyArray<AssistantPreset.LinkedAssetRef>)),
  ),
})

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

interface ContentQuery {
  readonly scope?: AssetPlacement.Scope
  readonly relativePath?: string
  readonly id?: string
}

export interface Interface {
  readonly list: () => Effect.Effect<AssistantPreset.ListResult, AssetPlacement.Error | FSUtil.Error>
  readonly get: (id: string) => Effect.Effect<AssistantPreset.Preset, ReadError>
  readonly resolveForAdoption: (id: string) => Effect.Effect<AssistantPreset.Preset, AdoptError>
  readonly content: (query: ContentQuery) => Effect.Effect<AssistantPreset.Preset, ReadError>
  readonly apply: (input: AssistantPreset.ApplyInput) => Effect.Effect<AssistantPreset.Preset, ApplyError>
  readonly remove: (input: AssistantPreset.RemoveInput) => Effect.Effect<void, RemoveError>
  readonly setPreferences: (
    input: AssistantPreset.PreferenceInput,
  ) => Effect.Effect<AssistantPreset.Preset, PreferenceError>
}

export class Service extends Context.Service<Service, Interface>()("@omnixa/v2/AssistantPresetService") {}

function validatePresetRelativePath(relativePath: string) {
  const normalized = relativePath.replaceAll("\\", "/")
  if (normalized.trim() === "" || normalized.startsWith("/") || normalized.endsWith("/")) {
    return new InvalidCandidateError({ reason: `Invalid preset path: ${relativePath}` })
  }
  const segments = normalized.split("/")
  if (segments.some((part) => part === "" || part === "." || part === "..")) {
    return new InvalidCandidateError({ reason: `Preset path must stay below assistant-presets root: ${relativePath}` })
  }
  const basename = path.posix.basename(normalized)
  if (!normalized.endsWith(".md") || basename === PREFERENCES_FILENAME || basename === IDENTITIES_FILENAME) {
    return new InvalidCandidateError({ reason: `Preset path must be a .md file: ${relativePath}` })
  }
  return normalized
}

function serializePresetMarkdown(candidate: AssistantPreset.Candidate) {
  const frontmatterObj: Record<string, unknown> = {
    id: candidate.id,
    title: candidate.title,
    description: candidate.description,
    ...(candidate.icon !== undefined ? { icon: candidate.icon } : {}),
    recommendedAgent: candidate.recommendedAgent,
    capabilities: candidate.capabilities,
    linkedAssets: candidate.linkedAssets,
  }
  const yaml = AssetYaml.stringify(frontmatterObj).trimEnd()
  return `---\n${yaml}\n---\n${candidate.guidance}\n`
}

function extractInvalidID(data?: Record<string, unknown>, rawText?: string) {
  if (data && typeof data.id === "string" && /^[a-zA-Z0-9_-]+$/.test(data.id.trim())) {
    return data.id.trim()
  }
  if (!rawText) return undefined
  const blockMatch = rawText.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!blockMatch?.[1]) return undefined
  const idMatch = blockMatch[1].match(
    /^\s*id\s*:\s*(?:"([a-zA-Z0-9_-]+)"|'([a-zA-Z0-9_-]+)'|([a-zA-Z0-9_-]+))\s*(?:#.*)?$/m,
  )
  return idMatch?.[1] ?? idMatch?.[2] ?? idMatch?.[3]
}

function sameStringRecord(left: Record<string, string>, right: Record<string, string>) {
  const leftKeys = Object.keys(left)
  const rightKeys = Object.keys(right)
  if (leftKeys.length !== rightKeys.length) return false
  return leftKeys.every((key) => left[key] === right[key])
}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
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
      AssetPlacement.resolve(scope, sources, undefined, "assistant-preset")

    const loadIdentities = Effect.fnUntraced(function* (root: AbsolutePath) {
      const target = yield* AssetPlacement.resolveWithin(root, IDENTITIES_FILENAME, sources, "file").pipe(Effect.result)
      if (Result.isFailure(target)) return { entries: {} as Record<string, string>, existed: false }
      const raw = yield* readBytes(target.success.absolute)
      if (!raw) return { entries: {} as Record<string, string>, existed: false }
      const text = new TextDecoder().decode(raw)
      const decoded = Schema.decodeUnknownOption(IdentitiesFileJson)(text)
      if (Option.isNone(decoded)) {
        yield* Effect.logWarning("Ignoring invalid assistant preset identities file", { path: target.success.absolute })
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
      const valid = new Map<string, AssistantPreset.Preset>()
      const invalid = new Map<string, AssistantPreset.InvalidEntry>()
      const byId = new Map<string, string[]>()
      const exists = yield* fs.existsSafe(root)
      if (!exists) return { valid, invalid, identities: {} as Record<string, string> }

      const identities = (yield* loadIdentities(root)).entries
      const scanned = yield* fs.scan("**/*.md", { cwd: root, absolute: true, include: "file", dot: false })
      const sortedFiles = scanned.toSorted((a, b) => a.localeCompare(b))
      for (const file of sortedFiles) {
        const relativePath = path.relative(root, file).replaceAll("\\", "/")
        const basename = path.posix.basename(relativePath)
        if (basename === PREFERENCES_FILENAME || basename === IDENTITIES_FILENAME) continue
        const slug = path.posix.basename(relativePath, ".md")
        const rememberedID = identities[relativePath]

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

        const frontmatter = Schema.decodeUnknownOption(Frontmatter)(parsed.data)
        if (Option.isNone(frontmatter)) {
          const parsedID = extractInvalidID(parsed.data, text)
          const id = parsedID ?? rememberedID ?? (slug.length > 0 ? slug : undefined)
          invalid.set(relativePath, {
            scope,
            relativePath,
            ...(id ? { id } : {}),
            errorTag: "bad_frontmatter",
            message: "Invalid assistant preset frontmatter, capabilities, or linkedAssets",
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
            message: "Assistant preset guidance body must not be empty",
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

        const revision = AssistantPreset.Revision.make(Hash.sha256(Buffer.from(raw)))
        valid.set(relativePath, {
          id: presetID,
          revision,
          title: frontmatter.value.title,
          description: frontmatter.value.description,
          ...(frontmatter.value.icon !== undefined ? { icon: frontmatter.value.icon } : {}),
          guidance: body,
          recommendedAgent: frontmatter.value.recommendedAgent,
          capabilities: frontmatter.value.capabilities,
          linkedAssets: [...frontmatter.value.linkedAssets],
          origin: scope,
          relativePath,
          pinned: false,
          enabled: true,
          content: parsed.content,
        })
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
        yield* Effect.logWarning("Ignoring invalid assistant preset preferences file", {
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

      const orderedScopes: Array<{ readonly scope: AssetPlacement.Scope; readonly root: AbsolutePath }> = []
      if (globalTarget.root !== locationTarget.root && globalTarget.root !== projectTarget.root) {
        orderedScopes.push({ scope: "global", root: globalTarget.root })
      }
      if (projectTarget.root !== locationTarget.root) {
        orderedScopes.push({ scope: "project", root: projectTarget.root })
      }
      orderedScopes.push({ scope: "location", root: locationTarget.root })

      const resolved = new Map<string, AssistantPreset.Preset>()
      const broken = new Map<string, AssistantPreset.InvalidEntry>()
      const allInvalid: AssistantPreset.InvalidEntry[] = []

      for (const preset of AssistantPresetRegistry.list()) {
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

      const applyPrefs = (preset: AssistantPreset.Preset): AssistantPreset.Preset => {
        const glob = globalPrefs[preset.id]
        const loc = locationPrefs[preset.id]
        return {
          ...preset,
          pinned: loc?.pinned ?? glob?.pinned ?? preset.pinned,
          enabled: loc?.enabled ?? glob?.enabled ?? preset.enabled,
        }
      }

      const withPrefs = new Map<string, AssistantPreset.Preset>()
      for (const [id, preset] of resolved.entries()) {
        withPrefs.set(id, applyPrefs(preset))
      }

      return { resolved: withPrefs, broken, invalid: allInvalid }
    })

    const stripContent = (preset: AssistantPreset.Preset): AssistantPreset.Preset => {
      const { content: _content, ...rest } = preset
      return rest
    }

    const list = Effect.fn("AssistantPresetService.list")(function* () {
      const catalog = yield* loadCatalog()
      return {
        presets: Array.from(catalog.resolved.values(), stripContent),
        invalid: catalog.invalid,
      }
    })

    const get = Effect.fn("AssistantPresetService.get")(function* (id: string) {
      const catalog = yield* loadCatalog()
      const broken = catalog.broken.get(id)
      if (broken) {
        return yield* new BrokenOverrideError({
          id,
          scope: broken.scope,
          relativePath: broken.relativePath,
          errorTag: broken.errorTag,
          reason: broken.message,
        })
      }
      const preset = catalog.resolved.get(id)
      if (!preset) return yield* new NotFoundError({ id })
      return stripContent(preset)
    })

    const resolveForAdoption = Effect.fn("AssistantPresetService.resolveForAdoption")(function* (id: string) {
      const preset = yield* get(id)
      if (!preset.enabled) return yield* new DisabledError({ id })
      return preset
    })

    const content = Effect.fn("AssistantPresetService.content")(function* (query: ContentQuery) {
      const catalog = yield* loadCatalog()
      if (query.scope !== undefined && query.relativePath !== undefined) {
        const relativePath = validatePresetRelativePath(query.relativePath)
        if (relativePath instanceof InvalidCandidateError) {
          return yield* new NotFoundError({
            id: query.id ?? relativePath.reason,
            scope: query.scope,
            relativePath: query.relativePath,
          })
        }
        const target = yield* resolveScopeTarget(query.scope)
        const scanned = yield* scanScope(query.scope, target.root)
        const inv = scanned.invalid.get(relativePath)
        if (inv) {
          return yield* new BrokenOverrideError({
            id: inv.id ?? path.posix.basename(relativePath, ".md"),
            scope: inv.scope,
            relativePath: inv.relativePath,
            errorTag: inv.errorTag,
            reason: inv.message,
          })
        }
        const found = scanned.valid.get(relativePath)
        if (!found) {
          return yield* new NotFoundError({
            id: query.id ?? path.posix.basename(relativePath, ".md"),
            scope: query.scope,
            relativePath,
          })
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
        return yield* new BrokenOverrideError({
          id: targetId,
          scope: broken.scope,
          relativePath: broken.relativePath,
          errorTag: broken.errorTag,
          reason: broken.message,
        })
      }
      const preset = catalog.resolved.get(targetId)
      if (!preset) return yield* new NotFoundError({ id: targetId })
      return preset
    })

    const rollback = Effect.fnUntraced(function* (
      relativePath: string,
      target: LocationMutation.Target,
      previous: Uint8Array | null,
      expected: Uint8Array,
    ) {
      const current = yield* readBytes(target.absolute).pipe(
        Effect.mapError(() => new RollbackFailedError({ relativePath, reason: "Cannot read rollback target" })),
      )
      if (!sameBytes(current, expected)) {
        yield* new ConcurrentModificationError({ relativePath })
        return
      }
      if (previous === null) {
        yield* files
          .remove({ target })
          .pipe(Effect.mapError((error) => new RollbackFailedError({ relativePath, reason: failureMessage(error) })))
      }
      if (previous !== null) {
        yield* files
          .writeAtomic({ target, content: previous })
          .pipe(Effect.mapError((error) => new RollbackFailedError({ relativePath, reason: failureMessage(error) })))
      }
      const restored = yield* readBytes(target.absolute).pipe(
        Effect.mapError(() => new RollbackFailedError({ relativePath, reason: "Cannot verify restored preset" })),
      )
      if (!sameBytes(restored, previous)) {
        yield* new RollbackFailedError({
          relativePath,
          reason: "Restored content differs from original preset file",
        })
      }
    })

    const apply = Effect.fn("AssistantPresetService.apply")(function* (input: AssistantPreset.ApplyInput) {
      const candidateCheck = Schema.decodeUnknownOption(AssistantPreset.Candidate)(input.candidate)
      if (Option.isNone(candidateCheck)) {
        return yield* new InvalidCandidateError({ reason: "Invalid assistant preset candidate" })
      }
      const candidate = candidateCheck.value
      const rawRelative = input.relativePath ?? `${candidate.id}.md`
      const validated = validatePresetRelativePath(rawRelative)
      if (validated instanceof InvalidCandidateError) return yield* validated

      const scopeTarget = yield* resolveScopeTarget(input.scope)
      const fileTarget = yield* AssetPlacement.resolveWithin(scopeTarget.root, validated, sources, "file")

      return yield* files.withLock([fileTarget.absolute])(
        Effect.uninterruptible(
          Effect.gen(function* () {
            const currentScope = yield* scanScope(input.scope, scopeTarget.root)
            for (const existing of currentScope.valid.values()) {
              if (existing.id === candidate.id && existing.relativePath !== validated) {
                return yield* new InvalidCandidateError({
                  reason: `Preset id "${candidate.id}" already exists at ${existing.relativePath} in ${input.scope} scope`,
                })
              }
            }

            const previous = yield* readBytes(fileTarget.absolute)
            const currentRevision =
              previous === null ? null : AssistantPreset.Revision.make(Hash.sha256(Buffer.from(previous)))

            if (input.baseRevision !== undefined) {
              if (currentRevision !== input.baseRevision)
                return yield* new StaleRevisionError({ relativePath: validated })
            }
            if (input.baseRevision === undefined && previous !== null && !input.overwrite) {
              return yield* new OverwriteRequiredError({ relativePath: validated })
            }

            const serialized = serializePresetMarkdown(candidate)
            const expected = new TextEncoder().encode(serialized)
            const writtenRevision = AssistantPreset.Revision.make(Hash.sha256(Buffer.from(expected)))

            yield* files
              .writeAtomic({ target: fileTarget, content: expected })
              .pipe(
                Effect.mapError(
                  (error) => new WriteFailedError({ relativePath: validated, reason: failureMessage(error) }),
                ),
              )

            const verified = yield* Effect.gen(function* () {
              const readBack = yield* readBytes(fileTarget.absolute).pipe(
                Effect.mapError(
                  (error) =>
                    new WriteFailedError({
                      relativePath: validated,
                      reason: `Readback failed: ${failureMessage(error)}`,
                    }),
                ),
              )
              if (!sameBytes(readBack, expected)) return yield* new ReadbackMismatchError({ relativePath: validated })
              const reScanned = yield* scanScope(input.scope, scopeTarget.root)
              const loaded = reScanned.valid.get(validated)
              if (!loaded || loaded.revision !== writtenRevision || loaded.id !== candidate.id) {
                return yield* new ReadbackMismatchError({ relativePath: validated })
              }
              return loaded
            }).pipe(Effect.tapError(() => rollback(validated, fileTarget, previous, expected)))

            yield* updateIdentityEntry(scopeTarget.root, validated, verified.id).pipe(
              Effect.mapError(
                (error) => new WriteFailedError({ relativePath: IDENTITIES_FILENAME, reason: failureMessage(error) }),
              ),
            )

            if (Option.isSome(eventsOpt)) {
              yield* eventsOpt.value.publish(Event.Updated, { id: verified.id })
            }
            const catalog = yield* loadCatalog()
            const resolved = catalog.resolved.get(verified.id)
            return resolved ? stripContent(resolved) : stripContent(verified)
          }),
        ),
      )
    })

    const remove = Effect.fn("AssistantPresetService.remove")(function* (input: AssistantPreset.RemoveInput) {
      const validated = validatePresetRelativePath(input.relativePath)
      if (validated instanceof InvalidCandidateError) {
        yield* validated
        return
      }

      const scopeTarget = yield* resolveScopeTarget(input.scope)
      const fileTarget = yield* AssetPlacement.resolveWithin(scopeTarget.root, validated, sources, "file")

      yield* files.withLock([fileTarget.absolute])(
        Effect.uninterruptible(
          Effect.gen(function* () {
            const current = yield* readBytes(fileTarget.absolute)
            if (current === null) {
              yield* new NotFoundError({
                id: path.posix.basename(validated, ".md"),
                scope: input.scope,
                relativePath: validated,
              })
              return
            }
            const currentRevision = AssistantPreset.Revision.make(Hash.sha256(Buffer.from(current)))
            if (input.baseRevision !== undefined && currentRevision !== input.baseRevision) {
              yield* new StaleRevisionError({ relativePath: validated })
              return
            }
            const knownBefore = yield* loadIdentities(scopeTarget.root)
            const removedID = knownBefore.entries[validated] ?? path.posix.basename(validated, ".md")
            yield* files
              .remove({ target: fileTarget })
              .pipe(
                Effect.mapError(
                  (error) => new WriteFailedError({ relativePath: validated, reason: failureMessage(error) }),
                ),
              )
            yield* updateIdentityEntry(scopeTarget.root, validated, undefined).pipe(Effect.ignore)
            if (Option.isSome(eventsOpt)) {
              yield* eventsOpt.value.publish(Event.Updated, { id: removedID })
            }
          }),
        ),
      )
    })

    const setPreferences = Effect.fn("AssistantPresetService.setPreferences")(function* (
      input: AssistantPreset.PreferenceInput,
    ) {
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
                Effect.mapError(
                  (error) =>
                    new WriteFailedError({ relativePath: PREFERENCES_FILENAME, reason: failureMessage(error) }),
                ),
              )
          }),
        ),
      )

      if (Option.isSome(eventsOpt)) {
        yield* eventsOpt.value.publish(Event.Updated, { id: input.id })
      }
      return yield* get(input.id)
    })

    return Service.of({ list, get, resolveForAdoption, content, apply, remove, setPreferences })
  }),
)

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [FSUtil.node, Location.node, LocationMutation.node, Global.node, FileMutation.node, Bus.node],
})
