export * as TabStorage from "./schema"

import { Schema, SchemaGetter } from "effect"
import { AssetPlacement } from "@omnixa/schema/asset-placement"
import { AssistantPreset } from "@omnixa/schema/assistant-preset"
import { ProductMode } from "@omnixa/schema/product-mode"
import { Location } from "@omnixa/schema/location"
import { WorkPreset } from "@omnixa/schema/work-preset"
import { ModelSource } from "@omnixa/schema/model-source"
import { ServerKey } from "@/runtime/server/persistence"
import { Persistence } from "@/runtime/persistence/schema"

export { ServerKey }

const WorkDraftTarget = Persistence.struct({
  scope: AssetPlacement.Scope,
  root: Schema.String,
})

export const WorkDraftLinkedAsset = Schema.Union([
  Persistence.struct({ kind: Schema.Literal("agent"), relativePath: Schema.String, revision: Schema.String }),
  Persistence.struct({
    kind: Schema.Literal("prompt"),
    relativePath: Schema.String,
    revision: Schema.String,
    target: Persistence.optional(WorkDraftTarget),
  }),
  Persistence.struct({
    kind: Schema.Literal("skill"),
    relativePath: Schema.String,
    revision: Schema.String,
    target: Persistence.optional(WorkDraftTarget),
  }),
  Persistence.struct({ kind: Schema.Literal("workflow"), relativePath: Schema.String, revision: Schema.String }),
  Persistence.struct({
    kind: Schema.Literal("command"),
    relativePath: Schema.String,
    revision: Schema.String,
    target: Persistence.optional(WorkDraftTarget),
  }),
  Persistence.struct({ kind: Schema.Literal("mcp"), relativePath: Schema.String, revision: Schema.String }),
])

const WorkDraftOutput = Persistence.struct({
  outputType: WorkPreset.OutputType,
  artifact: Persistence.struct({
    title: Schema.String,
    filename: Schema.String,
    relativeDir: Persistence.optional(Schema.String),
  }),
})

export const WorkDraft = Persistence.struct({
  source: Schema.Literals(["preset", "workflow", "ad-hoc"]),
  presetID: Persistence.optional(Schema.String),
  presetRevision: Persistence.optional(Schema.String),
  presetTitle: Persistence.optional(Schema.String),
  category: Persistence.optional(WorkPreset.Category),
  recommendedAgent: Persistence.optional(WorkPreset.RecommendedAgent),
  requireReview: Persistence.optional(Schema.Boolean),
  output: Persistence.optional(WorkDraftOutput),
  workflowID: Persistence.optional(Schema.String),
  workflowRelativePath: Persistence.optional(Schema.String),
  workflowRevision: Persistence.optional(Schema.String),
  requiredWorkflow: Persistence.optional(Schema.Boolean),
  linkedAssets: Persistence.optional(Persistence.array(WorkDraftLinkedAsset)),
})

export type WorkDraft = typeof WorkDraft.Type

export type WorkDraftLinkedAsset = typeof WorkDraftLinkedAsset.Type

export const AssistantDraft = Persistence.struct({
  presetID: Schema.String,
  presetRevision: Schema.String,
  presetTitle: Schema.String,
  recommendedAgent: Persistence.optional(AssistantPreset.RecommendedAgent),
})

export type AssistantDraft = typeof AssistantDraft.Type

/** Whether a Work draft binds a formal workflow and must lock to the Meta orchestrator. */
export function isWorkDraftWorkflowBound(work: WorkDraft | undefined) {
  if (!work) return false

  if (work.source === "workflow" || work.requiredWorkflow) return true

  return work.linkedAssets?.some((asset) => asset.kind === "workflow") ?? false
}

export const Session = Persistence.struct({
  type: Schema.Literal("session"),
  server: ServerKey,
  sessionId: Schema.String,
  routeSessionId: Persistence.optional(Schema.String),
  routeParentId: Persistence.optional(Schema.String),
})

export const Draft = Persistence.struct({
  type: Schema.Literal("draft"),
  draftID: Schema.String,
  server: ServerKey,
  directory: Schema.String,
  // An explicit capture keeps its saved placement until the user chooses another project or workspace.
  location: Persistence.optional(Schema.toEncoded(Location.Ref)),
  modelBindings: Persistence.optional(Schema.Record(Schema.String, Schema.toEncoded(ModelSource.ConnectionRef))),
  recovery: Persistence.optional(
    Persistence.struct({
      sessionID: Schema.String,
      inboxID: Schema.String,
      confirmed: Schema.Boolean,
      title: Persistence.optional(Schema.String),
      context: Persistence.optional(Schema.Array(Schema.String)),
    }),
  ),
  // Preserve unsupported stored modes so only an omitted field can default to Coding.
  mode: Schema.optional(Schema.Unknown),
  worktree: Persistence.optional(Schema.String),
  branch: Persistence.optional(Schema.String),
  mcp: Persistence.optional(Persistence.struct({ target: Schema.String, states: Persistence.record(Schema.Boolean) })),
  work: Persistence.optional(WorkDraft),
  assistant: Persistence.optional(AssistantDraft),
  recommendedAgent: Persistence.optional(Schema.String),
  agent: Persistence.optional(Persistence.struct({ relativePath: Schema.String, revision: Schema.String })),
})

const SessionCodec = Session.pipe(
  Schema.decodeTo(Schema.toType(Session), {
    decode: SchemaGetter.transform(withRoute),
    encode: SchemaGetter.transform((tab) => tab),
  }),
)

export const Tab = Schema.Union([Session, Draft])

export const Tabs = Persistence.array(Schema.Union([SessionCodec, Draft]))

export const Recent = Persistence.struct({
  key: Schema.optional(Schema.String),
})

export const Info = Persistence.struct({
  title: Schema.optional(Schema.String),
  directory: Schema.optional(Schema.String),
  prompted: Schema.optional(Schema.Boolean),
})

export const Infos = Schema.Record(Schema.String, Schema.mutableKey(Info))

// The dock and side regions keep the names they were stored under before extensions.
export const Regions = Schema.Record(
  Schema.String,
  Schema.mutableKey(
    Persistence.struct({
      dock: Schema.optional(Schema.Boolean),
      side: Schema.optional(Schema.Boolean),
      dockHeight: Schema.optional(Schema.Finite),
      sessionWidth: Schema.optional(Schema.Finite),
    }).pipe(Schema.encodeKeys({ dock: "terminal", side: "review", dockHeight: "terminalHeight" })),
  ),
)

export const ClosedTab = Persistence.struct({
  tab: SessionCodec,
  index: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  info: Persistence.optional(Info),
})

export const Closed = Persistence.array(ClosedTab)

/** Resolve the ordinary creation mode without replacing an unsupported persisted choice. */
export function genericMode(draft: typeof Draft.Type | undefined): ProductMode.GenericSessionMode | undefined {
  if (!draft) return
  // Read the missing key too so a legacy draft reacts to its first mode selection.
  const mode = draft.mode

  if (!Object.hasOwn(draft, "mode")) return ProductMode.Default

  if (ProductMode.isID(mode) && ProductMode.isGenericSessionMode(mode)) return mode
}

/** A tab keeps its route only when it differs from the session, and the route's parent only with the route. */
function withRoute(tab: typeof Session.Type) {
  const base = { type: tab.type, server: tab.server, sessionId: tab.sessionId }

  if (!tab.routeSessionId || tab.routeSessionId === tab.sessionId) return base

  const routed = { ...base, routeSessionId: tab.routeSessionId }

  return tab.routeParentId ? { ...routed, routeParentId: tab.routeParentId } : routed
}
