import fs from "node:fs/promises"
import path from "node:path"
import { expect } from "bun:test"
import { Context, DateTime, Effect, Layer, Schema } from "effect"
import { sql } from "drizzle-orm"
import { HttpEffect, HttpRouter, HttpServer } from "effect/http"
import { Database } from "@omnixa/core/database/database"
import { Location } from "@omnixa/core/location"
import { LocationServiceMap } from "@omnixa/core/location-services"
import { Model } from "@omnixa/core/model"
import { Provider } from "@omnixa/core/provider"
import { Session } from "@omnixa/core/session"
import { SessionMessage } from "@omnixa/core/session/message"
import { SessionMessageTable } from "@omnixa/core/session/sql"
import { Agent } from "@omnixa/schema/agent"
import { AbsolutePath } from "@omnixa/schema/schema"
import { WorkArtifact } from "@omnixa/schema/work-artifact"
import { WorkPreset } from "@omnixa/schema/work-preset"
import { WorkReview } from "@omnixa/schema/work-review"
import { WorkflowAsset } from "@omnixa/schema/workflow-asset"
import { Hash } from "@omnixa/util/hash"
import { useOfflineCatalog } from "../../core/test/fixture/models"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { createRoutes } from "../src/routes"

function bootWithDb(directory: string, dbPath: string) {
  return Effect.gen(function* () {
    const context = yield* Layer.build(
      createRoutes({
        password: "secret",
        database: { path: dbPath },
        config: { directory: path.join(directory, "config"), project: false, content: "{}" },
        models: { fetch: false },
        fs: { filewatcher: false },
      }).pipe(Layer.provide(HttpServer.layerServices)),
    )
    const handler = Context.get(context, HttpRouter.HttpRouter)
      .asHttpEffect()
      .pipe(HttpEffect.toWebHandlerWith(context))
    const request = (route: string, input: { body?: unknown; directory?: string; method?: string } = {}) =>
      Effect.promise(() => {
        const url = new URL(route, "http://omnixa.local")
        url.searchParams.set("directory", input.directory ?? directory)
        return handler(
          new Request(url, {
            method: input.method ?? (input.body === undefined ? "GET" : "POST"),
            headers: {
              "content-type": "application/json",
              authorization: `Basic ${btoa("omnixa:secret")}`,
            },
            body: input.body === undefined ? undefined : JSON.stringify(input.body),
          }),
        )
      })
    return { context, request }
  })
}

const seedCandidate = Effect.fnUntraced(function* (
  db: Database.Interface["db"],
  sessionID: Session.ID,
  seq: number,
  text: string,
) {
  const messageID = SessionMessage.ID.create()
  const encoded = Schema.encodeSync(SessionMessage.Info)({
    id: messageID,
    type: "assistant",
    agent: Agent.ID.make("work-orchestrator"),
    model: { id: Model.ID.make("fixture"), providerID: Provider.ID.make("fixture") },
    content: [{ type: "text", text }],
    time: { created: DateTime.makeUnsafe(seq * 10), completed: DateTime.makeUnsafe(seq * 10 + 1) },
  })
  const { id, type, ...data } = encoded
  yield* db
    .insert(SessionMessageTable)
    .values({
      id: SessionMessage.ID.make(id),
      session_id: sessionID,
      seq,
      type,
      time_created: seq * 10,
      time_updated: seq * 10 + 1,
      data,
    })
    .run()
    .pipe(Effect.orDie)
  return {
    messageID,
    digest: WorkflowAsset.Revision.make(Hash.sha256(Buffer.from(text))),
  }
})

it.live("HTTP work-preset CRUD, CAS conflicts, and fail-closed broken overrides", () =>
  Effect.gen(function* () {
    const dir = (yield* tmpdirScoped()).path
    const dbPath = path.join(dir, "presets.db")
    const server = yield* bootWithDb(dir, dbPath)

    // Lists 8 builtin presets.
    const listRes = yield* server.request("/work-preset")
    expect(listRes.status).toBe(200)
    const listed = Schema.decodeUnknownSync(WorkPreset.ListResult)(yield* Effect.promise(() => listRes.json()))
    expect(listed.presets).toHaveLength(8)

    // Create a custom preset via /work-preset/apply.
    const candidate = {
      id: "http-playbook",
      title: "HTTP Playbook",
      category: "it-development",
      description: "Playbook created over HTTP",
      guided: false,
      guidance: "HTTP_PLAYBOOK_GUIDANCE_V1",
      questions: [],
      outputType: "markdown",
      artifact: { title: "HTTP Output", filename: "http-output.md" },
      recommendedAgent: "work-orchestrator",
      requireReview: true,
      linkedAssets: [],
    }
    const applyRes = yield* server.request("/work-preset/apply", {
      body: { scope: "location", candidate, overwrite: false },
    })
    expect(applyRes.status).toBe(200)
    const created = Schema.decodeUnknownSync(WorkPreset.Preset)(yield* Effect.promise(() => applyRes.json()))
    expect(created.origin).toBe("location")

    // Stale baseRevision returns 409 ConflictError.
    const staleRes = yield* server.request("/work-preset/apply", {
      body: {
        scope: "location",
        candidate: { ...candidate, guidance: "HTTP_PLAYBOOK_GUIDANCE_V2" },
        baseRevision: "0".repeat(64),
        overwrite: true,
      },
    })
    expect(staleRes.status).toBe(409)

    // Read content and toggle preferences.
    const contentRes = yield* server.request(`/work-preset/content?id=http-playbook`)
    expect(contentRes.status).toBe(200)
    const content = Schema.decodeUnknownSync(WorkPreset.Preset)(yield* Effect.promise(() => contentRes.json()))
    expect(content.content).toContain("HTTP_PLAYBOOK_GUIDANCE_V1")

    const prefRes = yield* server.request("/work-preset/preferences", {
      body: { id: "http-playbook", pinned: true, enabled: true },
    })
    expect(prefRes.status).toBe(200)
    const prefPreset = Schema.decodeUnknownSync(WorkPreset.Preset)(yield* Effect.promise(() => prefRes.json()))
    expect(prefPreset.pinned).toBe(true)

    // Broken override fails closed on /work-preset/content.
    yield* Effect.promise(() =>
      fs.writeFile(path.join(dir, ".omnixa", "work-presets", "arch-adr.md"), "---\nid: arch-adr\n---\n\n"),
    )
    const brokenContent = yield* server.request("/work-preset/content?id=arch-adr")
    expect(brokenContent.status).toBe(400)

    // Remove preset.
    const removeRes = yield* server.request("/work-preset/delete", {
      body: { scope: "location", relativePath: "http-playbook.md", baseRevision: created.revision },
    })
    expect(removeRes.status).toBe(200)
  }),
)

it.live("HTTP session work adoption, work-artifact status/review/apply, idempotency, and cold reopen", () =>
  Effect.gen(function* () {
    const dir = (yield* tmpdirScoped()).path
    const dbPath = path.join(dir, "work-closure.db")

    const { sessionID, artifactID, candidateDigest } = yield* Effect.scoped(
      Effect.gen(function* () {
        const server = yield* bootWithDb(dir, dbPath)
        const db = Context.get(server.context, Database.Service).db

        // Create Work session adopting arch-adr (requireReview: true).
        const createRes = yield* server.request("/api/session", {
          body: {
            mode: "work",
            location: { directory: dir },
            workAdoption: { source: "preset", presetID: "arch-adr" },
            workContract: { source: "ad-hoc", contractVersion: 1, requireReview: false },
          },
        })
        expect(createRes.status).toBe(200)
        const createdBody = Schema.decodeUnknownSync(
          Schema.Struct({
            data: Schema.Struct({
              id: Session.ID,
              workContract: Schema.optional(
                Schema.Struct({
                  requireReview: Schema.optional(Schema.Boolean),
                }),
              ),
            }),
          }),
        )(yield* Effect.promise(() => createRes.json()))
        const sid = createdBody.data.id
        expect(createdBody.data.workContract?.requireReview).toBe(true)

        // Seed assistant candidate message.
        const c1 = yield* seedCandidate(db, sid, 1, "# ADR Draft\n\nApproved architecture.")

        // Status shows requireReview: true and no artifact yet.
        const statusBefore = yield* server.request(`/session/${sid}/work-artifact`)
        expect(statusBefore.status).toBe(200)
        const statusData = Schema.decodeUnknownSync(WorkArtifact.StatusResult)(
          yield* Effect.promise(() => statusBefore.json()),
        )
        expect(statusData.requireReview).toBe(true)
        expect(statusData.artifact).toBeUndefined()

        // Apply before review approval fails with 409.
        const blockedRes = yield* server.request(`/session/${sid}/work-artifact/apply`, {
          body: {
            messageID: c1.messageID,
            expectedContentDigest: c1.digest,
            title: "ADR",
            relativePath: "ADR.md",
            overwrite: false,
            clientIntentID: "http-intent-1",
          },
        })
        expect(blockedRes.status).toBe(409)

        // Review transition: submit -> approve.
        const submitRes = yield* server.request(`/session/${sid}/work-artifact/review`, {
          body: { action: "submit", messageID: c1.messageID },
        })
        expect(submitRes.status).toBe(200)
        const approveRes = yield* server.request(`/session/${sid}/work-artifact/review`, {
          body: { action: "approve", messageID: c1.messageID },
        })
        expect(approveRes.status).toBe(200)
        const approvedReview = Schema.decodeUnknownSync(WorkReview.Review)(
          yield* Effect.promise(() => approveRes.json()),
        )
        expect(approvedReview.state).toBe("resolved")

        // Illegal transition (submit again after resolved) returns 409.
        const illegalRes = yield* server.request(`/session/${sid}/work-artifact/review`, {
          body: { action: "submit", messageID: c1.messageID },
        })
        expect(illegalRes.status).toBe(409)

        // Apply succeeds and persists file + record.
        const applyRes = yield* server.request(`/session/${sid}/work-artifact/apply`, {
          body: {
            messageID: c1.messageID,
            expectedContentDigest: c1.digest,
            title: "ADR",
            relativePath: "ADR.md",
            overwrite: false,
            expectedReviewRevision: approvedReview.artifactRevision,
            clientIntentID: "http-intent-1",
          },
        })
        expect(applyRes.status).toBe(200)
        const applied = Schema.decodeUnknownSync(WorkArtifact.ArtifactRecord)(
          yield* Effect.promise(() => applyRes.json()),
        )
        expect(yield* Effect.promise(() => fs.readFile(path.join(dir, "ADR.md"), "utf8"))).toBe(
          "# ADR Draft\n\nApproved architecture.",
        )

        // Retry with same clientIntentID succeeds idempotently even after external disk edit.
        yield* Effect.promise(() => fs.writeFile(path.join(dir, "ADR.md"), "external edit"))
        const retryRes = yield* server.request(`/session/${sid}/work-artifact/apply`, {
          body: {
            messageID: c1.messageID,
            expectedContentDigest: c1.digest,
            title: "ADR",
            relativePath: "ADR.md",
            overwrite: false,
            expectedReviewRevision: approvedReview.artifactRevision,
            clientIntentID: "http-intent-1",
          },
        })
        expect(retryRes.status).toBe(200)
        const retried = Schema.decodeUnknownSync(WorkArtifact.ArtifactRecord)(
          yield* Effect.promise(() => retryRes.json()),
        )
        expect(retried.id).toBe(applied.id)
        expect(yield* Effect.promise(() => fs.readFile(path.join(dir, "ADR.md"), "utf8"))).toBe("external edit")

        // Prompt with invalid workWorkflow returns 400 InvalidRequestError.
        const badWorkflowPrompt = yield* server.request(`/api/session/${sid}/prompt`, {
          body: {
            text: "Run missing workflow",
            workWorkflow: {
              kind: "run",
              workflow: { kind: "workflow", relativePath: "missing.yaml", revision: "a".repeat(64) },
            },
          },
        })
        expect(badWorkflowPrompt.status).toBe(400)

        return { sessionID: sid, artifactID: applied.id, candidateDigest: c1.digest }
      }),
    )

    // Cold reopen: new server instance over same DB file preserves artifact, review, and workSummary.
    const reopened = yield* bootWithDb(dir, dbPath)
    const statusAfter = yield* reopened.request(`/session/${sessionID}/work-artifact`)
    expect(statusAfter.status).toBe(200)
    const statusJson = Schema.decodeUnknownSync(WorkArtifact.StatusResult)(
      yield* Effect.promise(() => statusAfter.json()),
    )
    expect(statusJson.artifact?.id).toBe(artifactID)
    expect(statusJson.review?.state).toBe("resolved")
    expect(statusJson.review?.artifactRevision).toBe(candidateDigest)

    const sessionRes = yield* reopened.request(`/api/session/${sessionID}`)
    expect(sessionRes.status).toBe(200)
    const sessionBody = Schema.decodeUnknownSync(
      Schema.Struct({
        data: Schema.Struct({
          workReview: Schema.optional(Schema.Struct({ state: Schema.String })),
          workSummary: Schema.optional(Schema.Struct({ deliveryState: Schema.String })),
          location: Schema.Record(Schema.String, Schema.Unknown),
        }),
      }),
    )(yield* Effect.promise(() => sessionRes.json()))
    expect(sessionBody.data.workReview?.state).toBe("resolved")
    expect(sessionBody.data.workSummary?.deliveryState).toBe("applied")
    expect("workspaceID" in sessionBody.data.location).toBe(false)
  }),
)

it.live(
  "HTTP positive workWorkflow encoding, frozen workflow revision pinning, broken custom preset blocking, and post-write receipt recovery",
  () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      const dir = tmp.path
      const dbPath = path.join(dir, "work-regression.db")

      const agentMarkdown = [
        "---",
        "kind: agent",
        "name: http-wf-worker",
        "description: HTTP workflow worker",
        "config: |",
        "  model: fixture/fixture",
        "  mode: subagent",
        "---",
        "HTTP worker system prompt.",
        "",
      ].join("\n")
      const wfV1 = JSON.stringify({
        kind: "workflow",
        name: "http-review",
        description: "HTTP review v1",
        version: "1",
        steps: [{ id: "draft", name: "Draft", agent: "http-wf-worker", input: { prompt: "HTTP_WF_V1" } }],
      })
      const wfV2 = JSON.stringify({
        kind: "workflow",
        name: "http-review",
        description: "HTTP review v2",
        version: "2",
        steps: [{ id: "draft", name: "Draft", agent: "http-wf-worker", input: { prompt: "HTTP_WF_V2" } }],
      })
      const revV1 = Hash.sha256(wfV1)
      const revV2 = Hash.sha256(wfV2)

      yield* Effect.promise(async () => {
        await fs.mkdir(path.join(dir, ".omnixa", "agents"), { recursive: true })
        await fs.mkdir(path.join(dir, ".omnixa", "workflows"), { recursive: true })
        await fs.writeFile(path.join(dir, ".omnixa", "agents", "http-wf-worker.md"), agentMarkdown)
        await fs.writeFile(path.join(dir, ".omnixa", "workflows", "review.yaml"), wfV1)
      })

      const server = yield* bootWithDb(dir, dbPath)
      const locations = Context.get(server.context, LocationServiceMap.Service)
      const locationContext = yield* locations.contextEffect(Location.Ref.make({ directory: AbsolutePath.make(dir) }))
      yield* useOfflineCatalog([
        {
          info: Provider.Info.make({
            ...Provider.Info.empty(Provider.ID.make("fixture")),
            activation: "enabled",
            package: "@omnixa/ai/providers/openai/responses",
          }),
          models: [Model.Info.default(Provider.ID.make("fixture"), Model.ID.make("fixture"))],
        },
      ]).pipe(Effect.provideContext(locationContext))

      // 1. Custom-filename override corrupted on disk must not fall back to builtin.
      const baseRes = yield* server.request("/work-preset/content?id=write-prd")
      expect(baseRes.status).toBe(200)
      const base = Schema.decodeUnknownSync(WorkPreset.Preset)(yield* Effect.promise(() => baseRes.json()))
      const overlayRes = yield* server.request("/work-preset/apply", {
        body: {
          scope: "location",
          relativePath: "custom-adr-name.md",
          overwrite: false,
          candidate: {
            id: base.id,
            title: base.title,
            category: base.category,
            description: base.description,
            guided: base.guided,
            guidance: "Location override requiring review",
            questions: base.questions,
            outputType: base.outputType,
            artifact: base.artifact,
            recommendedAgent: base.recommendedAgent,
            requireReview: true,
            linkedAssets: base.linkedAssets,
          },
        },
      })
      expect(overlayRes.status).toBe(200)

      yield* Effect.promise(() =>
        fs.writeFile(path.join(dir, ".omnixa", "work-presets", "custom-adr-name.md"), "---\nid: [unclosed\n---\nBad"),
      )
      const brokenContentRes = yield* server.request("/work-preset/content?id=write-prd")
      expect(brokenContentRes.status).toBe(400)
      const brokenAdoptRes = yield* server.request("/api/session", {
        body: {
          title: "Broken preset session",
          mode: "work",
          location: { directory: dir },
          workAdoption: { source: "preset", presetID: "write-prd" },
        },
      })
      expect(brokenAdoptRes.status).toBe(400)
      yield* Effect.promise(() => fs.unlink(path.join(dir, ".omnixa", "work-presets", "custom-adr-name.md")))

      // 2. Positive HTTP workWorkflow prompt returns 200 plain JSON and enforces v1 over disk v2.
      const boundCreate = yield* server.request("/api/session", {
        body: {
          title: "Bound HTTP Workflow",
          mode: "work",
          agent: "meta",
          model: { providerID: "fixture", id: "fixture" },
          location: { directory: dir },
          workAdoption: {
            source: "workflow",
            workflow: { kind: "workflow", relativePath: "review.yaml", revision: revV1 },
          },
        },
      })
      const boundBody = Schema.decodeUnknownSync(Schema.Struct({ data: Schema.Struct({ id: Schema.String }) }))(
        yield* Effect.promise(() => boundCreate.json()),
      )
      expect({ status: boundCreate.status, body: boundBody }).toMatchObject({ status: 200 })
      const boundSid = boundBody.data.id

      yield* Effect.promise(() => fs.writeFile(path.join(dir, ".omnixa", "workflows", "review.yaml"), wfV2))

      const status = yield* server.request(`/session/${boundSid}/workflow`)
      expect(status.status).toBe(200)
      expect(yield* Effect.promise(() => status.json())).toEqual({
        steps: [],
        adoptedWorkflow: {
          name: "http-review",
          relativePath: "review.yaml",
          revision: revV1,
          steps: [{ id: "draft", name: "Draft", agent: "http-wf-worker" }],
        },
      })

      const v2PromptRes = yield* server.request(`/api/session/${boundSid}/prompt`, {
        body: {
          text: "Try mutated v2",
          workWorkflow: { kind: "run", workflow: { kind: "workflow", relativePath: "review.yaml", revision: revV2 } },
          resume: false,
        },
      })
      expect(v2PromptRes.status).toBe(400)

      const v1PromptID = SessionMessage.ID.make("msg_http_wf_v1_0001")
      const v1PromptRes = yield* server.request(`/api/session/${boundSid}/prompt`, {
        body: {
          id: v1PromptID,
          text: "Run adopted v1",
          workWorkflow: { kind: "run", workflow: { kind: "workflow", relativePath: "review.yaml", revision: revV1 } },
          resume: false,
        },
      })
      expect(v1PromptRes.status).toBe(200)
      const v1Json = Schema.decodeUnknownSync(
        Schema.Struct({
          data: Schema.Struct({
            id: Schema.String,
            payload: Schema.Struct({
              metadata: Schema.optional(
                Schema.Struct({
                  workWorkflow: Schema.optional(
                    Schema.Struct({
                      kind: Schema.optional(Schema.String),
                      workflow: Schema.optional(Schema.Struct({ revision: Schema.optional(Schema.String) })),
                    }),
                  ),
                }),
              ),
            }),
          }),
        }),
      )(yield* Effect.promise(() => v1PromptRes.json()))
      expect(v1Json.data.id).toBe(v1PromptID)
      expect(v1Json.data.payload.metadata?.workWorkflow?.kind).toBe("run")
      expect(v1Json.data.payload.metadata?.workWorkflow?.workflow?.revision).toBe(revV1)

      // 3. Post-write artifact commit failure + same clientIntentID HTTP recovery.
      const c1 = yield* Effect.gen(function* () {
        const { db } = yield* Database.Service
        const candidate = yield* seedCandidate(db, Session.ID.make(boundSid), 1, "# HTTP Recovery\n\nBody")
        yield* db
          .run(
            sql.raw(`CREATE TRIGGER http_fail_artifact_commit BEFORE INSERT ON work_artifact
              WHEN NEW.session_id = '${boundSid}' BEGIN
                SELECT RAISE(ABORT, 'http commit fault');
              END`),
          )
          .pipe(Effect.orDie)
        return candidate
      }).pipe(Effect.provide(server.context))

      const applyPayload = {
        messageID: c1.messageID,
        expectedContentDigest: c1.digest,
        title: "HTTP ADR",
        relativePath: "http-unacked.md",
        overwrite: false,
        clientIntentID: "http-intent-fault-recovery",
      }
      const failedApply = yield* server.request(`/session/${boundSid}/work-artifact/apply`, { body: applyPayload })
      expect(failedApply.status).toBe(500)
      expect(yield* Effect.promise(() => fs.readFile(path.join(dir, "http-unacked.md"), "utf8"))).toBe(
        "# HTTP Recovery\n\nBody",
      )

      yield* Effect.gen(function* () {
        const { db } = yield* Database.Service
        yield* db.run(sql.raw("DROP TRIGGER http_fail_artifact_commit")).pipe(Effect.orDie)
      }).pipe(Effect.provide(server.context))

      const recoveredApply = yield* server.request(`/session/${boundSid}/work-artifact/apply`, { body: applyPayload })
      expect(recoveredApply.status).toBe(200)
      const statusRes = yield* server.request(`/session/${boundSid}/work-artifact`)
      expect(statusRes.status).toBe(200)
      const statusData = Schema.decodeUnknownSync(WorkArtifact.StatusResult)(
        yield* Effect.promise(() => statusRes.json()),
      )
      expect(statusData.artifact?.relativePath).toBe("http-unacked.md")
    }),
)
