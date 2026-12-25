export * as SessionContext from "./context.js"

import { Model } from "../model.js"
import { ModelResolver } from "../model-resolver.js"
import { Permission } from "../permission.js"
import { Sandbox } from "../sandbox/index.js"
import { PermissionEffective } from "../permission/effective.js"
import { ProductModePolicy } from "../product-mode-policy.js"
import { Context, Effect, Layer, Option, Result, Schema } from "effect"
import { Info } from "@omnixa/schema/personal-memory"
import { notebookBinding, requireOrdinarySession } from "./notebook-execution.js"
import type { StepFailedError } from "./error.js"
import { PersonalMemory } from "./personal-memory.js"
import { Agent } from "../agent.js"
import { MetaPrompt } from "../agent/meta/meta-prompt.js"
import { App } from "../app.js"
import { Composition } from "@omnixa/schema/composition"
import { CompositionConsumerView } from "../composition/consumer-view.js"
import { CompositionDigest } from "../composition/digest.js"
import { CodeModeInstructions } from "../codemode/instructions.js"
import { Database } from "../database/database.js"
import { makeLocationNode } from "@omnixa/util/effect/app-node"
import { InstructionDiscovery } from "../instruction-discovery.js"
import { Instructions } from "../instructions/index.js"
import { InstructionBuiltIns } from "../instructions/builtins.js"
import { Location } from "../location.js"
import { AssetPlacement } from "../asset-placement.js"
import { McpInstructions } from "../mcp/instructions.js"
import { McpConnection } from "../mcp/connection.js"
import { McpTool } from "../tool/mcp.js"
import { ReferenceInstructions } from "../reference/instructions.js"
import { SkillInstructions } from "../skill/instructions.js"
import { Skill } from "../skill.js"
import { CompositionCatalog } from "../skill/composition-catalog.js"
import { AgentPlugin } from "../plugin/agent.js"
import { PluginHooks } from "../plugin/hooks.js"
import { Tool } from "../tool.js"
import { AgentNotFoundError, ControllerConflictError, SessionErrors } from "./error.js"
import { MetaAgentService } from "../meta-agent/service.js"
import { SessionHistory } from "./history.js"
import { SessionProviderContext } from "./provider-context.js"
import { InstructionEntry } from "./instruction-entry.js"
import { SessionMessage } from "./message.js"
import { SessionModelRequest } from "./model-request.js"
import { SessionRunnerModel } from "./runner/model.js"
import { SessionSchema } from "./schema.js"
import { SessionStore } from "./store.js"
import { SessionComposition } from "./composition.js"
import { verifyGeneration, withPackages } from "../composition/provider-sdk-source.js"
import { Global } from "@omnixa/util/global"
import { Provider } from "../provider.js"
import { SessionWorkSnapshot } from "./work-snapshot.js"
import { WorkContract } from "@omnixa/schema/work-contract"
import { SessionAssistantSnapshot } from "./assistant-snapshot.js"
import { AssistantContract } from "@omnixa/schema/assistant-contract"
import type { ModelGroup } from "../model-group.js"

export type Error =
  | StepFailedError
  | AgentNotFoundError
  | Agent.AgentNotAllowedError
  | ControllerConflictError
  | SessionComposition.Error
  | Composition.ResolveError
  | ProductModePolicy.UnsupportedProductModeError
  | SessionErrors.NotFoundError
  | Permission.BlockedError
  | AssetPlacement.TargetMismatchError

export interface Selection {
  readonly session: SessionSchema.Info
  readonly agent: Agent.Selection & { readonly info: Agent.Info }
  readonly instructions: Instructions.List
  readonly tools: Tool.Snapshot
  readonly groupBehavior?: ModelGroup.BehaviorSnapshot
  readonly snapshot?: Composition.SnapshotV2
}

export interface Loaded {
  readonly session: SessionSchema.Info
  readonly agent: Agent.Selection & { readonly info: Agent.Info }
  readonly model: SessionRunnerModel.Resolved
  readonly initial: string
  readonly initialParts?: ReadonlyArray<{ readonly key: Instructions.Key; readonly text: string }>
  readonly mcpToolNames?: ReadonlySet<string>
  readonly messages: ReadonlyArray<SessionMessage.Info>
  readonly tools: Tool.Snapshot
}

/**
 * Resolves model-request state in two phases: `select` fixes the Session,
 * agent, instruction sources, and tool snapshot; `load` adds the model and
 * active history for that selection. Auxiliary operations resolve only the
 * capabilities they need; request preparation stays separate from selection.
 */
export interface Interface {
  /** Selects the Session, agent, instructions, and tools used by subsequent work. */
  readonly select: (sessionID: SessionSchema.ID) => Effect.Effect<Selection, Error>
  /** Resolves the model and active history for that selection. */
  readonly load: (
    selection: Selection,
    binding?: SessionRunnerModel.Binding,
    fixed?: SessionRunnerModel.Resolved,
  ) => Effect.Effect<
    Loaded,
    SessionRunnerModel.Error | SessionComposition.Error | ProductModePolicy.UnsupportedProductModeError
  >
  readonly resolveModel: (
    session: SessionSchema.Info,
    options?: Omit<SessionRunnerModel.Options, "groupBehavior">,
  ) => Effect.Effect<
    SessionRunnerModel.Resolved,
    SessionRunnerModel.Error | SessionComposition.Error | ProductModePolicy.UnsupportedProductModeError
  >
  /** Selects auxiliary title capabilities without instruction or tool preflight. */
  readonly selectTitle: (
    session: SessionSchema.Info,
    intent?: Model.Intent,
  ) => Effect.Effect<
    | {
        readonly agent: Agent.Info
        readonly primary: SessionRunnerModel.Resolved | undefined
        readonly selected: SessionRunnerModel.Resolved
      }
    | undefined
  >
  readonly request: SessionModelRequest.Interface
}

/** Location-scoped model-context loader for durable Session Steps. */
export class Service extends Context.Service<Service, Interface>()("@omnixa/SessionContext") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const agents = yield* Agent.Service
    const app = yield* App.Metadata
    const compositions = yield* SessionComposition.Service
    const connections = yield* McpConnection.Service
    const builtins = yield* InstructionBuiltIns.Service
    const model = yield* Model.Service
    const db = (yield* Database.Service).db
    const discovery = yield* InstructionDiscovery.Service
    const entries = yield* InstructionEntry.Service
    const location = yield* Location.Service
    const skills = yield* Skill.Service
    const mcpInstructions = yield* McpInstructions.Service
    const mcpTools = yield* McpTool.Service
    const models = yield* SessionRunnerModel.Service
    const request = yield* SessionModelRequest.Service
    const referenceInstructions = yield* ReferenceInstructions.Service
    const skillInstructions = yield* SkillInstructions.Service
    const store = yield* SessionStore.Service
    const metas = yield* MetaAgentService.Service
    const personalMemories = yield* Effect.serviceOption(PersonalMemory.Service)
    const registry = yield* Tool.Service
    const permission = yield* Permission.Service
    const sandbox = yield* Sandbox.Service
    const global = yield* Global.Service

    const groupBehaviorFor = Effect.fnUntraced(function* (
      session: SessionSchema.Info,
      frozen?: SessionComposition.Selection,
    ) {
      const selection = session.model ?? frozen?.info.model
      if (selection === undefined || !Model.Selection.isGroup(selection)) return undefined
      const binding =
        session.controller?.kind === "child"
          ? session.controller.executor.groupBehavior
          : frozen
            ? SessionComposition.groupBehaviorFor(frozen.snapshot, frozen.info.id)
            : undefined
      if (
        (frozen !== undefined || session.controller?.kind === "child") &&
        (binding === undefined || binding.groupID !== selection.groupID)
      )
        return yield* new SessionComposition.DependencyMissingError({
          sessionID: session.id,
          reason: "model_group_behavior_missing",
        })
      return binding
    })

    const providerSDKPackages = Effect.fn("SessionContext.providerSDKPackages")(function* (
      session: SessionSchema.Info,
      agent: Agent.Info,
      snapshot: Composition.SnapshotV2 | undefined,
      groupBehavior: ModelGroup.BehaviorSnapshot | undefined,
    ) {
      const sources = snapshot?.data.sdkSources ?? []
      const selection = session.model ?? agent.model
      const refs: ReadonlyArray<Exclude<Model.Selection, Model.GroupRef>> =
        selection === undefined
          ? []
          : Model.Selection.isGroup(selection)
            ? (groupBehavior?.members ?? []).map((member) =>
                Model.Ref.make({
                  providerID: member.providerID,
                  id: member.id,
                  ...(member.variant === undefined ? {} : { variant: member.variant }),
                }),
              )
            : [selection]
      if (snapshot?.data.adoptionReceipt !== undefined) {
        const candidates = yield* Effect.forEach(refs, (ref) =>
          model.get(ref.providerID, ref.id, ref.connection).pipe(Effect.map((info) => ({ ref, info }))),
        )
        const missing = candidates.find(
          (candidate) =>
            Provider.isAISDK(candidate.info?.package) &&
            !sources.some(
              (source) => source.model.providerID === candidate.ref.providerID && source.model.id === candidate.ref.id,
            ),
        )
        if (missing !== undefined)
          return yield* new SessionComposition.DependencyMissingError({
            sessionID: session.id,
            reason: "provider_sdk_source_missing",
            details: "The selected provider SDK has no captured execution source",
          })
        const changed = candidates.find((candidate) => {
          const source = sources.find(
            (entry) => entry.model.providerID === candidate.ref.providerID && entry.model.id === candidate.ref.id,
          )
          if (source === undefined) return false
          return Provider.packageName(candidate.info?.package) !== source.package
        })
        if (changed !== undefined)
          return yield* new SessionComposition.DependencyMissingError({
            sessionID: session.id,
            reason: "provider_sdk_source_changed",
            details: "The selected model package no longer matches the confirmed provider SDK source",
          })
      }
      const packages = new Map<string, string>()
      yield* Effect.forEach(
        sources,
        (source) =>
          verifyGeneration(global, source).pipe(
            Effect.map((packageName) => packages.set(source.model.providerID + "/" + source.model.id, packageName)),
            Effect.mapError(
              (error) =>
                new SessionComposition.DependencyMissingError({
                  sessionID: session.id,
                  reason: "provider_sdk_source_unavailable",
                  details: error.message,
                }),
            ),
          ),
        { discard: true },
      )
      return packages
    })

    const resolveModel = Effect.fn("SessionContext.resolveModel")(function* (
      session: SessionSchema.Info,
      options?: Omit<SessionRunnerModel.Options, "groupBehavior">,
    ) {
      yield* ProductModePolicy.assertRuntimeSupported(session.mode)
      if (
        session.mode !== "custom" &&
        !(session.controller?.kind === "child" && session.controller.source.kind === "workflow") &&
        !(session.mode === "coding" && session.parentID === undefined && (yield* compositions.exists(session.id)))
      )
        return yield* models.resolve(session, model.available, {
          ...options,
          groupBehavior: yield* groupBehaviorFor(session),
        })
      const selection = yield* SessionComposition.selectSessionAgent(compositions, session)
      const groupBehavior = yield* groupBehaviorFor(session, selection)
      const sdkPackages = yield* providerSDKPackages(session, selection.info, selection.snapshot, groupBehavior)
      return yield* models
        .resolve({ ...session, model: session.model ?? selection.info.model }, model.available, {
          ...options,
          groupBehavior,
        })
        .pipe(withPackages(sdkPackages))
    })

    const selectTitle = Effect.fn("SessionContext.selectTitle")(function* (
      session: SessionSchema.Info,
      intent?: Model.Intent,
    ) {
      if (session.mode === "assistant" && (yield* notebookBinding(db, session.id))) return undefined
      const agent = yield* agents.get(Agent.ID.make("title"))
      if (!agent) return undefined
      if (agent.model && Model.Selection.isGroup(agent.model)) {
        const selected = yield* models
          .resolve({ ...session, model: agent.model }, model.available)
          .pipe(Effect.orElseSucceed(() => undefined))
        return selected === undefined ? undefined : { agent, primary: undefined, selected }
      }
      const titleModel = agent.model && !Model.Selection.isGroup(agent.model) ? agent.model : undefined
      if (!titleModel && !intent) return undefined
      if (
        !titleModel &&
        intent &&
        !(yield* ModelResolver.validateSource(intent).pipe(
          Effect.provideService(Model.Service, model),
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        ))
      )
        return undefined
      const primary = titleModel
        ? undefined
        : yield* resolveModel(intent ? { ...session, model: intent.model } : session).pipe(
            Effect.orElseSucceed(() => undefined),
          )
      const info = yield* Effect.gen(function* () {
        if (titleModel) return yield* model.get(titleModel.providerID, titleModel.id, titleModel.connection)
        if (!primary) return undefined
        return yield* model.small(primary.ref.providerID, primary.connection)
      })
      const variant =
        titleModel?.variant ?? MINIMAL_REASONING_VARIANTS.find((id) => info?.variants.some((item) => item.id === id))
      const preferred =
        info &&
        (yield* resolveModel({
          ...session,
          model: {
            providerID: info.providerID,
            id: info.id,
            ...((titleModel?.connection ?? primary?.connection) === undefined
              ? {}
              : { connection: titleModel?.connection ?? primary?.connection }),
            ...(variant ? { variant } : {}),
          },
        }).pipe(Effect.orElseSucceed(() => undefined)))
      const selected = preferred ?? primary
      if (!selected) return undefined
      return { agent, primary, selected }
    })

    const select = Effect.fn("SessionContext.select")(function* (sessionID: SessionSchema.ID) {
      const session = yield* store.get(sessionID)
      if (!session) return yield* Effect.die(new Error(`Session not found: ${sessionID}`))
      yield* ProductModePolicy.assertRuntimeSupported(session.mode)
      if (session.mode === "assistant") yield* requireOrdinarySession(db, sessionID)
      yield* metas.assertOwner(session)
      if (session.location.directory !== location.directory || session.location.workspaceID !== location.workspaceID)
        return yield* Effect.interrupt

      yield* mcpTools.flush
      const frozen = (yield* SessionComposition.hasFrozenSelection(compositions, session))
        ? yield* SessionComposition.selectSessionAgent(compositions, session)
        : undefined
      const agent = frozen
        ? { id: frozen.info.id, info: frozen.info }
        : yield* agents.select(session.agent, session.mode)
      const selectedAgent = agent.info
      if (!selectedAgent)
        return yield* new AgentNotFoundError({ sessionID: session.id, agent: session.agent ?? agent.id })
      if (frozen === undefined) yield* Agent.assertOrdinaryMode(selectedAgent, session.mode)
      const coordination = yield* metas.coordination(sessionID, { agent: selectedAgent.id })
      const placement = location.workspaceID
        ? `${location.directory}#${location.workspaceID}`
        : String(location.directory)
      const parent =
        session.controller?.kind === "child" ? yield* store.get(session.controller.rootSessionID) : undefined
      const communication = parent ? yield* metas.coordination(parent.id, { tool: "share" }) : coordination
      const registered = yield* registry.list()
      const workSnapshot = session.mode === "work" ? yield* SessionWorkSnapshot.read(db, sessionID) : undefined
      const assistantSnapshot =
        session.mode === "assistant"
          ? yield* SessionAssistantSnapshot.readEffective(db, session, store.get).pipe(
              Effect.mapError(
                (error) =>
                  new SessionComposition.DependencyMissingError({
                    sessionID,
                    reason:
                      error._tag === "SessionAssistant.SnapshotMissing"
                        ? "assistant_snapshot_missing"
                        : "assistant_snapshot_corrupted",
                    details: error.message,
                  }),
              ),
            )
          : undefined
      if (assistantSnapshot && assistantSnapshot.mcps.length > 0) {
        const facts = yield* connections.facts()
        for (const binding of assistantSnapshot.mcps) {
          const fact = facts.find((item) => item.serverName === binding.serverName)
          if (
            fact === undefined ||
            fact.ref.relativePath !== binding.relativePath ||
            fact.ref.revision !== binding.revision ||
            fact.transportFingerprint !== binding.transportFingerprint ||
            fact.credentialRef !== binding.credentialRef ||
            fact.health !== "ready" ||
            (fact.credentialStatus !== "available" && fact.credentialStatus !== "not-required")
          ) {
            return yield* new SessionComposition.DependencyMissingError({
              sessionID,
              reason: "mcp_runtime_binding_unavailable",
              details: `MCP binding '${binding.serverName}' is unavailable or has changed`,
            })
          }
          if (
            CompositionDigest.computeDigest(fact.tools.toSorted()) !==
            CompositionDigest.computeDigest(binding.tools.toSorted())
          ) {
            return yield* new SessionComposition.DependencyMissingError({
              sessionID,
              reason: "mcp_runtime_tools_mismatch",
              details: `MCP tools for '${binding.serverName}' have changed`,
            })
          }
        }
      }
      const assistantAllowedMcpTools =
        assistantSnapshot && assistantSnapshot.mcps.length > 0
          ? new Set(assistantSnapshot.mcps.flatMap((binding) => binding.tools))
          : undefined
      const workflowCoordinator =
        workSnapshot !== undefined &&
        SessionWorkSnapshot.isWorkflowBound(workSnapshot.contract) &&
        SessionWorkSnapshot.coordinator(workSnapshot.contract) === selectedAgent.id
      const membership = (name: string) => frozen === undefined || frozen.snapshot.data.tools.catalog.includes(name)
      const include = (name: string) =>
        membership(name) &&
        (assistantAllowedMcpTools === undefined || !name.startsWith("mcp_") || assistantAllowedMcpTools.has(name)) &&
        (name !== "task" || selectedAgent.id !== "work-orchestrator" || workflowCoordinator) &&
        (name !== "share" || communication.available) &&
        (session.controller?.kind !== "child" ||
          (name !== "task" &&
            name !== "subagent" &&
            !PermissionEffective.whollyDenied(
              parent?.permissions ?? [],
              registered.find((tool) => tool.id === name)?.options?.permission ?? name,
            )))
      const capture = frozen ? yield* registry.snapshot(undefined, membership) : undefined
      if (frozen && capture) {
        const validation = CompositionDigest.validateCurrentTools(
          frozen.snapshot.data.tools,
          capture.catalog,
          placement,
          app.version,
        )
        if (Result.isFailure(validation))
          return yield* new SessionComposition.DependencyMissingError({ sessionID, ...validation.failure })
        const facts = yield* connections.facts()
        for (const binding of frozen.snapshot.data.mcp.bindings) {
          const fact = facts.find((item) => item.serverName === binding.serverName)
          if (
            fact === undefined ||
            fact.ref.relativePath !== binding.ref.relativePath ||
            fact.ref.revision !== binding.ref.revision ||
            fact.transportFingerprint !== binding.transportFingerprint ||
            fact.credentialRef !== binding.credentialRef ||
            fact.health !== "ready" ||
            (fact.credentialStatus !== "available" && fact.credentialStatus !== "not-required")
          )
            return yield* new SessionComposition.DependencyMissingError({
              sessionID,
              reason: "mcp_runtime_binding_unavailable",
              details: `MCP binding '${binding.serverName}' is unavailable or has changed`,
            })
          const expected = frozen.snapshot.data.mcp.tools
            .filter((tool) => tool.serverName === binding.serverName)
            .map((tool) => tool.canonicalName)
            .toSorted()
          if (CompositionDigest.computeDigest(fact.tools.toSorted()) !== CompositionDigest.computeDigest(expected))
            return yield* new SessionComposition.DependencyMissingError({
              sessionID,
              reason: "mcp_runtime_tools_mismatch",
              details: `MCP tools for '${binding.serverName}' have changed`,
            })
        }
      }
      const permissions = (yield* permission.effectiveRules(session.id, agent.id)).concat(
        session.controller?.kind === "child" && PermissionEffective.whollyDenied(parent?.permissions ?? [], "execute")
          ? [{ action: "execute", resource: "*", effect: "deny" as const }]
          : [],
      )
      const frozenSkills =
        frozen === undefined
          ? undefined
          : CompositionCatalog.frozenSkills(
              location.directory,
              CompositionConsumerView.getSkills(frozen.snapshot, frozen.scope),
            )
      if (frozenSkills !== undefined && Result.isFailure(frozenSkills)) return yield* frozenSkills.failure
      const workFrozenSkills =
        workSnapshot !== undefined && workSnapshot.skills.length > 0
          ? CompositionCatalog.frozenSkills(location.directory, workSnapshot.skills)
          : undefined
      if (workFrozenSkills !== undefined && Result.isFailure(workFrozenSkills)) return yield* workFrozenSkills.failure
      const liveMeta = frozen === undefined && coordination.available && agent.info.system !== undefined
      const tools = yield* registry.snapshot(permissions, include, permission, sandbox)
      const hasSkill = tools.catalog.some((tool) => tool.name === "skill")
      const effectiveSkills = workFrozenSkills?.success ?? frozenSkills?.success
      const assistantBoundSkills =
        assistantSnapshot && assistantSnapshot.skills.length > 0
          ? SessionAssistantSnapshot.toCatalogSkills(assistantSnapshot.skills)
          : undefined
      const liveSkills = liveMeta && hasSkill && effectiveSkills === undefined ? yield* skills.list() : undefined
      const visibleSkills =
        assistantBoundSkills !== undefined
          ? [
              ...assistantBoundSkills,
              ...(liveSkills ?? []).filter((live) => !assistantBoundSkills.some((bound) => bound.id === live.id)),
            ]
          : (effectiveSkills ?? liveSkills)
      const loaded = yield* Effect.all(
        {
          builtins: builtins.load(),
          discovery: discovery.load(),
          // An empty observation publishes a removal; omitting the source would retain stale guidance.
          skills: skillInstructions.load(permissions, hasSkill ? visibleSkills : []),
          references: referenceInstructions.load(),
          mcp: frozen === undefined ? mcpInstructions.load(permissions) : Effect.succeed(Instructions.empty),
          entries: entries.load(sessionID),
        },
        { concurrency: "unbounded" },
      )
      if (frozen && capture) {
        if (capture.revision !== tools.revision)
          return yield* new SessionComposition.DependencyMissingError({
            sessionID,
            reason: "tool_runtime_revision_mismatch",
            details: "the tool registry changed while selecting the frozen request",
          })
        const validation = CompositionDigest.validateCurrentTools(
          frozen.snapshot.data.tools,
          tools.catalog,
          placement,
          app.version,
          false,
        )
        if (Result.isFailure(validation))
          return yield* new SessionComposition.DependencyMissingError({ sessionID, ...validation.failure })
      }
      const pool =
        coordination.available && agent.info.system !== undefined
          ? Agent.availableForDelegation(
              frozen === undefined
                ? yield* agents.list()
                : (frozen.snapshot.data.executors ?? []).map((executor) => executor.info),
              permissions,
              tools.catalog.filter((tool) => tool.name === "task" || tool.name === "subagent").map((tool) => tool.name),
              session.mode,
            )
          : undefined
      // Definition inventories belong to on-demand discovery, not every request.
      const assets = liveMeta
        ? [
            ...(tools.catalog.some((tool) => tool.name === "list_assets")
              ? [
                  {
                    kind: "Asset catalogs",
                    name: "Use list_assets to discover asset definitions when the task needs them.",
                  },
                ]
              : []),
            ...(hasSkill
              ? Skill.available(visibleSkills ?? [], permissions).map((skill) => ({
                  kind: "Registered skills",
                  name: JSON.stringify({
                    id: skill.id,
                    name: skill.name,
                    description: skill.description,
                    autoinvoke: skill.autoinvoke,
                    ...(skill.package ? { package: skill.package } : { path: skill.path }),
                  }),
                }))
              : []),
          ]
        : []
      const personalMemory = yield* loadPersonalMemoryInstructions(
        session.mode === "assistant" && assistantSnapshot?.capabilities.memory !== false,
        personalMemories,
      )
      return {
        session,
        groupBehavior: yield* groupBehaviorFor(session, frozen),
        snapshot: frozen?.snapshot,
        agent: {
          ...agent,
          info:
            pool !== undefined && agent.info.system !== undefined
              ? {
                  ...agent.info,
                  system:
                    frozen === undefined
                      ? AgentPlugin.renderMetaSystem(agent.info.system, pool, assets)
                      : MetaPrompt.fillAssetsList(
                          MetaPrompt.fillSubagentsList(
                            agent.info.system,
                            pool.map((target) => ({ id: target.id, description: target.description ?? "" })),
                            (frozen.snapshot.data.executors ?? [])
                              .filter((executor) => executor.info.mode !== "primary")
                              .map((executor) => ({
                                id: executor.info.id,
                                description: executor.info.description ?? "",
                              })),
                          ),
                          hasSkill
                            ? Skill.available(frozenSkills?.success ?? [], permissions).map((skill) => ({
                                kind: "skill",
                                name: skill.name,
                              }))
                            : [],
                          frozenSkills?.success.map((skill) => skill.name),
                        ),
                }
              : agent.info,
        },
        // Ordered from most to least shared across sessions so the baseline stays a reusable
        // prompt-cache prefix: user-level catalog and guidance, then project instructions, then
        // the date and environment, which vary by day and directory.
        instructions: Instructions.combine([
          CodeModeInstructions.make(tools.codeModeCatalog),
          loaded.mcp,
          loaded.references,
          loaded.skills,
          frozen === undefined ? Instructions.empty : frozenInstructions(frozen),
          workSnapshot === undefined ? Instructions.empty : workContractInstructions(workSnapshot),
          assistantSnapshot === undefined ? Instructions.empty : assistantContractInstructions(assistantSnapshot),
          loaded.discovery,
          loaded.builtins,
          personalMemory,
          loaded.entries,
        ]),
        tools: coordination.available
          ? tools
          : {
              ...tools,
              definitions: tools.definitions.map((tool) => {
                if (tool.name !== "task") return tool
                const producer = tools.catalog.find((entry) => entry.name === tool.name)?.producer
                if (producer && producer.id !== "omnixa.tool.task") return tool
                const properties = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown))(
                  tool.inputSchema.properties,
                )
                if (Option.isNone(properties)) return tool
                return {
                  ...tool,
                  inputSchema: {
                    ...tool.inputSchema,
                    properties: Object.fromEntries(
                      Object.entries(properties.value).filter(
                        ([name]) => !["target", "delivery", "resume"].includes(name),
                      ),
                    ),
                  },
                }
              }),
            },
      }
    })

    const load = Effect.fn("SessionContext.load")(function* (
      selection: Selection,
      binding?: SessionRunnerModel.Binding,
      fixed?: SessionRunnerModel.Resolved,
    ) {
      yield* ProductModePolicy.assertRuntimeSupported(selection.session.mode)
      const sdkPackages = yield* providerSDKPackages(
        fixed
          ? {
              ...selection.session,
              model: fixed.selection ?? { ...fixed.ref, connection: fixed.connection },
            }
          : selection.session,
        selection.agent.info,
        selection.snapshot,
        selection.groupBehavior,
      )
      const resolved =
        fixed ??
        (yield* models
          .resolve(
            {
              ...selection.session,
              agent: selection.agent.id,
              model:
                selection.session.model ??
                ((yield* SessionComposition.hasFrozenSelection(compositions, selection.session)) ||
                (selection.session.controller?.kind === "child" &&
                  selection.session.controller.source.kind === "workflow")
                  ? selection.agent.info.model
                  : undefined),
            },
            model.available,
            { binding, groupBehavior: selection.groupBehavior },
          )
          .pipe(PluginHooks.withSnapshot(selection.tools.hooks), withPackages(sdkPackages)))
      const history = yield* SessionHistory.entriesForRunner(
        db,
        selection.session.id,
        selection.instructions,
        SessionProviderContext.provenance(resolved) ?? "local",
      )
      return {
        session: selection.session,
        agent: selection.agent,
        model: resolved,
        initial: history.initial,
        initialParts: history.initialParts,
        mcpToolNames: yield* mcpTools.names(),
        messages: history.entries.map((entry) => entry.message),
        tools: selection.tools,
      }
    })

    return Service.of({ select, load, resolveModel, selectTitle, request })
  }),
)

/** Variant IDs that minimize reasoning output, in preference order. */
const MINIMAL_REASONING_VARIANTS = ["none", "minimal", "low"].map((id) => Model.VariantID.make(id))

export const node = makeLocationNode({
  service: Service,
  layer,
  deps: [
    Agent.node,
    App.node,
    Model.node,
    Database.node,
    MetaAgentService.node,
    InstructionBuiltIns.node,
    InstructionDiscovery.node,
    InstructionEntry.node,
    Location.node,
    Sandbox.node,
    Skill.node,
    McpInstructions.node,
    McpConnection.node,
    McpTool.node,
    ReferenceInstructions.node,
    SessionRunnerModel.node,
    SessionModelRequest.node,
    SessionStore.node,
    SessionComposition.node,
    SkillInstructions.node,
    Tool.node,
    Permission.node,
    PersonalMemory.node,
    Global.node,
  ],
})

const loadPersonalMemoryInstructions = Effect.fnUntraced(function* (
  enabled: boolean,
  service: Option.Option<PersonalMemory.Interface>,
) {
  if (!enabled || Option.isNone(service)) return Instructions.empty
  const entries = yield* service.value.listInjectable()
  const render = (items: ReadonlyArray<Info>) => {
    if (items.length === 0) return undefined
    const lines = items.map((item) => `- ${item.content}`)
    return `## Confirmed Personal Memory\n${lines.join("\n")}`
  }
  return Instructions.make({
    key: Instructions.Key.make("core/personal-memory"),
    codec: Schema.toCodecJson(Schema.Array(Info)),
    read: Effect.succeed(entries.length === 0 ? Instructions.removed : entries),
    render: {
      initial: render,
      changed: (_previous, next) => render(next),
      removed: () => undefined,
    },
  })
})

function workContractInstructions(snapshot: WorkContract.FrozenSnapshot) {
  const render = (value: WorkContract.FrozenSnapshot) => {
    const sections: string[] = []
    if (value.presetTitle || value.presetID) {
      sections.push(`## Work Playbook: ${value.presetTitle ?? value.presetID}`)
    }
    if (value.guidance) {
      sections.push(`### Guidance\n${value.guidance}`)
    }
    if (value.questions && value.questions.length > 0) {
      const qLines = value.questions.map(
        (q) =>
          `- ${q.prompt}${q.options?.length ? ` (options: ${q.options.join(", ")})` : ""}${q.required ? " [required]" : ""}`,
      )
      sections.push(`### Clarifying Questions\n${qLines.join("\n")}`)
    }
    if (value.contract.output) {
      const artifact = value.contract.output.artifact
      const rel = [artifact.relativeDir, artifact.filename].filter(Boolean).join("/")
      sections.push(
        `### Target Deliverable\n- Title: ${artifact.title}\n- Path: ${rel}\n- Format: ${value.contract.output.outputType}\n- Review required before apply: ${value.contract.requireReview ? "yes" : "no"}`,
      )
    }
    if (value.prompts.length > 0) {
      const promptBlocks = value.prompts.map(
        (prompt) => `#### Prompt: ${prompt.name} (${prompt.relativePath})\n${prompt.content}`,
      )
      sections.push(`### Linked Prompts\n${promptBlocks.join("\n\n")}`)
    }
    if (value.workflowInfo) {
      const stepLines = value.workflowInfo.steps.map((step) => `- ${step.id} (agent: ${step.agent})`)
      sections.push(
        `### Bound Workflow: ${value.workflowInfo.name} (${value.workflowInfo.relativePath})\n${stepLines.join("\n")}`,
      )
      if (value.contract.coordinator === "work-orchestrator" && value.workflow && value.workflowSnapshot) {
        const frozen = Schema.decodeUnknownOption(Composition.SnapshotV2)(value.workflowSnapshot)
        if (Option.isSome(frozen)) {
          const workflow = new Composition.TemporaryInput({
            source: "temporary",
            agents: frozen.value.data.agents.map(
              (agent) =>
                new Composition.AgentRef({
                  kind: "agent",
                  relativePath: agent.relativePath,
                  revision: agent.revision,
                }),
            ),
            workflow: value.workflow,
            bindings: {},
            presentation: "native",
            requestedCapabilities: [],
          })
          sections.push(
            [
              "### Workflow Coordinator Rules",
              "Run this adopted, frozen workflow with the foreground task tool when the user asks for its work. Pass the exact workflow payload below. Do not create dynamic Tasks or Subagents, change steps, branches, agents, or permissions, or select a different workflow.",
              `- description: Run workflow ${value.workflowInfo.name}`,
              `- workflow: ${JSON.stringify(Schema.encodeSync(Composition.TemporaryInput)(workflow))}`,
            ].join("\n"),
          )
        }
      }
    }
    const text = sections.join("\n\n")
    return text.length === 0 ? undefined : text
  }
  return Instructions.make({
    key: Instructions.Key.make("core/work-contract"),
    codec: Schema.toCodecJson(WorkContract.FrozenSnapshot),
    read: Effect.succeed(render(snapshot) === undefined ? Instructions.removed : snapshot),
    render: {
      initial: render,
      changed: (_previous, next) => render(next),
      removed: () => undefined,
    },
  })
}

function assistantContractInstructions(snapshot: AssistantContract.FrozenSnapshot) {
  const render = (value: AssistantContract.FrozenSnapshot) => {
    const sections: string[] = []
    if (value.contract.presetTitle || value.contract.presetID) {
      sections.push(`## Assistant Preset: ${value.contract.presetTitle ?? value.contract.presetID}`)
    }
    if (value.guidance) {
      sections.push(`### Guidance\n${value.guidance}`)
    }
    if (value.prompts.length > 0) {
      const promptBlocks = value.prompts.map(
        (prompt) => `#### Prompt: ${prompt.name} (${prompt.relativePath})\n${prompt.content}`,
      )
      sections.push(`### Linked Prompts\n${promptBlocks.join("\n\n")}`)
    }
    const text = sections.join("\n\n")
    return text.length === 0 ? undefined : text
  }
  if (render(snapshot) === undefined) return Instructions.empty
  return Instructions.make({
    key: Instructions.Key.make("core/assistant-contract"),
    codec: Schema.toCodecJson(AssistantContract.FrozenSnapshot),
    read: Effect.succeed(snapshot),
    render: {
      initial: render,
      changed: (_previous, next) => render(next),
      removed: () => undefined,
    },
  })
}

function frozenInstructions(selection: SessionComposition.Selection) {
  // The model request adds the selected Agent system separately. Preserve explicit
  // prompt copies while omitting that Agent's own system in current and historical values.
  const visible = (entries: ReadonlyArray<Composition.Instruction>) =>
    entries.filter((entry) => entry.source !== `agent:${selection.info.id}` || entry.content !== selection.info.system)
  const instructions = visible(CompositionConsumerView.getInstructions(selection.snapshot, selection.scope))
  const render = (entries: ReadonlyArray<Composition.Instruction>) => {
    const text = visible(entries)
      .map((entry) => entry.content)
      .join("\n\n")
    return text.length === 0 ? undefined : text
  }
  return Instructions.make({
    key: Instructions.Key.make("core/composition"),
    codec: Schema.toCodecJson(Schema.Array(Composition.Instruction)),
    read: Effect.succeed(instructions.length === 0 ? Instructions.removed : instructions),
    render: {
      initial: render,
      changed: (_previous, entries) => render(entries),
      removed: (previous) =>
        render(previous) === undefined ? undefined : "Composition instructions are no longer available.",
    },
  })
}
