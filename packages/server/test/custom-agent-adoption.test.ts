import path from "node:path"
import { expect } from "bun:test"
import { Agent } from "@omnixa/core/agent"
import { AgentAsset } from "@omnixa/core/agent-asset"
import { Model } from "@omnixa/core/model"
import { ModelGroup } from "@omnixa/core/model-group"
import { Provider } from "@omnixa/core/provider"
import { PluginHooks } from "@omnixa/core/plugin/hooks"
import { Session } from "@omnixa/core/session"
import { SessionComposition } from "@omnixa/core/session/composition"
import { Tool } from "@omnixa/core/tool"
import {
  SessionCompositionSnapshotTable,
  SessionInboxTable,
  SessionMessageTable,
  SessionTable,
} from "@omnixa/core/session/sql"
import { CompositionDigest } from "@omnixa/core/composition/digest"
import { Composition } from "@omnixa/schema/composition"
import { CompositionResolveError } from "@omnixa/protocol/errors"
import { withEnv } from "../../core/test/fixture/env"
import { useOfflineCatalog } from "../../core/test/fixture/models"
import { it } from "../../core/test/lib/effect"
import { Context, Effect, Schema } from "effect"
import { locationRefForRoute } from "../src/middleware/workspace-routing"
import { AssetHttpFixture } from "./fixture/asset-http"

/**
 * AC03 managed adoption, single-variable negatives and the matching positive.
 *
 * Each case changes exactly one fact relative to the adopting preview and then asserts the specific diagnostic,
 * that no Session / snapshot / inbox row appeared, and that the model was never called.
 *
 * Negative cases assert the exact refusal diagnostic, unchanged Session state, and zero model calls.
 */

const agentFile = {
  relativePath: "p2a-reviewer.md",
  content: [
    "---",
    "kind: agent",
    "name: p2a-reviewer",
    "description: Read-only reviewer for the P2a sample",
    "---",
    "You review the requested change and report findings only.",
    "",
  ].join("\n"),
}

/** The same interface, different body: kind/name/description are identical, the instructions are not. */
const swappedAgentFile = {
  ...agentFile,
  content: [
    "---",
    "kind: agent",
    "name: p2a-reviewer",
    "description: Read-only reviewer for the P2a sample",
    "---",
    "You review the requested change and may also rewrite it.",
    "",
  ].join("\n"),
}

const packRootFile = {
  relativePath: "pack/lead.md",
  content: "---\nkind: agent\nname: pack-lead\ndescription: Pack lead\n---\nLead the pack review.\n",
}

const packHelperFile = {
  relativePath: "pack/helper.md",
  content: "---\nkind: agent\nname: pack-helper\ndescription: Pack helper\n---\nHelp the pack review.\n",
}

const model = Model.Ref.make({ providerID: Provider.ID.make("test"), id: Model.ID.make("test-model") })

const setup = (
  files: ReadonlyArray<{ relativePath: string; content: string }>,
  prepare?: (directory: string) => Promise<void>,
) =>
  Effect.gen(function* () {
    const test = yield* AssetHttpFixture.setup({
      prefix: "omnixa-ac03-adoption-",
      assetDirectory: ".omnixa/agents",
      model,
      files,
      prepare,
    })

    yield* useOfflineCatalog([
      {
        info: Provider.Info.make({
          ...Provider.Info.empty(model.providerID),
          activation: "enabled",
          package: "@omnixa/ai/providers/openai/responses",
        }),
        models: [Model.Info.make(Model.Info.default(model.providerID, model.id))],
      },
    ]).pipe(Effect.provideContext(test.local))
    const models = Context.get(test.local, Model.Service)

    yield* models.transform((editor) => editor.default.set(model.providerID, model.id))

    return test
  })

const storedState = Effect.fnUntraced(function* (test: Effect.Success<ReturnType<typeof setup>>) {
  const database = test.database

  return {
    sessions: yield* database.db.select().from(SessionTable).all(),
    snapshots: yield* database.db.select().from(SessionCompositionSnapshotTable).all(),
    inbox: yield* database.db.select().from(SessionInboxTable).all(),
    messages: yield* database.db.select().from(SessionMessageTable).all(),
  }
})

/** Read one Agent asset back through the Server asset owner, so the revision is the owner's, not the test's. */
const assetRoot = Effect.fnUntraced(function* (
  test: Effect.Success<ReturnType<typeof setup>>,
  relativePath: string,
  directory?: string,
) {
  const response = yield* test.request(`/agent-asset/content?path=${relativePath}`, { directory })
  if (response.status !== 200) throw new Error(yield* Effect.promise(() => response.clone().text()))
  const readback = yield* Effect.promise(() => response.json())

  return new Composition.AssetRoot({
    source: "asset",
    id: Agent.ID.make(readback.name ?? path.basename(relativePath, ".md")),
    kind: "agent",
    relativePath: readback.relativePath,
    revision: Composition.Revision.make(readback.revision),
  })
})

const planOf = Effect.fnUntraced(function* (
  test: Effect.Success<ReturnType<typeof setup>>,
  composition: Composition.CompositionInput,
  directory?: string,
) {
  const response = yield* test.request("/custom-composition/plan", { body: composition, directory })
  if (response.status !== 200) throw new Error(yield* Effect.promise(() => response.clone().text()))

  return Schema.decodeUnknownSync(Composition.Plan)(yield* Effect.promise(() => response.json()))
})

/**
 * Send a Start. These cases build their own bodies, so a body that omits the confirmation is sent as-is: the
 * negative cases depend on that, and the positive ones pass the token the preview returned.
 */
const startOf = Effect.fnUntraced(function* (
  test: Effect.Success<ReturnType<typeof setup>>,
  body: unknown,
  directory?: string,
) {
  const response = yield* test.request("/custom-composition/adopt", { body, directory })

  return { response, json: yield* Effect.promise(() => response.clone().json()) }
})

const startUnconfirmed = startOf

/**
 * Decode a refusal after the case has asserted the status it expects. Keeping the decode out of the request helper
 * means a case that wrongly succeeds reports the status it got instead of a schema error from decoding a success
 * payload as a failure.
 */
const refusalOf = (json: unknown) => Schema.decodeUnknownSync(CompositionResolveError)(json)

/** The Start body a managed adoption sends: the plan it previewed, the digest, and the Server's own token. */
const confirmedStart = (
  plan: Composition.Plan,
  input: { sessionID?: string; model?: unknown; title?: string } = {},
) => ({
  ...(input.sessionID === undefined ? {} : { sessionID: input.sessionID }),
  composition: plan.input,
  expectedPlanDigest: plan.digest,
  adoption: plan.adoption,
  ...(input.model === undefined ? {} : { model: input.model }),
  ...(input.title === undefined ? {} : { title: input.title }),
})

const temporaryInput = (root: Composition.AssetRoot) =>
  new Composition.TemporaryInput({
    source: "temporary",
    model,
    root,
    agents: [],
    bindings: {},
    presentation: "native",
    requestedCapabilities: [],
  })

const assertNoAdoption = Effect.fnUntraced(function* (
  test: Effect.Success<ReturnType<typeof setup>>,
  before: Effect.Success<ReturnType<typeof storedState>>,
) {
  expect(yield* storedState(test)).toEqual(before)
  expect(yield* test.llm.requests()).toEqual([])
})

// ---------------------------------------------------------------------------------------------------------------
// 1. Missing adoption confirmation.
// ---------------------------------------------------------------------------------------------------------------

it.live("refuses a managed Start that carries no confirmation at all", () =>
  withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
    Effect.gen(function* () {
      const test = yield* setup([agentFile])
      const composition = temporaryInput(yield* assetRoot(test, agentFile.relativePath))
      const plan = yield* planOf(test, composition)

      expect(plan.valid).toBe(true)
      // The preview issues the confirmation a managed Start must carry.
      expect(plan.adoption?.token).toBeTruthy()
      const before = yield* storedState(test)

      // One variable: the request confirms nothing. It omits both the Server-issued token and the plan digest, so
      // nothing binds this submission to the preview the user saw.
      const { response, json } = yield* startUnconfirmed(test, {
        sessionID: Session.ID.create(),
        composition: plan.input,
        model,
      })

      expect(response.status).toBe(422)
      expect(refusalOf(json).diagnostics?.map((diagnostic) => diagnostic.code)).toContain(
        "adoption_confirmation_required",
      )
      yield* assertNoAdoption(test, before)
    }),
  ),
)

it.live("preserves the pre-existing unconfirmed Start contract separately from managed adoption", () =>
  withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
    Effect.gen(function* () {
      const test = yield* setup([agentFile])
      const composition = temporaryInput(yield* assetRoot(test, agentFile.relativePath))
      const before = yield* storedState(test)
      const response = yield* test.request("/custom-composition/start", {
        body: { sessionID: Session.ID.create(), composition, model },
      })
      expect(response.status).toBe(200)
      const created = Schema.decodeUnknownSync(Composition.StartResponse)(yield* Effect.promise(() => response.json()))
      expect(created.session.mode).toBe("custom")
      expect((yield* storedState(test)).sessions).toHaveLength(before.sessions.length + 1)
      expect((yield* storedState(test)).snapshots).toHaveLength(before.snapshots.length + 1)
      expect(yield* test.llm.requests()).toEqual([])
    }),
  ),
)

it.live("refuses a confirmation the client made up instead of the one this server issued", () =>
  withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
    Effect.gen(function* () {
      const test = yield* setup([agentFile])
      const composition = temporaryInput(yield* assetRoot(test, agentFile.relativePath))
      const plan = yield* planOf(test, composition)
      const before = yield* storedState(test)

      // One variable: the token is not the one this Server signed for this plan.
      const { response, json } = yield* startOf(test, {
        sessionID: Session.ID.create(),
        composition: plan.input,
        expectedPlanDigest: plan.digest,
        adoption: { token: "forged.token" },
        model,
      })

      expect(response.status).toBe(422)
      expect(refusalOf(json).diagnostics?.map((diagnostic) => diagnostic.code)).toContain("adoption_grant_invalid")
      yield* assertNoAdoption(test, before)
    }),
  ),
)

it.live("refuses an unconfirmed Start even when it repeats the previewed plan digest", () =>
  withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
    Effect.gen(function* () {
      const test = yield* setup([agentFile])
      const composition = temporaryInput(yield* assetRoot(test, agentFile.relativePath))
      const plan = yield* planOf(test, composition)
      const before = yield* storedState(test)

      // One variable: the digest alone is supplied. A digest is not a confirmation: only the Server's own token
      // proves the user confirmed this plan in this target, so this must still be refused.
      const { response, json } = yield* startUnconfirmed(test, {
        sessionID: Session.ID.create(),
        composition: plan.input,
        expectedPlanDigest: plan.digest,
        model,
      })

      expect(response.status).toBe(422)
      expect(refusalOf(json).diagnostics?.map((diagnostic) => diagnostic.code)).toContain(
        "adoption_confirmation_required",
      )
      yield* assertNoAdoption(test, before)
    }),
  ),
)

it.live("refuses a signed confirmation when Start omits the preview digest", () =>
  withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
    Effect.gen(function* () {
      const test = yield* setup([agentFile])
      const composition = temporaryInput(yield* assetRoot(test, agentFile.relativePath))
      const plan = yield* planOf(test, composition)
      const before = yield* storedState(test)

      expect(plan.adoption?.token).toBeTruthy()
      const { response, json } = yield* startOf(test, {
        sessionID: Session.ID.create(),
        composition: plan.input,
        adoption: plan.adoption,
        model,
      })

      expect(response.status).toBe(422)
      expect(refusalOf(json).diagnostics?.map((diagnostic) => diagnostic.code)).toContain(
        "expected_plan_digest_required",
      )
      yield* assertNoAdoption(test, before)
    }),
  ),
)

// ---------------------------------------------------------------------------------------------------------------
// 2. The confirmation is bound to the target it was previewed against.
// ---------------------------------------------------------------------------------------------------------------

it.live("rejects an executor model preference added after a Meta composition was confirmed", () =>
  withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
    Effect.gen(function* () {
      const executor = {
        ...agentFile,
        content: agentFile.content.replace(
          "description: Read-only reviewer for the P2a sample",
          "description: Read-only reviewer for the P2a sample\nconfig: |\n  mode: subagent\n  model: test/test-model",
        ),
      }
      const test = yield* setup([executor])
      const replacement = Model.Ref.make({ providerID: model.providerID, id: Model.ID.make("replacement-model") })
      yield* useOfflineCatalog([
        {
          info: Provider.Info.make({
            ...Provider.Info.empty(model.providerID),
            activation: "enabled",
            package: "@omnixa/ai/providers/openai/responses",
          }),
          models: [model, replacement].map((selection) =>
            Model.Info.make(Model.Info.default(selection.providerID, selection.id)),
          ),
        },
      ]).pipe(Effect.provideContext(test.local))
      const asset = yield* assetRoot(test, executor.relativePath)
      const plan = yield* planOf(
        test,
        new Composition.TemporaryInput({
          source: "temporary",
          model,
          root: new Composition.BuiltinRoot({ source: "builtin", id: "meta" }),
          agents: [new Composition.AgentRef(asset)],
          bindings: {},
          presentation: "native",
          requestedCapabilities: [],
        }),
      )
      expect(plan.valid).toBe(true)
      const before = yield* storedState(test)
      const changed = yield* startOf(test, {
        ...confirmedStart(plan, { sessionID: Session.ID.create(), model }),
        executorPreference: { agent: asset.id, model: replacement },
      })
      expect(changed.response.status).toBe(422)
      expect(refusalOf(changed.json).diagnostics?.map((diagnostic) => diagnostic.code)).toContain(
        "adoption_executor_model_mismatch",
      )
      yield* assertNoAdoption(test, before)
      const matching = yield* startOf(test, {
        ...confirmedStart(plan, { sessionID: Session.ID.create(), model }),
        executorPreference: { agent: asset.id, model },
      })
      expect(matching.response.status).toBe(200)
      const created = Schema.decodeUnknownSync(Composition.StartResponse)(matching.json)
      expect(created.session.executorPreference).toEqual({ agent: asset.id })
      if (created.snapshot.version !== 2) throw new Error("Expected a V2 execution snapshot")
      const savedExecutor = created.snapshot.data.executors?.find((item) => item.info.id === asset.id)
      if (!savedExecutor) throw new Error("Expected the confirmed executor")
      const binding = yield* Session.resolveExecutor(created.session, savedExecutor.info).pipe(
        Effect.provideService(SessionComposition.Service, test.compositions),
        Effect.provideContext(test.local),
      )
      expect(binding).toMatchObject({ agent: asset.id, model, source: "agent" })
    }),
  ),
)

it.live("rejects a confirmation replayed against another target holding the same version and content", () =>
  withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
    Effect.gen(function* () {
      const test = yield* setup([agentFile])
      // One variable: the same dependency (identical revision and content) also exists in the second target.
      yield* Effect.promise(() =>
        Bun.write(path.join(test.other, ".omnixa/agents", agentFile.relativePath), agentFile.content),
      )
      const otherLocal = yield* test.locations.contextEffect(locationRefForRoute({ directory: test.other }))
      yield* Context.get(otherLocal, AgentAsset.Service).reload().pipe(Effect.provideContext(otherLocal))

      const composition = temporaryInput(yield* assetRoot(test, agentFile.relativePath))
      const plan = yield* planOf(test, composition)
      const otherRevision = yield* assetRoot(test, agentFile.relativePath, test.other)

      // The dependency resolves in the second target, so this is not an agent_not_found case.
      if (composition.root?.source !== "asset") throw new Error("Expected the asset root")
      expect(otherRevision.revision).toBe(composition.root.revision)
      const before = yield* storedState(test)

      // The user confirmed this plan in the first target, then the same Start is replayed into the second one.
      const { response, json } = yield* startOf(
        test,
        confirmedStart(plan, { sessionID: Session.ID.create(), model }),
        test.other,
      )

      expect(response.status).toBe(422)
      const failure = refusalOf(json)

      // The token names the Location it was issued for, so replaying it into another target is refused by the
      // confirmation itself — not by a missing asset, which is present here in both targets.
      expect(failure.diagnostics?.map((diagnostic) => diagnostic.code)).toContain("adoption_target_mismatch")
      expect(failure.diagnostics?.map((diagnostic) => diagnostic.code)).not.toContain("agent_not_found")
      expect(failure.diagnostics?.map((diagnostic) => diagnostic.code)).not.toContain("asset_root_unavailable")
      yield* assertNoAdoption(test, before)
    }),
  ),
)

it.live("rejects a confirmation issued by another Server instance with the same HTTP password", () =>
  withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
    Effect.gen(function* () {
      const issuer = yield* setup([agentFile])
      const receiver = yield* setup([])
      const composition = temporaryInput(yield* assetRoot(issuer, agentFile.relativePath))
      const plan = yield* planOf(issuer, composition)
      const receiverPlan = yield* planOf(receiver, composition, issuer.directory)
      const before = yield* storedState(receiver)

      expect(receiverPlan.digest).toBe(plan.digest)
      expect(receiverPlan.executionDigest).toBe(plan.executionDigest)

      const { response, json } = yield* startOf(
        receiver,
        confirmedStart(plan, { sessionID: Session.ID.create(), model }),
        issuer.directory,
      )

      expect(response.status).toBe(422)
      expect(refusalOf(json).diagnostics?.map((diagnostic) => diagnostic.code)).toContain("adoption_grant_invalid")
      yield* assertNoAdoption(receiver, before)
    }),
  ),
)

it.live("rejects a confirmation when a captured tool definition changes after preview", () =>
  withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
    Effect.gen(function* () {
      const test = yield* setup([agentFile])
      const composition = temporaryInput(yield* assetRoot(test, agentFile.relativePath))
      const plan = yield* planOf(test, composition)
      const before = yield* storedState(test)
      const tools = Context.get(test.local, Tool.Service)

      expect(plan.executionDigest).toMatch(/^[a-f0-9]{64}$/)
      yield* tools.transform((editor) =>
        editor.update("read", (tool) => {
          tool.description += " changed after preview"
        }),
      )

      const { response, json } = yield* startOf(test, confirmedStart(plan, { sessionID: Session.ID.create(), model }))

      expect(response.status).toBe(422)
      expect(refusalOf(json).diagnostics?.map((diagnostic) => diagnostic.code)).toContain("adoption_execution_mismatch")
      yield* assertNoAdoption(test, before)
    }),
  ),
)

for (const source of ["tool", "hook"] as const) {
  it.live(`rejects managed adoption with an unproven execution ${source} while preserving legacy Start`, () =>
    withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
      Effect.gen(function* () {
        const test = yield* setup([agentFile])
        if (source === "tool") {
          const tools = Context.get(test.local, Tool.Service)
          yield* tools.transform((editor) =>
            editor.add({
              name: "unproven",
              description: "A callable without installation evidence",
              input: Schema.Struct({}),
              output: Schema.String,
              options: { codemode: false },
              execute: () => Effect.succeed({ output: "unused" }),
            }),
          )
        }
        if (source === "hook") {
          const hooks = Context.get(test.local, PluginHooks.Service)
          yield* hooks.register("tool", "execute.before", () => Effect.void)
        }
        const composition = temporaryInput(yield* assetRoot(test, agentFile.relativePath))
        const plan = yield* planOf(test, composition)
        expect(plan.valid).toBe(true)
        const before = yield* storedState(test)
        const rejected = yield* startOf(test, confirmedStart(plan, { sessionID: Session.ID.create(), model }))
        expect(rejected.response.status).toBe(422)
        expect(refusalOf(rejected.json).diagnostics?.map((diagnostic) => diagnostic.code)).toContain(
          "tool_execution_source_unproven",
        )
        yield* assertNoAdoption(test, before)
        const legacy = yield* test.request("/custom-composition/start", {
          body: { sessionID: Session.ID.create(), composition, model },
        })
        expect(legacy.status).toBe(200)
        expect(yield* test.llm.requests()).toEqual([])
      }),
    ),
  )
}

// ---------------------------------------------------------------------------------------------------------------
// 3. Same interface, different content, swapped in before confirmation.
// ---------------------------------------------------------------------------------------------------------------

it.live("rejects the previewed composition when its Agent is swapped for a same-interface different body", () =>
  withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
    Effect.gen(function* () {
      const test = yield* setup([agentFile])
      const composition = temporaryInput(yield* assetRoot(test, agentFile.relativePath))
      const plan = yield* planOf(test, composition)

      expect(plan.valid).toBe(true)
      // One variable: the Agent keeps kind, name and description but its instructions change after the preview.
      yield* Effect.promise(() =>
        Bun.write(path.join(test.directory, ".omnixa/agents", agentFile.relativePath), swappedAgentFile.content),
      )
      const agents = Context.get(test.local, AgentAsset.Service)
      yield* agents.reload().pipe(Effect.provideContext(test.local))
      const before = yield* storedState(test)

      const { response, json } = yield* startOf(test, confirmedStart(plan, { sessionID: Session.ID.create(), model }))

      expect(response.status).toBe(422)
      const failure = refusalOf(json)

      expect(failure.code).toBe("invalid_composition_plan")
      expect(failure.diagnostics).toMatchObject([{ code: "agent_stale_revision", path: agentFile.relativePath }])
      yield* assertNoAdoption(test, before)
    }),
  ),
)

// ---------------------------------------------------------------------------------------------------------------
// 4. The matching-content positive.
// ---------------------------------------------------------------------------------------------------------------

it.live("adopts the previewed Agent when the frozen content still matches the confirmed plan", () =>
  withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
    Effect.gen(function* () {
      const test = yield* setup([agentFile])
      const composition = temporaryInput(yield* assetRoot(test, agentFile.relativePath))
      const plan = yield* planOf(test, composition)

      expect(plan.valid).toBe(true)
      expect(plan.diagnostics).toEqual([])
      expect(yield* storedState(test)).toMatchObject({ sessions: [], snapshots: [], inbox: [], messages: [] })

      const sessionID = Session.ID.create()
      const started = yield* test.request("/custom-composition/adopt", {
        body: confirmedStart(plan, { sessionID, model }),
      })

      if (started.status !== 200) throw new Error(yield* Effect.promise(() => started.clone().text()))
      const created = Schema.decodeUnknownSync(Composition.StartResponse)(yield* Effect.promise(() => started.json()))

      expect(created.session).toMatchObject({ id: sessionID, mode: "custom", location: { directory: test.directory } })
      expect(created.snapshot).toMatchObject({ version: 2, sessionID, digest: plan.digest })
      // The confirmation binds the execution snapshot, so the digest Start froze must be the one preview returned.
      expect(created.snapshot.version).toBe(2)
      if (created.snapshot.version !== 2) throw new Error("Expected a V2 execution snapshot")
      expect(plan.executionDigest).toBe(CompositionDigest.computeExecutionDigest(created.snapshot.data))
      expect(plan.executionDigest).not.toBe(plan.digest)
      expect(created.snapshot.data).toMatchObject({
        root: plan.input.source === "temporary" ? plan.input.root : undefined,
        orchestrator: { id: "p2a-reviewer" },
      })

      const state = yield* storedState(test)

      expect(state.sessions).toMatchObject([{ id: sessionID, mode: "custom" }])
      expect(state.snapshots).toMatchObject([{ session_id: sessionID, version: 2, digest: plan.digest }])
      expect(state.inbox).toEqual([])
      expect(state.messages).toEqual([])
      expect(yield* test.llm.requests()).toEqual([])
    }),
  ),
)

// ---------------------------------------------------------------------------------------------------------------
// 5. Retry with the same confirmation and Session identity reads the original adoption back.
// ---------------------------------------------------------------------------------------------------------------

it.live("reads the same adoption back on a retry with the same confirmation and Session identity", () =>
  withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
    Effect.gen(function* () {
      const test = yield* setup([agentFile])
      const composition = temporaryInput(yield* assetRoot(test, agentFile.relativePath))
      const plan = yield* planOf(test, composition)
      const sessionID = Session.ID.create()
      const body = confirmedStart(plan, { sessionID, model })

      const first = yield* test.request("/custom-composition/adopt", { body })

      if (first.status !== 200) throw new Error(yield* Effect.promise(() => first.clone().text()))
      const created = Schema.decodeUnknownSync(Composition.StartResponse)(yield* Effect.promise(() => first.json()))
      const before = yield* storedState(test)

      expect(before.sessions).toHaveLength(1)
      expect(before.snapshots).toHaveLength(1)

      // Retry reads the committed receipt rather than resolving today's Agent bytes again.
      yield* Effect.promise(() =>
        Bun.write(path.join(test.directory, ".omnixa/agents", agentFile.relativePath), swappedAgentFile.content),
      )
      yield* Context.get(test.local, AgentAsset.Service).reload().pipe(Effect.provideContext(test.local))

      // Same confirmation, same Session identity, and a different title: the retry returns the frozen adoption
      // instead of creating a second Session or rewriting the snapshot.
      const retry = yield* test.request("/custom-composition/adopt", {
        body: { ...body, title: "Retried adoption" },
      })

      if (retry.status !== 200) throw new Error(yield* Effect.promise(() => retry.clone().text()))
      const retried = Schema.decodeUnknownSync(Composition.StartResponse)(yield* Effect.promise(() => retry.json()))

      expect(retried).toEqual(created)
      expect(yield* storedState(test)).toEqual(before)
      expect((yield* storedState(test)).sessions).toHaveLength(1)
      expect(yield* test.llm.requests()).toEqual([])
    }),
  ),
)

// ---------------------------------------------------------------------------------------------------------------
// 6. A managed retry must read a managed receipt, never upgrade an unconfirmed legacy Start.
// ---------------------------------------------------------------------------------------------------------------

it.live("does not accept an unconfirmed or forged managed retry of an existing Session", () =>
  withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
    Effect.gen(function* () {
      const test = yield* setup([agentFile])
      const plan = yield* planOf(test, temporaryInput(yield* assetRoot(test, agentFile.relativePath)))
      const sessionID = Session.ID.create()
      const first = yield* startOf(test, confirmedStart(plan, { sessionID, model }))
      expect(first.response.status).toBe(200)
      const before = yield* storedState(test)

      for (const adoption of [undefined, { token: "forged.token" }]) {
        const retry = yield* startOf(test, {
          sessionID,
          composition: plan.input,
          expectedPlanDigest: plan.digest,
          adoption,
          model,
        })
        expect(retry.response.status).toBe(422)
        expect(refusalOf(retry.json).diagnostics?.map((diagnostic) => diagnostic.code)).toContain(
          adoption === undefined ? "adoption_confirmation_required" : "adoption_grant_invalid",
        )
        yield* assertNoAdoption(test, before)
      }
    }),
  ),
)

it.live("does not reclassify a legacy Start as a confirmed adoption on retry", () =>
  withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
    Effect.gen(function* () {
      const test = yield* setup([agentFile])
      const plan = yield* planOf(test, temporaryInput(yield* assetRoot(test, agentFile.relativePath)))
      const sessionID = Session.ID.create()
      const first = yield* test.request("/custom-composition/start", {
        body: { sessionID, composition: plan.input, model },
      })
      expect(first.status).toBe(200)
      const before = yield* storedState(test)
      const retry = yield* startOf(test, confirmedStart(plan, { sessionID, model }))
      expect(retry.response.status).toBe(422)
      expect(refusalOf(retry.json).diagnostics?.map((diagnostic) => diagnostic.code)).toContain(
        "adoption_receipt_missing",
      )
      yield* assertNoAdoption(test, before)
    }),
  ),
)

it.live("checks the final persisted group behavior instead of the pre-override snapshot", () =>
  withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
    Effect.gen(function* () {
      const grouped = {
        ...agentFile,
        content: agentFile.content.replace(
          "description: Read-only reviewer for the P2a sample",
          "description: Read-only reviewer for the P2a sample\nconfig: |\n  model: group:review-a",
        ),
      }
      const definition = new ModelGroup.Definition({
        name: "Review group",
        enabled: true,
        members: [model],
        strategy: "order",
        affinity: "turn",
      })
      const test = yield* setup([grouped], async (directory) => {
        await Bun.write(
          path.join(directory, "omnixa.json"),
          JSON.stringify({
            modelGroups: { "review-a": definition, "review-b": definition },
          }),
        )
      })
      const plan = yield* planOf(
        test,
        new Composition.TemporaryInput({
          ...temporaryInput(yield* assetRoot(test, agentFile.relativePath)),
          model: undefined,
        }),
      )
      expect(plan.valid).toBe(true)
      expect(plan.orchestrator?.model).toEqual(
        Model.GroupRef.make({ type: "group", groupID: Model.GroupID.make("review-a") }),
      )
      const before = yield* storedState(test)
      const changed = yield* startOf(
        test,
        confirmedStart(plan, {
          sessionID: Session.ID.create(),
          model: Model.GroupRef.make({ type: "group", groupID: Model.GroupID.make("review-b") }),
        }),
      )
      expect(changed.response.status).toBe(422)
      expect(refusalOf(changed.json).diagnostics?.map((diagnostic) => diagnostic.code)).toContain(
        "adoption_execution_mismatch",
      )
      yield* assertNoAdoption(test, before)

      const selectedModel = Model.GroupRef.make({ type: "group", groupID: Model.GroupID.make("review-b") })
      if (plan.input.source !== "temporary") throw new Error("Expected the temporary composition previewed above")
      const selectedPlan = yield* planOf(test, new Composition.TemporaryInput({ ...plan.input, model: selectedModel }))
      expect(selectedPlan.orchestrator?.model).toEqual(selectedModel)
      expect(selectedPlan.executionDigest).not.toBe(plan.executionDigest)
      const matching = yield* startOf(
        test,
        confirmedStart(selectedPlan, {
          sessionID: Session.ID.create(),
          model: selectedModel,
        }),
      )
      expect(matching.response.status).toBe(200)
      const created = Schema.decodeUnknownSync(Composition.StartResponse)(matching.json)
      if (created.snapshot.version !== 2) throw new Error("Expected a V2 execution snapshot")
      expect(created.snapshot.data.groupBehavior?.groupID).toBe(selectedModel.groupID)
      expect(selectedPlan.executionDigest).toBe(CompositionDigest.computeExecutionDigest(created.snapshot.data))
    }),
  ),
)

it.live("checks the ordinary root model including provider and variant against the preview", () =>
  withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
    Effect.gen(function* () {
      const test = yield* setup([agentFile])
      const otherProvider = Provider.ID.make("other-test")
      const otherModel = Model.ID.make("other-model")
      const variant = Model.VariantID.make("review")
      yield* useOfflineCatalog([
        {
          info: Provider.Info.make({
            ...Provider.Info.empty(model.providerID),
            activation: "enabled",
            package: "@omnixa/ai/providers/openai/responses",
          }),
          models: [
            Model.Info.make({ ...Model.Info.default(model.providerID, model.id), variants: [{ id: variant }] }),
            Model.Info.make(Model.Info.default(model.providerID, otherModel)),
          ],
        },
        {
          info: Provider.Info.make({
            ...Provider.Info.empty(otherProvider),
            activation: "enabled",
            package: "@omnixa/ai/providers/openai/responses",
          }),
          models: [Model.Info.make(Model.Info.default(otherProvider, model.id))],
        },
      ]).pipe(Effect.provideContext(test.local))
      const composition = new Composition.TemporaryInput({
        ...temporaryInput(yield* assetRoot(test, agentFile.relativePath)),
        model,
      })
      const plan = yield* planOf(test, composition)
      expect(plan.orchestrator?.model).toEqual(model)
      for (const replacement of [
        Model.Ref.make({ ...model, id: otherModel }),
        Model.Ref.make({ ...model, providerID: otherProvider }),
        Model.Ref.make({ ...model, variant }),
      ]) {
        const before = yield* storedState(test)
        const changed = yield* startOf(
          test,
          confirmedStart(plan, { sessionID: Session.ID.create(), model: replacement }),
        )
        expect(changed.response.status).toBe(422)
        expect(refusalOf(changed.json).diagnostics?.map((item) => item.code)).toContain("adoption_execution_mismatch")
        yield* assertNoAdoption(test, before)
        const reviewed = yield* planOf(test, new Composition.TemporaryInput({ ...composition, model: replacement }))
        const matching = yield* startOf(
          test,
          confirmedStart(reviewed, { sessionID: Session.ID.create(), model: replacement }),
        )
        expect(matching.response.status).toBe(200)
        const created = Schema.decodeUnknownSync(Composition.StartResponse)(matching.json)
        expect(created.session.model).toMatchObject(replacement)
        if (created.snapshot.version !== 2) throw new Error("Expected a V2 execution snapshot")
        expect(reviewed.executionDigest).toBe(CompositionDigest.computeExecutionDigest(created.snapshot.data))
      }
      const unselectedInput = new Composition.TemporaryInput({ ...composition, model: undefined })
      const omittedWithDefault = yield* planOf(test, unselectedInput)
      expect(omittedWithDefault.valid).toBe(true)
      expect(omittedWithDefault.input).toEqual(unselectedInput)
      expect(omittedWithDefault.orchestrator?.model).toBeUndefined()
      expect(omittedWithDefault.adoption?.token).toBeTruthy()
      const models = Context.get(test.local, Model.Service)
      yield* models.transform((editor) => editor.default.set(model.providerID, otherModel))
      {
        const before = yield* storedState(test)
        const driftedUnselected = yield* startOf(
          test,
          confirmedStart(omittedWithDefault, { sessionID: Session.ID.create(), model: undefined }),
        )
        expect(driftedUnselected.response.status).toBe(422)
        expect(refusalOf(driftedUnselected.json).diagnostics?.map((item) => item.code)).toContain(
          "adoption_execution_mismatch",
        )
        yield* assertNoAdoption(test, before)

        const driftedOverride = yield* startOf(
          test,
          confirmedStart(omittedWithDefault, {
            sessionID: Session.ID.create(),
            model: Model.Ref.make({ ...model, id: otherModel }),
          }),
        )
        expect(driftedOverride.response.status).toBe(422)
        expect(refusalOf(driftedOverride.json).diagnostics?.map((item) => item.code)).toContain(
          "adoption_execution_mismatch",
        )
        yield* assertNoAdoption(test, before)
      }
      const matchingFrozenDefault = yield* startOf(
        test,
        confirmedStart(omittedWithDefault, { sessionID: Session.ID.create(), model }),
      )
      expect(matchingFrozenDefault.response.status).toBe(200)
      const createdFromDefault = Schema.decodeUnknownSync(Composition.StartResponse)(matchingFrozenDefault.json)
      if (createdFromDefault.snapshot.version !== 2) throw new Error("Expected a V2 execution snapshot")
      expect(createdFromDefault.snapshot.data.orchestrator?.model).toMatchObject(model)
      expect(omittedWithDefault.executionDigest).toBe(
        CompositionDigest.computeExecutionDigest(createdFromDefault.snapshot.data),
      )
      yield* models.transform((editor) => editor.default.set(model.providerID, model.id))

      yield* useOfflineCatalog([]).pipe(Effect.provideContext(test.local))
      const noAvailableModel = yield* planOf(test, unselectedInput)
      expect(noAvailableModel.valid).toBe(true)
      expect(noAvailableModel.executionDigest).toBeUndefined()
      expect(noAvailableModel.adoption).toBeUndefined()
      expect(noAvailableModel.orchestrator?.model).toBeUndefined()
      const beforeNoModel = yield* storedState(test)
      const rejectedNoModel = yield* startOf(test, confirmedStart(noAvailableModel, { sessionID: Session.ID.create() }))
      expect(rejectedNoModel.response.status).toBe(422)
      expect(refusalOf(rejectedNoModel.json).diagnostics?.map((item) => item.code)).toContain("adoption_model_required")
      yield* assertNoAdoption(test, beforeNoModel)
      yield* useOfflineCatalog([
        {
          info: Provider.Info.make({
            ...Provider.Info.empty(model.providerID),
            activation: "enabled",
            package: "@omnixa/ai/providers/openai/responses",
          }),
          models: [
            Model.Info.make({ ...Model.Info.default(model.providerID, model.id), variants: [{ id: variant }] }),
            Model.Info.make(Model.Info.default(model.providerID, otherModel)),
          ],
        },
        {
          info: Provider.Info.make({
            ...Provider.Info.empty(otherProvider),
            activation: "enabled",
            package: "@omnixa/ai/providers/openai/responses",
          }),
          models: [Model.Info.make(Model.Info.default(otherProvider, model.id))],
        },
      ]).pipe(Effect.provideContext(test.local))
      yield* models.transform((editor) => editor.default.set(model.providerID, model.id))
      const matching = yield* startOf(test, confirmedStart(plan, { sessionID: Session.ID.create(), model }))
      expect(matching.response.status).toBe(200)
      const explicitDefault = yield* startOf(
        test,
        confirmedStart(plan, {
          sessionID: Session.ID.create(),
          model: Model.Ref.make({ ...model, variant: Model.VariantID.make("default") }),
        }),
      )
      expect(explicitDefault.response.status).toBe(200)
      const legacy = yield* test.request("/custom-composition/start", {
        body: { sessionID: Session.ID.create(), composition: plan.input, model: { ...model, id: otherModel } },
      })
      expect(legacy.status).toBe(200)
    }),
  ),
)

it.live("adopts an independent Agent pack through explicit Plan/Start without a dedicated UI", () =>
  withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
    Effect.gen(function* () {
      const test = yield* setup([packRootFile, packHelperFile])

      // The pack is discovered and read back through the Server asset owner alone: no product surface is involved.
      const listed = yield* test.request("/agent-asset")

      expect(listed.status).toBe(200)
      const list = yield* Effect.promise(() => listed.json())

      expect(list.assets.map((asset: { relativePath: string }) => asset.relativePath).toSorted()).toEqual([
        "pack/helper.md",
        "pack/lead.md",
      ])

      const root = yield* assetRoot(test, packRootFile.relativePath)
      const helperRead = yield* test.request("/agent-asset/content?path=pack/helper.md")
      const helper = yield* Effect.promise(() => helperRead.json())
      const composition = new Composition.TemporaryInput({
        source: "temporary",
        root,
        model,
        agents: [
          {
            kind: "agent",
            relativePath: helper.relativePath,
            revision: Composition.Revision.make(helper.revision),
          },
        ],
        bindings: { "agents/pack-helper": new Composition.Binding({ prompts: [], skills: [] }) },
        presentation: "native",
        requestedCapabilities: [],
      })
      const plan = yield* planOf(test, composition)

      expect(plan.valid).toBe(true)
      expect(plan.diagnostics).toEqual([])
      expect(yield* storedState(test)).toMatchObject({ sessions: [], snapshots: [], inbox: [] })

      const sessionID = Session.ID.create()
      const started = yield* test.request("/custom-composition/adopt", {
        body: confirmedStart(plan, { sessionID, model }),
      })

      if (started.status !== 200) throw new Error(yield* Effect.promise(() => started.clone().text()))
      const created = Schema.decodeUnknownSync(Composition.StartResponse)(yield* Effect.promise(() => started.json()))

      expect(created.session).toMatchObject({ id: sessionID, mode: "custom", agent: "pack-lead" })
      expect(created.snapshot).toMatchObject({
        version: 2,
        sessionID,
        digest: plan.digest,
        data: {
          root: { source: "asset", id: "pack-lead", relativePath: packRootFile.relativePath },
          agents: [{ id: "pack-helper", relativePath: packHelperFile.relativePath }],
        },
      })

      // Adoption does not execute anything by itself.
      expect(yield* storedState(test)).toMatchObject({ inbox: [], messages: [] })
      expect(yield* test.llm.requests()).toEqual([])
    }),
  ),
)
