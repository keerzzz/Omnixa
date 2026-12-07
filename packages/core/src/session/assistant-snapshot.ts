export * as SessionAssistantSnapshot from "./assistant-snapshot.js"

import path from "path"
import { eq } from "drizzle-orm"
import { Effect, Option, Result, Schema } from "effect"
import { lookup } from "mime-types"
import { AssistantContract } from "@omnixa/schema/assistant-contract"
import { AssistantPreset } from "@omnixa/schema/assistant-preset"
import { Composition } from "@omnixa/schema/composition"
import { ProductMode } from "@omnixa/schema/product-mode"
import { Skill } from "@omnixa/schema/skill"
import { FSUtil } from "@omnixa/util/fs-util"
import { AssetPlacement } from "../asset-placement.js"
import { CompositionDigest } from "../composition/digest.js"
import { SkillFile } from "../config/plugin/skill-file.js"
import type { Database } from "../database/database.js"
import { LocationMutation } from "../location-mutation.js"
import { MCPAsset } from "../mcp-asset.js"
import { PromptAsset } from "../prompt-asset.js"
import { AbsolutePath } from "../schema.js"
import { SkillAsset } from "../skill-asset.js"
import { SkillAssetPath } from "../skill-asset/path.js"
import type { SessionSchema } from "./schema.js"
import { SessionAssistantSnapshotTable } from "./sql.js"

type DatabaseService = Database.Interface["db"]

export const VIRTUAL_SKILL_PREFIX = "@assistant-skill/"
export const VIRTUAL_SKILL_ABS_PREFIX = "/virtual/assistant-skills/"

export class AssistantAdoptionError extends Schema.TaggedError<AssistantAdoptionError>()(
  "SessionAssistant.AdoptionError",
  {
    field: Schema.String,
    code: Schema.String,
    message: Schema.String,
  },
) {}

export class SnapshotMissingError extends Schema.TaggedError<SnapshotMissingError>()(
  "SessionAssistant.SnapshotMissing",
  {
    sessionID: Schema.String,
  },
) {
  override get message() {
    return `Assistant snapshot is missing for session ${this.sessionID}`
  }
}

export class SnapshotCorruptedError extends Schema.TaggedError<SnapshotCorruptedError>()(
  "SessionAssistant.SnapshotCorrupted",
  {
    sessionID: Schema.String,
    reason: Schema.String,
  },
) {
  override get message() {
    return `Assistant snapshot integrity check failed for session ${this.sessionID}: ${this.reason}`
  }
}

export type SnapshotReadError = SnapshotMissingError | SnapshotCorruptedError

export interface PrepareInput {
  readonly mode: ProductMode.ID
  readonly assistantAdoption?: AssistantContract.AdoptionInput
}

export interface PreparedAssistantAdoption {
  readonly assistantContract?: AssistantContract.Summary
  readonly frozenSnapshot?: AssistantContract.FrozenSnapshot
}

function failAdoption(field: string, code: string, message: string) {
  return new AssistantAdoptionError({ field, code, message })
}

function decodeUtf8Text(bytes: Uint8Array) {
  if (bytes.includes(0)) return undefined
  const decoder = new TextDecoder("utf-8", { fatal: true })
  const result = Result.try(() => decoder.decode(bytes))
  return Result.isSuccess(result) ? result.success : undefined
}

export function computeSnapshotDigest(input: {
  readonly source: AssistantContract.Summary["source"]
  readonly presetID?: string
  readonly presetTitle?: string
  readonly presetRevision?: AssistantPreset.Revision
  readonly recommendedAgent?: AssistantPreset.RecommendedAgent
  readonly guidance?: string
  readonly capabilities: AssistantPreset.Capabilities
  readonly prompts: ReadonlyArray<AssistantContract.FrozenPrompt>
  readonly skills: ReadonlyArray<AssistantContract.FrozenSkill>
  readonly mcps: ReadonlyArray<AssistantContract.FrozenMcp>
}): Composition.Digest {
  return CompositionDigest.computeDigest({
    contractVersion: 1,
    source: input.source,
    ...(input.presetID !== undefined ? { presetID: input.presetID } : {}),
    ...(input.presetTitle !== undefined ? { presetTitle: input.presetTitle } : {}),
    ...(input.presetRevision !== undefined ? { presetRevision: input.presetRevision } : {}),
    ...(input.recommendedAgent !== undefined ? { recommendedAgent: input.recommendedAgent } : {}),
    ...(input.guidance !== undefined ? { guidance: input.guidance } : {}),
    capabilities: input.capabilities,
    prompts: input.prompts,
    skills: input.skills,
    mcps: input.mcps,
  })
}

export function makeDefaultSnapshot(): AssistantContract.FrozenSnapshot {
  const capabilities: AssistantPreset.Capabilities = { ...AssistantPreset.defaultCapabilities }
  const snapshotDigest = computeSnapshotDigest({
    source: "default",
    capabilities,
    prompts: [],
    skills: [],
    mcps: [],
  })
  return {
    contract: {
      contractVersion: 1,
      source: "default",
      snapshotDigest,
    },
    capabilities,
    prompts: [],
    skills: [],
    mcps: [],
  }
}

export const prepare = Effect.fn("SessionAssistantSnapshot.prepare")(function* (input: PrepareInput) {
  if (input.mode !== "assistant") {
    if (input.assistantAdoption !== undefined) {
      return yield* failAdoption(
        "assistantAdoption",
        "assistant_mode_required",
        "Assistant adoption requires mode 'assistant'",
      )
    }
    return {
      assistantContract: undefined,
      frozenSnapshot: undefined,
    } satisfies PreparedAssistantAdoption
  }

  if (input.assistantAdoption === undefined) {
    const frozenSnapshot = makeDefaultSnapshot()
    return {
      assistantContract: frozenSnapshot.contract,
      frozenSnapshot,
    } satisfies PreparedAssistantAdoption
  }

  const adoption = input.assistantAdoption

  const presetData =
    adoption.source === "preset"
      ? yield* Effect.gen(function* () {
          const { AssistantPresetService } = yield* Effect.promise(() => import("../assistant-preset-service.js"))
          const assistantPresets = yield* AssistantPresetService.Service
          const preset = yield* assistantPresets
            .resolveForAdoption(adoption.presetID)
            .pipe(
              Effect.mapError((error) =>
                failAdoption(
                  "assistantAdoption.presetID",
                  error._tag,
                  error instanceof Error ? error.message : String(error),
                ),
              ),
            )
          if (adoption.presetRevision !== undefined && preset.revision !== adoption.presetRevision) {
            return yield* failAdoption(
              "assistantAdoption.presetRevision",
              "preset_revision_mismatch",
              `Assistant preset "${preset.id}" revision mismatch: expected ${adoption.presetRevision}, got ${preset.revision}`,
            )
          }
          return preset
        })
      : undefined

  const capabilities =
    adoption.capabilities ?? presetData?.capabilities ?? ({ ...AssistantPreset.defaultCapabilities } as const)
  const rawLinkedAssets = [...(adoption.linkedAssets ?? presetData?.linkedAssets ?? [])]
  const decodedLinkedAssets = yield* Schema.decodeUnknownEffect(Schema.Array(AssistantPreset.LinkedAssetRef))(
    rawLinkedAssets,
  ).pipe(
    Effect.mapError((error) =>
      failAdoption("assistantAdoption.linkedAssets", "invalid_linked_asset", `Invalid linkedAssets: ${String(error)}`),
    ),
  )

  const seenAssets = new Set<string>()
  for (const ref of decodedLinkedAssets) {
    const key = `${ref.kind}:${ref.target?.scope ?? "location"}:${ref.relativePath}`
    if (seenAssets.has(key)) {
      return yield* failAdoption(
        "assistantAdoption.linkedAssets",
        "duplicate_linked_asset",
        `Duplicate linked asset: ${key}`,
      )
    }
    seenAssets.add(key)
  }

  const frozenPrompts: AssistantContract.FrozenPrompt[] = []
  const frozenSkills: AssistantContract.FrozenSkill[] = []
  const frozenMcps: AssistantContract.FrozenMcp[] = []
  const seenSkillIDs = new Set<string>()

  if (decodedLinkedAssets.length > 0) {
    const promptAssets = yield* PromptAsset.Service
    const skillAssets = yield* SkillAsset.Service
    const mcpAssets = yield* MCPAsset.Service
    const fs = yield* FSUtil.Service
    const mutation = yield* LocationMutation.Service.pipe(
      Effect.provide(LocationMutation.layer),
      Effect.mapError((error) =>
        failAdoption(
          "assistantAdoption",
          "location_unavailable",
          error instanceof Error ? error.message : String(error),
        ),
      ),
    )
    const placementSources = { fs, mutation }
    const hasMcpRefs = decodedLinkedAssets.some((ref) => ref.kind === "mcp")
    const mcpFacts = hasMcpRefs
      ? yield* Effect.gen(function* () {
          const { McpConnection } = yield* Effect.promise(() => import("../mcp/connection.js"))
          const connections = yield* McpConnection.Service
          yield* mcpAssets
            .reload()
            .pipe(
              Effect.mapError((error) =>
                failAdoption("assistantAdoption.linkedAssets", "mcp_reload_failed", String(error)),
              ),
            )
          return yield* connections.facts()
        })
      : []

    for (const ref of decodedLinkedAssets) {
      if (ref.kind === "prompt") {
        const selected = yield* promptAssets
          .select(ref.target?.scope ?? "location")
          .pipe(
            Effect.mapError((error) =>
              failAdoption("assistantAdoption.linkedAssets", "prompt_scope_error", error.message),
            ),
          )
        if (ref.target) {
          const mismatch = AssetPlacement.targetMismatch(selected.target, ref.target)
          if (mismatch)
            return yield* failAdoption("assistantAdoption.linkedAssets", "prompt_target_mismatch", mismatch.message)
        }
        const asset = yield* selected
          .getByPath(ref.relativePath)
          .pipe(
            Effect.mapError(() =>
              failAdoption(
                "assistantAdoption.linkedAssets",
                "prompt_not_found",
                `Linked prompt asset not found: ${ref.relativePath}`,
              ),
            ),
          )
        if (asset.revision !== ref.revision) {
          return yield* failAdoption(
            "assistantAdoption.linkedAssets",
            "prompt_revision_mismatch",
            `Prompt "${ref.relativePath}" revision mismatch: expected ${ref.revision}, got ${asset.revision}`,
          )
        }
        frozenPrompts.push({
          name: asset.name,
          relativePath: asset.relativePath,
          revision: asset.revision,
          content: asset.template,
          ...(asset.target ? { target: asset.target } : {}),
        })
        continue
      }

      if (ref.kind === "skill") {
        const selected = yield* skillAssets
          .select(ref.target?.scope ?? "location")
          .pipe(
            Effect.mapError((error) =>
              failAdoption("assistantAdoption.linkedAssets", "skill_scope_error", error.message),
            ),
          )
        if (ref.target) {
          const mismatch = AssetPlacement.targetMismatch(selected.target, ref.target)
          if (mismatch)
            return yield* failAdoption("assistantAdoption.linkedAssets", "skill_target_mismatch", mismatch.message)
        }
        const asset = yield* selected
          .getByPath(ref.relativePath)
          .pipe(
            Effect.mapError(() =>
              failAdoption(
                "assistantAdoption.linkedAssets",
                "skill_not_found",
                `Linked skill asset not found: ${ref.relativePath}`,
              ),
            ),
          )
        if (asset.revision !== ref.revision) {
          return yield* failAdoption(
            "assistantAdoption.linkedAssets",
            "skill_revision_mismatch",
            `Skill "${ref.relativePath}" revision mismatch: expected ${ref.revision}, got ${asset.revision}`,
          )
        }
        const validatedRel = yield* Effect.try({
          try: () => SkillAssetPath.validateRelativePath(asset.relativePath),
          catch: (error) =>
            failAdoption(
              "assistantAdoption.linkedAssets",
              "invalid_skill_path",
              error instanceof Error ? error.message : String(error),
            ),
        })
        const ownerRoot = selected.target.root
        const filepath = path.resolve(ownerRoot, validatedRel)
        const skillID = SkillFile.id(ownerRoot, filepath)
        if (seenSkillIDs.has(skillID)) {
          return yield* failAdoption(
            "assistantAdoption.linkedAssets",
            "skill_id_conflict",
            `Linked skills resolve to duplicate Skill ID "${skillID}"`,
          )
        }
        seenSkillIDs.add(skillID)

        const helpers: AssistantContract.FrozenSkillHelper[] = []
        if (path.basename(filepath) === "SKILL.md") {
          const skillDir = path.dirname(filepath)
          const relDir = path.posix.dirname(validatedRel)
          const scannedHelpers = yield* fs
            .scan("**/*", { cwd: skillDir, absolute: true, include: "file", dot: true })
            .pipe(
              Effect.mapError((error) =>
                failAdoption("assistantAdoption.linkedAssets", "skill_helper_scan_failed", error.message),
              ),
            )
          const sortedHelpers = scannedHelpers
            .filter((candidate) => path.relative(skillDir, candidate).replaceAll("\\", "/") !== "SKILL.md")
            .toSorted((a, b) => a.localeCompare(b))
          for (const helperAbs of sortedHelpers) {
            const helperRel = path.relative(skillDir, helperAbs).replaceAll("\\", "/")
            const ownerRel = relDir === "." ? helperRel : `${relDir}/${helperRel}`
            const contained = yield* AssetPlacement.resolveWithin(ownerRoot, ownerRel, placementSources, "file").pipe(
              Effect.mapError((error) =>
                failAdoption("assistantAdoption.linkedAssets", "skill_helper_invalid", error.message),
              ),
            )
            const bytes = yield* fs
              .readFile(contained.absolute)
              .pipe(
                Effect.mapError((error) =>
                  failAdoption("assistantAdoption.linkedAssets", "skill_helper_read_failed", error.message),
                ),
              )
            const guessedMime = lookup(helperRel)
            const mime = typeof guessedMime === "string" ? guessedMime : undefined
            const utf8 = decodeUtf8Text(bytes)
            if (utf8 !== undefined) {
              helpers.push({
                relativePath: helperRel,
                content: utf8,
                encoding: "utf8",
                ...(mime ? { mime } : {}),
              })
            }
            if (utf8 === undefined) {
              helpers.push({
                relativePath: helperRel,
                content: Buffer.from(bytes).toString("base64"),
                encoding: "base64",
                ...(mime ? { mime } : { mime: "application/octet-stream" }),
              })
            }
          }
        }

        frozenSkills.push({
          id: skillID,
          name: Skill.Name.make(asset.name),
          description: asset.description,
          relativePath: validatedRel,
          revision: Composition.Revision.make(asset.revision),
          content: asset.content,
          ...(asset.target ? { target: asset.target } : {}),
          helpers,
        })
        continue
      }

      if (ref.kind === "mcp") {
        const asset = yield* mcpAssets
          .getByPath(ref.relativePath)
          .pipe(
            Effect.mapError(() =>
              failAdoption(
                "assistantAdoption.linkedAssets",
                "mcp_not_found",
                `Linked MCP asset not found: ${ref.relativePath}`,
              ),
            ),
          )
        if (asset.revision !== ref.revision) {
          return yield* failAdoption(
            "assistantAdoption.linkedAssets",
            "mcp_revision_mismatch",
            `MCP "${ref.relativePath}" revision mismatch: expected ${ref.revision}, got ${asset.revision}`,
          )
        }
        const fact = mcpFacts.find((item) => item.serverName === asset.name)
        if (
          !fact ||
          fact.ref.relativePath !== asset.relativePath ||
          fact.ref.revision !== asset.revision ||
          fact.health !== "ready" ||
          (fact.credentialStatus !== "available" && fact.credentialStatus !== "not-required")
        ) {
          return yield* failAdoption(
            "assistantAdoption.linkedAssets",
            "mcp_runtime_binding_unavailable",
            `MCP server "${asset.name}" must be connected, healthy, and match its asset revision before adoption`,
          )
        }
        frozenMcps.push({
          serverName: asset.name,
          relativePath: asset.relativePath,
          revision: Composition.Revision.make(asset.revision),
          transportFingerprint: fact.transportFingerprint,
          ...(fact.credentialRef !== undefined ? { credentialRef: fact.credentialRef } : {}),
          tools: [...fact.tools].toSorted(),
        })
      }
    }
  }

  const guidance = adoption.source === "ad-hoc" ? adoption.guidance : presetData?.guidance
  const recommendedAgent = presetData?.recommendedAgent
  const snapshotDigest = computeSnapshotDigest({
    source: adoption.source,
    ...(presetData
      ? { presetID: presetData.id, presetTitle: presetData.title, presetRevision: presetData.revision }
      : {}),
    ...(recommendedAgent !== undefined ? { recommendedAgent } : {}),
    ...(guidance !== undefined ? { guidance } : {}),
    capabilities,
    prompts: frozenPrompts,
    skills: frozenSkills,
    mcps: frozenMcps,
  })

  const contract: AssistantContract.Summary = {
    contractVersion: 1,
    source: adoption.source,
    ...(presetData
      ? { presetID: presetData.id, presetTitle: presetData.title, presetRevision: presetData.revision }
      : {}),
    ...(recommendedAgent !== undefined ? { recommendedAgent } : {}),
    snapshotDigest,
  }

  const frozenSnapshot: AssistantContract.FrozenSnapshot = {
    contract,
    ...(guidance !== undefined ? { guidance } : {}),
    capabilities,
    prompts: frozenPrompts,
    skills: frozenSkills,
    mcps: frozenMcps,
  }

  return {
    assistantContract: contract,
    frozenSnapshot,
  } satisfies PreparedAssistantAdoption
})

const encodeFrozenSnapshot = Schema.encodeSync(AssistantContract.FrozenSnapshot)
const decodeFrozenSnapshotOption = Schema.decodeUnknownOption(AssistantContract.FrozenSnapshot)

export const insert = Effect.fn("SessionAssistantSnapshot.insert")(function* (
  db: DatabaseService,
  sessionID: SessionSchema.ID,
  snapshot: AssistantContract.FrozenSnapshot,
  createdAt = Date.now(),
) {
  const encoded = encodeFrozenSnapshot(snapshot)
  yield* db
    .insert(SessionAssistantSnapshotTable)
    .values({
      session_id: sessionID,
      digest: CompositionDigest.computeDigest(encoded),
      data: encoded,
      time_created: createdAt,
    })
    .onConflictDoNothing()
    .run()
    .pipe(Effect.orDie)
})

export const read = Effect.fn("SessionAssistantSnapshot.read")(function* (
  db: DatabaseService,
  sessionID: SessionSchema.ID,
  expectedSummaryDigest?: Composition.Digest,
) {
  const row = yield* db
    .select()
    .from(SessionAssistantSnapshotTable)
    .where(eq(SessionAssistantSnapshotTable.session_id, sessionID))
    .get()
    .pipe(Effect.orDie)
  if (!row) {
    if (expectedSummaryDigest !== undefined) {
      return yield* new SnapshotMissingError({ sessionID })
    }
    return undefined
  }
  const actualRowDigest = CompositionDigest.computeDigest(row.data)
  if (actualRowDigest !== row.digest) {
    return yield* new SnapshotCorruptedError({ sessionID, reason: "row_digest_mismatch" })
  }
  const decoded = decodeFrozenSnapshotOption(row.data)
  if (Option.isNone(decoded)) {
    return yield* new SnapshotCorruptedError({ sessionID, reason: "decode_failed" })
  }
  const snapshot = decoded.value
  const recomputed = computeSnapshotDigest({
    source: snapshot.contract.source,
    presetID: snapshot.contract.presetID,
    presetTitle: snapshot.contract.presetTitle,
    presetRevision: snapshot.contract.presetRevision,
    recommendedAgent: snapshot.contract.recommendedAgent,
    guidance: snapshot.guidance,
    capabilities: snapshot.capabilities,
    prompts: snapshot.prompts,
    skills: snapshot.skills,
    mcps: snapshot.mcps,
  })
  if (recomputed !== snapshot.contract.snapshotDigest) {
    return yield* new SnapshotCorruptedError({ sessionID, reason: "contract_digest_mismatch" })
  }
  if (expectedSummaryDigest !== undefined && snapshot.contract.snapshotDigest !== expectedSummaryDigest) {
    return yield* new SnapshotCorruptedError({ sessionID, reason: "summary_digest_mismatch" })
  }
  return snapshot
})

export const readEffective = Effect.fn("SessionAssistantSnapshot.readEffective")(function* (
  db: DatabaseService,
  session: Pick<SessionSchema.Info, "id" | "mode" | "parentID" | "controller" | "assistantContract">,
  getSession?: (id: SessionSchema.ID) => Effect.Effect<SessionSchema.Info | undefined>,
) {
  if (session.mode !== "assistant") return undefined
  const direct = yield* read(db, session.id, session.assistantContract?.snapshotDigest)
  if (direct) return direct
  const rootID = session.controller?.kind === "child" ? session.controller.rootSessionID : session.parentID
  if (rootID && rootID !== session.id) {
    const parentInfo = getSession ? yield* getSession(rootID) : undefined
    const inherited = yield* read(db, rootID, parentInfo?.assistantContract?.snapshotDigest)
    if (inherited) return inherited
  }
  return makeDefaultSnapshot()
})

export const copy = Effect.fn("SessionAssistantSnapshot.copy")(function* (
  db: DatabaseService,
  sourceSessionID: SessionSchema.ID,
  targetSessionID: SessionSchema.ID,
  expectedSummaryDigest?: Composition.Digest,
  createdAt = Date.now(),
) {
  const verified = yield* read(db, sourceSessionID, expectedSummaryDigest)
  if (!verified) return
  yield* insert(db, targetSessionID, verified, createdAt)
})

export function virtualSkillDirectory(skillID: Skill.ID | string) {
  return `${VIRTUAL_SKILL_PREFIX}${skillID}`
}

export function toCatalogSkills(skills: ReadonlyArray<AssistantContract.FrozenSkill>): ReadonlyArray<Skill.Info> {
  return skills.map((skill) => ({
    id: skill.id,
    name: skill.name,
    description: skill.description,
    path: AbsolutePath.make(`/virtual/assistant-skills/${skill.id}/SKILL.md`),
    content: skill.content,
  }))
}

export function prepareFrozenSkillOutput(skill: AssistantContract.FrozenSkill) {
  const directory = virtualSkillDirectory(skill.id)
  const files = skill.helpers
    .map((helper) => `${directory}/${helper.relativePath}`)
    .toSorted((a, b) => a.localeCompare(b))
    .slice(0, 10)
  const output = [
    `<skill_content name="${skill.name}">`,
    `# Skill: ${skill.name}`,
    "",
    skill.content.trim(),
    "",
    `Base directory for this skill: ${directory}`,
    "Relative paths in this skill (e.g., scripts/, reference/) are relative to this base directory.",
    "Note: file list is sampled.",
    "",
    "<skill_files>",
    ...files.map((file) => `<file>${file}</file>`),
    "</skill_files>",
    "</skill_content>",
  ].join("\n")
  return { directory, output }
}

export function parseVirtualSkillPath(rawPath: string) {
  const normalized = rawPath.replaceAll("\\", "/")
  const prefix = normalized.startsWith(VIRTUAL_SKILL_PREFIX)
    ? VIRTUAL_SKILL_PREFIX
    : normalized.startsWith(VIRTUAL_SKILL_ABS_PREFIX)
      ? VIRTUAL_SKILL_ABS_PREFIX
      : normalized === "@assistant-skill" || normalized === "/virtual/assistant-skills"
        ? normalized
        : undefined
  if (!prefix) return undefined
  if (prefix === normalized) return { valid: false as const }
  const remainder = normalized.slice(prefix.length)
  if (remainder.length === 0 || remainder.startsWith("/")) return { valid: false as const }
  const cleanRemainder = remainder.endsWith("/") && remainder.length > 1 ? remainder.slice(0, -1) : remainder
  const segments = cleanRemainder.split("/")
  if (segments.some((part) => part === "" || part === "." || part === "..")) {
    return { valid: false as const }
  }
  const [skillID, ...rest] = segments
  if (!skillID) return { valid: false as const }
  return {
    valid: true as const,
    skillID,
    relativePath: rest.join("/"),
    canonical: `${VIRTUAL_SKILL_PREFIX}${segments.join("/")}`,
  }
}
