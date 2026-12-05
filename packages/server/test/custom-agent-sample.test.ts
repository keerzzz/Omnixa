import { expect } from "bun:test"
import { Agent } from "@omnixa/core/agent"
import { Model } from "@omnixa/core/model"
import { Provider } from "@omnixa/core/provider"
import { Session } from "@omnixa/core/session"
import {
  SessionCompositionSnapshotTable,
  SessionInboxTable,
  SessionMessageTable,
  SessionTable,
} from "@omnixa/core/session/sql"
import { TestLLM } from "@omnixa/ai/testing"
import { Composition } from "@omnixa/schema/composition"
import { decodeProfile, Info as ProfileInfo } from "@omnixa/schema/custom-profile"
import { CompositionResolveError } from "@omnixa/protocol/errors"
import { Hash } from "@omnixa/util/hash"
import { withEnv } from "../../core/test/fixture/env"
import { useOfflineCatalog } from "../../core/test/fixture/models"
import { awaitWithTimeout, it } from "../../core/test/lib/effect"
import { Context, Effect, Schema, Stream } from "effect"
import { AssetHttpFixture } from "./fixture/asset-http"

/**
 * P2a sample A: a declarative Custom Agent adopted explicitly into a new Session of the selected project, then run
 * by the existing Session Runner. The sample is one asset file plus the composition the user confirms; it needs no
 * dedicated UI and no executable extension.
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

const model = Model.Ref.make({ providerID: Provider.ID.make("test"), id: Model.ID.make("test-model") })

const setup = () =>
  Effect.gen(function* () {
    const test = yield* AssetHttpFixture.setup({
      prefix: "omnixa-p2a-sample-a-",
      assetDirectory: ".omnixa/agents",
      model,
      files: [agentFile],
    })

    // The sample project's own catalog: one offline provider whose model the adopting user selects.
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

it.live("adopts a declarative Custom Agent into a new Session and runs it through the Session Runner", () =>
  withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
    Effect.gen(function* () {
      const test = yield* setup()

      // 1. Import: the asset is listed and reads back with its content revision.
      const listed = yield* test.request("/agent-asset")

      expect(listed.status).toBe(200)
      const list = yield* Effect.promise(() => listed.json())

      expect(list.assets.map((asset: { relativePath: string }) => asset.relativePath)).toEqual(["p2a-reviewer.md"])

      const content = yield* test.request("/agent-asset/content?path=p2a-reviewer.md")

      expect(content.status).toBe(200)
      const readback = yield* Effect.promise(() => content.json())

      expect(readback.revision).toBe(Hash.sha256(Buffer.from(agentFile.content)))

      // 2. Save: the user saves a Custom Profile that adopts this Agent as its root, then reads it back.
      const assetRoot = new Composition.AssetRoot({
        source: "asset",
        id: Agent.ID.make("p2a-reviewer"),
        kind: "agent",
        relativePath: readback.relativePath,
        revision: Composition.Revision.make(readback.revision),
      })
      const saved = yield* test.request("/custom-profile/apply", {
        body: {
          candidate: {
            name: "P2a reviewer",
            description: "Declarative reviewer saved by the user",
            relativePath: "p2a/reviewer.yaml",
            profile: decodeProfile({
              kind: "custom-profile",
              name: "P2a reviewer",
              description: "Declarative reviewer saved by the user",
              root: assetRoot,
              agents: [],
              bindings: {},
              presentation: "native",
              requestedCapabilities: [],
            }),
          },
          overwrite: false,
        },
      })

      if (saved.status !== 200) throw new Error(yield* Effect.promise(() => saved.clone().text()))
      const profile = Schema.decodeUnknownSync(ProfileInfo)(yield* Effect.promise(() => saved.json()))

      // The saved file reads back with a content-addressed revision.
      const reloaded = yield* test.request(
        `/custom-profile/content?${new URLSearchParams({ path: profile.relativePath })}`,
      )

      expect(reloaded.status).toBe(200)
      const readProfile = Schema.decodeUnknownSync(ProfileInfo)(yield* Effect.promise(() => reloaded.json()))

      expect(readProfile.revision).toBe(profile.revision)
      expect(readProfile.profile.root).toEqual(assetRoot)

      // 3. Adopt the saved Profile, not a temporary input.
      const composition = new Composition.ProfileInput({
        source: "profile",
        profilePath: profile.relativePath,
        profileRevision: Composition.Revision.make(profile.revision),
      })
      const planned = yield* test.request("/custom-composition/plan", { body: composition })

      expect(planned.status).toBe(200)
      const plan = Schema.decodeUnknownSync(Composition.Plan)(yield* Effect.promise(() => planned.json()))

      expect(plan.valid).toBe(true)
      expect(yield* storedState(test)).toMatchObject({ sessions: [], snapshots: [], inbox: [], messages: [] })
      expect(yield* test.llm.requests()).toEqual([])

      // 4. Adoption is explicit: the new Session appears only after the user confirms this exact plan.
      const sessionID = Session.ID.create()
      const started = yield* test.request("/custom-composition/start", {
        // The adopting user picks the model for the new Session; nothing is resolved implicitly.
        body: { sessionID, composition: plan.input, expectedPlanDigest: plan.digest, adoption: plan.adoption, model },
      })

      if (started.status !== 200) throw new Error(yield* Effect.promise(() => started.clone().text()))
      const created = Schema.decodeUnknownSync(Composition.StartResponse)(yield* Effect.promise(() => started.json()))

      expect(created.session).toMatchObject({ id: sessionID, mode: "custom", location: { directory: test.directory } })
      expect(created.snapshot).toMatchObject({ version: 2, sessionID, digest: plan.digest })

      // 5. Execution: the existing Session Runner answers through TestLLM, using the adopted agent's instructions.
      // SessionTitle runs concurrently on a background fiber, so route title vs primary requests by shape rather than arrival order.
      const titles = [TestLLM.text("P2a review", "p2a-title")]
      const replies = [TestLLM.text("Reviewed the change; one finding.", "p2a-reviewer-reply")]
      yield* test.llm.serve((request) => {
        const next =
          request.tools.length === 0 && request.generation?.maxTokens === undefined ? titles.shift() : replies.shift()
        return next ?? Stream.die(new Error("Unexpected TestLLM request"))
      })

      // Execution goes through the existing authenticated prompt route, which is the same admission owner the UI uses.
      const prompted = yield* test.request(`/api/session/${sessionID}/prompt`, {
        body: { text: "Review the change." },
      })

      if (prompted.status !== 200) throw new Error(yield* Effect.promise(() => prompted.clone().text()))

      // Wait until both the Session Runner and concurrent title request have settled.
      yield* awaitWithTimeout(test.sessions.wait(sessionID), "Adopted Custom Agent prompt did not settle", "10 seconds")
      yield* awaitWithTimeout(test.llm.wait(2), "Title and adopted Custom Agent prompt did not both run", "10 seconds")

      const requests = yield* test.llm.requests()

      expect(requests.length).toBeGreaterThan(0)

      const prompts = requests.map((request) => JSON.stringify(request))

      // The executed request carries the adopted Agent's own instructions, not the built-in default.
      expect(prompts.some((item) => item.includes("You review the requested change and report findings only."))).toBe(
        true,
      )

      // The reply is durable in the same Session and readable through the existing read path.
      const state = yield* storedState(test)

      expect(state.messages.some((message) => JSON.stringify(message).includes("Reviewed the change"))).toBe(true)
    }),
  ),
)

it.live(
  "creates no Session, snapshot, inbox item, or model call when adoption is unconfirmed or targets elsewhere",
  () =>
    withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
      Effect.gen(function* () {
        const test = yield* setup()

        const content = yield* test.request("/agent-asset/content?path=p2a-reviewer.md")
        const readback = yield* Effect.promise(() => content.json())
        const assetRoot = new Composition.AssetRoot({
          source: "asset",
          id: Agent.ID.make("p2a-reviewer"),
          kind: "agent",
          relativePath: readback.relativePath,
          revision: Composition.Revision.make(readback.revision),
        })
        const composition = new Composition.TemporaryInput({
          source: "temporary",
          root: assetRoot,
          agents: [],
          bindings: {},
          presentation: "native",
          requestedCapabilities: [],
        })
        const planned = yield* test.request("/custom-composition/plan", { body: composition })
        const plan = Schema.decodeUnknownSync(Composition.Plan)(yield* Effect.promise(() => planned.json()))

        expect(plan.valid).toBe(true)
        const before = yield* storedState(test)

        // Cancelling means never confirming: nothing is created.
        expect(before).toMatchObject({ sessions: [], snapshots: [], inbox: [], messages: [] })

        // One variable changed: the confirmed content no longer matches the previewed plan digest.
        const changedRoot = new Composition.AssetRoot({
          ...assetRoot,
          revision: Composition.Revision.make(Hash.sha256(Buffer.from(`${agentFile.content}changed`))),
        })
        const stale = yield* test.request("/custom-composition/start", {
          body: {
            sessionID: Session.ID.create(),
            composition: new Composition.TemporaryInput({ ...composition, root: changedRoot }),
            expectedPlanDigest: plan.digest,
            // The preview's own confirmation, so the refusal is about the changed content, not a missing confirmation.
            adoption: plan.adoption,
            model,
          },
        })

        expect(stale.status).toBe(422)
        // The frozen asset no longer matches what the user previewed: the revision changed, not the target.
        expect(
          Schema.decodeUnknownSync(CompositionResolveError)(yield* Effect.promise(() => stale.json())),
        ).toMatchObject({
          code: "invalid_composition_plan",
          diagnostics: [{ code: "agent_stale_revision", path: "p2a-reviewer.md" }],
        })
        expect(yield* storedState(test)).toEqual(before)
        expect(yield* test.llm.requests()).toEqual([])

        // One variable changed again: the same valid composition is adopted into a different target directory, where
        // the asset does not exist. The target binding must refuse it rather than resolve the source Location's asset.
        const foreign = yield* test.request("/custom-composition/start", {
          body: { sessionID: Session.ID.create(), composition: plan.input, expectedPlanDigest: plan.digest, model },
          directory: test.other,
        })

        expect(foreign.status).toBe(422)
        const foreignFailure = Schema.decodeUnknownSync(CompositionResolveError)(
          yield* Effect.promise(() => foreign.json()),
        )

        expect(foreignFailure.code).toBe("invalid_composition_plan")
        expect(foreignFailure.diagnostics?.map((diagnostic) => diagnostic.code)).toEqual(
          expect.arrayContaining(["agent_not_found", "asset_root_unavailable"]),
        )
        expect(yield* storedState(test)).toEqual(before)
        expect(yield* test.llm.requests()).toEqual([])
      }),
    ),
)
