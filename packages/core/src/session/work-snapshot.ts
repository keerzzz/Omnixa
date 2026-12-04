export * as SessionWorkSnapshot from "./work-snapshot.js"

import { eq } from "drizzle-orm"
import { Effect, Option, Schema } from "effect"
import { Composition } from "@omnixa/schema/composition"
import { ProductMode } from "@omnixa/schema/product-mode"
import { WorkContract } from "@omnixa/schema/work-contract"
import { WorkPreset } from "@omnixa/schema/work-preset"
import { validateGraph } from "@omnixa/schema/workflow-asset"
import { Agent } from "../agent.js"
import { AgentAsset } from "../agent-asset.js"
import { AgentAssetBridge } from "../agent/asset-bridge.js"
import { AssetPlacement } from "../asset-placement.js"
import { CommandAsset } from "../command-asset.js"
import { CompositionResolver } from "../composition-resolver.js"
import { CompositionDigest } from "../composition/digest.js"
import type { Database } from "../database/database.js"
import { MCPAsset } from "../mcp-asset.js"
import { McpConnection } from "../mcp/connection.js"
import { PromptAsset } from "../prompt-asset.js"
import { SkillAsset } from "../skill-asset.js"
import { WorkPresetService } from "../work-preset-service.js"
import { WorkflowAsset } from "../workflow-asset.js"
import type { SessionSchema } from "./schema.js"
import { SessionWorkSnapshotTable } from "./sql.js"

type DatabaseService = Database.Interface["db"]

export class WorkAdoptionError extends Schema.TaggedError<WorkAdoptionError>()("SessionWork.AdoptionError", {
  field: Schema.String,
  code: Schema.String,
  message: Schema.String,
}) {}

export function isWorkflowBound(contract?: WorkContract.Snapshot) {
  if (!contract) return false
  if (contract.source === "workflow") return true
  return contract.linkedAssets?.some((asset) => asset.kind === "workflow") ?? false
}

export function coordinator(contract?: WorkContract.Snapshot) {
  return contract?.coordinator ?? "meta"
}

export interface PrepareInput {
  readonly mode: ProductMode.ID
  readonly agent?: Agent.ID
  readonly presetCategoryId?: WorkPreset.Category
  readonly workContract?: WorkContract.Snapshot
  readonly workAdoption?: WorkContract.AdoptionInput
  readonly linkedAssets?: ReadonlyArray<Composition.AssetRef>
}

export interface PreparedWorkAdoption {
  readonly presetCategoryId?: WorkPreset.Category
  readonly workContract?: WorkContract.Snapshot
  readonly frozenSnapshot?: WorkContract.FrozenSnapshot
}

function failAdoption(field: string, code: string, message: string) {
  return new WorkAdoptionError({ field, code, message })
}

export const prepare = Effect.fn("SessionWorkSnapshot.prepare")(function* (input: PrepareInput) {
  if (input.mode !== "work") {
    if (input.workAdoption || input.workContract || input.linkedAssets?.length) {
      return yield* failAdoption(
        "workAdoption",
        "work_mode_required",
        "Work adoption and work contracts require mode 'work'",
      )
    }
    return {
      presetCategoryId: input.presetCategoryId,
      workContract: undefined,
      frozenSnapshot: undefined,
    } satisfies PreparedWorkAdoption
  }

  const adoption = yield* normalizeAdoptionInput(input)
  if (!adoption) {
    return {
      presetCategoryId: input.presetCategoryId,
      workContract: undefined,
      frozenSnapshot: undefined,
    } satisfies PreparedWorkAdoption
  }

  const workPresets = yield* WorkPresetService.Service
  const promptAssets = yield* PromptAsset.Service
  const skillAssets = yield* SkillAsset.Service
  const commandAssets = yield* CommandAsset.Service
  const mcpAssets = yield* MCPAsset.Service
  const workflowAssets = yield* WorkflowAsset.Service
  const agentAssets = yield* AgentAsset.Service
  const connections = yield* McpConnection.Service
  const runtimeAgents = yield* Agent.Service
  const resolverOpt = yield* Effect.serviceOption(CompositionResolver.Service)

  const presetData =
    adoption.source === "preset"
      ? yield* Effect.gen(function* () {
          const preset = yield* workPresets
            .resolveForAdoption(adoption.presetID)
            .pipe(
              Effect.mapError((error) =>
                failAdoption(
                  "workAdoption.presetID",
                  error._tag,
                  error instanceof Error ? error.message : String(error),
                ),
              ),
            )
          if (adoption.presetRevision !== undefined && preset.revision !== adoption.presetRevision) {
            return yield* failAdoption(
              "workAdoption.presetRevision",
              "preset_revision_mismatch",
              `Work preset "${preset.id}" revision mismatch: expected ${adoption.presetRevision}, got ${preset.revision}`,
            )
          }
          return preset
        })
      : undefined

  const presetID = presetData?.id
  const presetTitle = presetData?.title
  const presetRevision = presetData?.revision
  const presetCategoryId = input.presetCategoryId ?? presetData?.category
  const guidance = presetData?.guidance
  const questions = presetData ? [...presetData.questions] : undefined
  const recommendedAgent = input.workContract?.recommendedAgent ?? presetData?.recommendedAgent
  const requireReview = presetData?.requireReview === true || input.workContract?.requireReview === true
  const resolvedOutput =
    adoption.output ?? (presetData ? { outputType: presetData.outputType, artifact: presetData.artifact } : undefined)
  const linkedAssets = [...(adoption.linkedAssets ?? input.linkedAssets ?? presetData?.linkedAssets ?? [])]

  const decodedLinkedAssets = yield* Schema.decodeUnknownEffect(Schema.Array(Composition.AssetRef))(linkedAssets).pipe(
    Effect.mapError((error) =>
      failAdoption("linkedAssets", "invalid_linked_asset", `Invalid linkedAssets: ${String(error)}`),
    ),
  )

  const seenAssets = new Set<string>()
  for (const ref of decodedLinkedAssets) {
    const key = `${ref.kind}:${ref.target?.scope ?? "location"}:${ref.relativePath}`
    if (seenAssets.has(key)) {
      return yield* failAdoption("linkedAssets", "duplicate_linked_asset", `Duplicate linked asset: ${key}`)
    }
    seenAssets.add(key)
  }

  const workflowRefs: Composition.WorkflowRef[] = [
    ...(adoption.source === "workflow" ? [adoption.workflow] : []),
    ...decodedLinkedAssets.filter((ref): ref is Composition.WorkflowRef => ref.kind === "workflow"),
  ]
  const effectiveAgent =
    input.agent ?? (workflowRefs.length > 0 ? input.workContract?.coordinator : undefined) ?? "meta"
  if (workflowRefs.length > 0 && effectiveAgent !== "meta" && effectiveAgent !== "work-orchestrator") {
    return yield* failAdoption(
      "agent",
      "work_workflow_coordinator_invalid",
      "Work sessions binding a formal workflow must use 'meta' or 'work-orchestrator'",
    )
  }

  const frozenPrompts: WorkContract.FrozenPrompt[] = []
  const frozenSkills: Composition.SnapshotSkillData[] = []
  const frozenCommands: WorkContract.FrozenCommand[] = []
  const frozenMcps: WorkContract.FrozenMcp[] = []
  const frozenAgentsMap = new Map<string, WorkContract.FrozenAgent>()

  yield* Effect.all([workflowAssets.reload(), agentAssets.reload(), mcpAssets.reload()], {
    concurrency: "unbounded",
  }).pipe(Effect.mapError((error) => failAdoption("linkedAssets", "asset_reload_failed", String(error))))

  const allAgentAssets = yield* agentAssets.list()
  const allRuntimeAgents = yield* runtimeAgents.list()
  const knownAgentNames = new Set([
    ...allAgentAssets.map((item) => item.name),
    ...allRuntimeAgents.map((item) => item.id),
  ])

  const freezeAgentByRef = Effect.fnUntraced(function* (ref: Composition.AgentRef) {
    const asset = yield* agentAssets
      .getByPath(ref.relativePath)
      .pipe(
        Effect.mapError(() =>
          failAdoption("linkedAssets", "agent_not_found", `Linked agent asset not found: ${ref.relativePath}`),
        ),
      )
    if (asset.revision !== ref.revision) {
      yield* failAdoption(
        "linkedAssets",
        "agent_revision_mismatch",
        `Agent "${ref.relativePath}" revision mismatch: expected ${ref.revision}, got ${asset.revision}`,
      )
      return
    }
    frozenAgentsMap.set(asset.relativePath, {
      name: asset.name,
      relativePath: asset.relativePath,
      revision: asset.revision,
      agent: AgentAssetBridge.agentAssetToAgentInfo(asset),
    })
  })

  const freezeWorkflowByRef = Effect.fnUntraced(function* (ref: Composition.WorkflowRef) {
    const wf = yield* workflowAssets
      .getByPath(ref.relativePath)
      .pipe(
        Effect.mapError(() =>
          failAdoption("linkedAssets", "workflow_not_found", `Workflow asset not found: ${ref.relativePath}`),
        ),
      )
    if (wf.revision !== ref.revision) {
      return yield* failAdoption(
        "linkedAssets",
        "workflow_revision_mismatch",
        `Workflow "${ref.relativePath}" revision mismatch: expected ${ref.revision}, got ${wf.revision}`,
      )
    }
    const graph = validateGraph(wf.steps)
    if (!graph.valid) {
      return yield* failAdoption(
        "workAdoption.workflow",
        "invalid_workflow_graph",
        `Invalid workflow graph in "${wf.relativePath}": ${graph.errors.map((err) => err.message).join("; ")}`,
      )
    }
    for (const step of wf.steps) {
      if (!knownAgentNames.has(step.agent)) {
        return yield* failAdoption(
          "workAdoption.workflow",
          "workflow_unknown_agent",
          `Workflow "${wf.relativePath}" step "${step.id}" references missing agent "${step.agent}"`,
        )
      }
      const stepAgent = allAgentAssets.find((item) => item.name === step.agent)
      if (stepAgent) {
        frozenAgentsMap.set(stepAgent.relativePath, {
          name: stepAgent.name,
          relativePath: stepAgent.relativePath,
          revision: stepAgent.revision,
          agent: AgentAssetBridge.agentAssetToAgentInfo(stepAgent),
        })
      }
    }
    return wf
  })

  let primaryWorkflow: WorkflowAsset.Info | undefined
  if (adoption.source === "workflow") {
    primaryWorkflow = yield* freezeWorkflowByRef(adoption.workflow)
  }

  const mcpFacts = yield* connections.facts()

  for (const ref of decodedLinkedAssets) {
    if (ref.kind === "prompt") {
      const selected = yield* promptAssets
        .select(ref.target?.scope ?? "location")
        .pipe(Effect.mapError((error) => failAdoption("linkedAssets", "prompt_scope_error", error.message)))
      if (ref.target) {
        const mismatch = AssetPlacement.targetMismatch(selected.target, ref.target)
        if (mismatch) return yield* failAdoption("linkedAssets", "prompt_target_mismatch", mismatch.message)
      }
      const asset = yield* selected
        .getByPath(ref.relativePath)
        .pipe(
          Effect.mapError(() =>
            failAdoption("linkedAssets", "prompt_not_found", `Linked prompt asset not found: ${ref.relativePath}`),
          ),
        )
      if (asset.revision !== ref.revision) {
        return yield* failAdoption(
          "linkedAssets",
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
        .pipe(Effect.mapError((error) => failAdoption("linkedAssets", "skill_scope_error", error.message)))
      if (ref.target) {
        const mismatch = AssetPlacement.targetMismatch(selected.target, ref.target)
        if (mismatch) return yield* failAdoption("linkedAssets", "skill_target_mismatch", mismatch.message)
      }
      const asset = yield* selected
        .getByPath(ref.relativePath)
        .pipe(
          Effect.mapError(() =>
            failAdoption("linkedAssets", "skill_not_found", `Linked skill asset not found: ${ref.relativePath}`),
          ),
        )
      if (asset.revision !== ref.revision) {
        return yield* failAdoption(
          "linkedAssets",
          "skill_revision_mismatch",
          `Skill "${ref.relativePath}" revision mismatch: expected ${ref.revision}, got ${asset.revision}`,
        )
      }
      frozenSkills.push(
        new Composition.SnapshotSkillData({
          name: asset.name,
          description: asset.description,
          relativePath: asset.relativePath,
          revision: Composition.Revision.make(asset.revision),
          content: asset.content,
          ...(asset.target ? { target: asset.target } : {}),
        }),
      )
      continue
    }

    if (ref.kind === "command") {
      const selected = yield* commandAssets
        .select(ref.target?.scope ?? "location")
        .pipe(Effect.mapError((error) => failAdoption("linkedAssets", "command_scope_error", error.message)))
      if (ref.target) {
        const mismatch = AssetPlacement.targetMismatch(selected.target, ref.target)
        if (mismatch) return yield* failAdoption("linkedAssets", "command_target_mismatch", mismatch.message)
      }
      const asset = yield* selected
        .getByPath(ref.relativePath)
        .pipe(
          Effect.mapError(() =>
            failAdoption("linkedAssets", "command_not_found", `Linked command asset not found: ${ref.relativePath}`),
          ),
        )
      if (asset.revision !== ref.revision) {
        return yield* failAdoption(
          "linkedAssets",
          "command_revision_mismatch",
          `Command "${ref.relativePath}" revision mismatch: expected ${ref.revision}, got ${asset.revision}`,
        )
      }
      frozenCommands.push({
        name: asset.name,
        description: asset.description,
        relativePath: asset.relativePath,
        revision: asset.revision,
        invocation: asset.invocation,
        ...(asset.args !== undefined ? { args: asset.args } : {}),
        content: asset.source,
        ...(asset.target ? { target: asset.target } : {}),
      })
      continue
    }

    if (ref.kind === "mcp") {
      const asset = yield* mcpAssets
        .getByPath(ref.relativePath)
        .pipe(
          Effect.mapError(() =>
            failAdoption("linkedAssets", "mcp_not_found", `Linked MCP asset not found: ${ref.relativePath}`),
          ),
        )
      if (asset.revision !== ref.revision) {
        return yield* failAdoption(
          "linkedAssets",
          "mcp_revision_mismatch",
          `MCP "${ref.relativePath}" revision mismatch: expected ${ref.revision}, got ${asset.revision}`,
        )
      }
      const fact = mcpFacts.find((item) => item.serverName === asset.name)
      frozenMcps.push({
        serverName: asset.name,
        relativePath: asset.relativePath,
        revision: asset.revision,
        command: asset.command,
        args: [...asset.args],
        enabled: fact ? fact.health === "ready" : true,
      })
      continue
    }

    if (ref.kind === "workflow") {
      const wf = yield* freezeWorkflowByRef(ref)
      if (!primaryWorkflow) primaryWorkflow = wf
      continue
    }

    if (ref.kind === "agent") {
      yield* freezeAgentByRef(ref)
    }
  }

  const selectedCoordinator =
    effectiveAgent === "work-orchestrator" ? ("work-orchestrator" as const) : ("meta" as const)
  const sharedContractFields = {
    ...(recommendedAgent !== undefined ? { recommendedAgent } : {}),
    ...(workflowRefs.length > 0 ? { coordinator: selectedCoordinator } : {}),
    requireReview,
    linkedAssets: decodedLinkedAssets,
  }

  const contract: WorkContract.Snapshot =
    adoption.source === "preset"
      ? {
          source: "preset",
          contractVersion: 1,
          presetID: presetID!,
          revision: presetRevision!,
          output: resolvedOutput!,
          ...sharedContractFields,
        }
      : adoption.source === "workflow"
        ? {
            source: "workflow",
            contractVersion: 1,
            workflowID: primaryWorkflow!.name,
            revision: WorkPreset.Revision.make(primaryWorkflow!.revision),
            ...(resolvedOutput ? { output: resolvedOutput } : {}),
            ...sharedContractFields,
          }
        : {
            source: "ad-hoc",
            contractVersion: 1,
            ...(resolvedOutput ? { output: resolvedOutput } : {}),
            ...sharedContractFields,
          }

  const workflowRef =
    adoption.source === "workflow"
      ? adoption.workflow
      : primaryWorkflow
        ? new Composition.WorkflowRef({
            kind: "workflow",
            relativePath: primaryWorkflow.relativePath,
            revision: Composition.Revision.make(primaryWorkflow.revision),
          })
        : undefined

  const workflowInfo = primaryWorkflow
    ? new Composition.WorkflowInfo({
        name: primaryWorkflow.name,
        description: primaryWorkflow.description,
        relativePath: primaryWorkflow.relativePath,
        revision: Composition.Revision.make(primaryWorkflow.revision),
        steps: primaryWorkflow.steps,
      })
    : undefined

  const workflowStepAgentRefs = primaryWorkflow
    ? Array.from(new Set(primaryWorkflow.steps.map((step) => step.agent))).flatMap((name) => {
        const matches = allAgentAssets.filter((item) => item.name === name)
        if (matches.length !== 1 || !matches[0]) return []
        return [
          new Composition.AgentRef({
            kind: "agent",
            relativePath: matches[0].relativePath,
            revision: Composition.Revision.make(matches[0].revision),
          }),
        ]
      })
    : []

  const workflowSnapshot =
    workflowRef &&
    primaryWorkflow &&
    Option.isSome(resolverOpt) &&
    workflowStepAgentRefs.length === new Set(primaryWorkflow.steps.map((step) => step.agent)).size
      ? yield* resolverOpt.value
          .freeze(
            new Composition.FreezeInput({
              input: new Composition.TemporaryInput({
                source: "temporary",
                agents: workflowStepAgentRefs,
                workflow: workflowRef,
                bindings: {},
                presentation: "native",
                requestedCapabilities: [],
              }),
            }),
          )
          .pipe(
            Effect.map((frozen) => Schema.encodeSync(Composition.SnapshotV2)(frozen)),
            Effect.mapError((error) => failAdoption("workAdoption.workflow", error.code, error.message)),
          )
      : undefined

  const frozenSnapshot: WorkContract.FrozenSnapshot = {
    contract,
    ...(presetID !== undefined ? { presetID } : {}),
    ...(presetTitle !== undefined ? { presetTitle } : {}),
    ...(guidance !== undefined ? { guidance } : {}),
    ...(questions !== undefined ? { questions: [...questions] } : {}),
    prompts: frozenPrompts,
    skills: frozenSkills,
    commands: frozenCommands,
    mcps: frozenMcps,
    ...(workflowRef ? { workflow: workflowRef } : {}),
    ...(workflowInfo ? { workflowInfo } : {}),
    ...(workflowSnapshot !== undefined ? { workflowSnapshot } : {}),
    ...(frozenAgentsMap.size > 0 ? { agents: Array.from(frozenAgentsMap.values()) } : {}),
  }

  return {
    presetCategoryId,
    workContract: contract,
    frozenSnapshot,
  } satisfies PreparedWorkAdoption
})

const normalizeAdoptionInput = Effect.fnUntraced(function* (input: PrepareInput) {
  if (input.workAdoption) return input.workAdoption
  const workContract = input.workContract
  if (workContract) {
    if (workContract.source === "preset") {
      return {
        source: "preset",
        presetID: workContract.presetID,
        presetRevision: workContract.revision,
        output: workContract.output,
        linkedAssets: input.linkedAssets ?? workContract.linkedAssets,
      } satisfies WorkContract.AdoptionInput
    }
    if (workContract.source === "workflow") {
      const workflowAssets = yield* WorkflowAsset.Service
      yield* workflowAssets
        .reload()
        .pipe(Effect.mapError((error) => failAdoption("workContract", "reload", String(error))))
      const linkedWorkflow = (input.linkedAssets ?? workContract.linkedAssets)?.find(
        (asset): asset is Composition.WorkflowRef => asset.kind === "workflow",
      )
      const wf = linkedWorkflow
        ? yield* workflowAssets.getByPath(linkedWorkflow.relativePath).pipe(Effect.option)
        : Option.fromNullishOr(
            (yield* workflowAssets.list()).find(
              (item) => item.name === workContract.workflowID || item.relativePath === workContract.workflowID,
            ),
          )
      if (Option.isNone(wf)) {
        return yield* failAdoption(
          "workContract.workflowID",
          "workflow_not_found",
          `Workflow not found: ${workContract.workflowID}`,
        )
      }
      if (wf.value.revision !== workContract.revision) {
        return yield* failAdoption(
          "workContract.revision",
          "workflow_revision_mismatch",
          `Workflow "${wf.value.name}" revision mismatch: expected ${workContract.revision}, got ${wf.value.revision}`,
        )
      }
      return {
        source: "workflow",
        workflow: new Composition.WorkflowRef({
          kind: "workflow",
          relativePath: wf.value.relativePath,
          revision: Composition.Revision.make(wf.value.revision),
        }),
        output: workContract.output,
        linkedAssets: input.linkedAssets ?? workContract.linkedAssets,
      } satisfies WorkContract.AdoptionInput
    }
    return {
      source: "ad-hoc",
      output: workContract.output,
      linkedAssets: input.linkedAssets ?? workContract.linkedAssets,
    } satisfies WorkContract.AdoptionInput
  }
  if (input.linkedAssets && input.linkedAssets.length > 0) {
    return {
      source: "ad-hoc",
      linkedAssets: input.linkedAssets,
    } satisfies WorkContract.AdoptionInput
  }
  return undefined
})

const encodeFrozenSnapshot = Schema.encodeSync(WorkContract.FrozenSnapshot)
const decodeFrozenSnapshot = Schema.decodeUnknownSync(WorkContract.FrozenSnapshot)

export const insert = Effect.fn("SessionWorkSnapshot.insert")(function* (
  db: DatabaseService,
  sessionID: SessionSchema.ID,
  snapshot: WorkContract.FrozenSnapshot,
  createdAt = Date.now(),
) {
  const encoded = encodeFrozenSnapshot(snapshot)
  yield* db
    .insert(SessionWorkSnapshotTable)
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

export const read = Effect.fn("SessionWorkSnapshot.read")(function* (db: DatabaseService, sessionID: SessionSchema.ID) {
  const row = yield* db
    .select()
    .from(SessionWorkSnapshotTable)
    .where(eq(SessionWorkSnapshotTable.session_id, sessionID))
    .get()
    .pipe(Effect.orDie)
  if (!row) return undefined
  return decodeFrozenSnapshot(row.data)
})

export const copy = Effect.fn("SessionWorkSnapshot.copy")(function* (
  db: DatabaseService,
  sourceSessionID: SessionSchema.ID,
  targetSessionID: SessionSchema.ID,
  createdAt = Date.now(),
) {
  const row = yield* db
    .select()
    .from(SessionWorkSnapshotTable)
    .where(eq(SessionWorkSnapshotTable.session_id, sourceSessionID))
    .get()
    .pipe(Effect.orDie)
  if (!row) return
  yield* db
    .insert(SessionWorkSnapshotTable)
    .values({
      session_id: targetSessionID,
      digest: row.digest,
      data: row.data,
      time_created: createdAt,
    })
    .onConflictDoNothing()
    .run()
    .pipe(Effect.orDie)
})
