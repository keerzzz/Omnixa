import fs from "fs/promises"
import path from "path"
import { describe, expect } from "bun:test"
import { DateTime, Effect, Layer, Schema } from "effect"
import { NodeFileSystem } from "@effect/platform-node"
import { Bus } from "@omnixa/core/bus"
import { Database } from "@omnixa/core/database/database"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { FileMutation } from "@omnixa/core/file-mutation"
import { Location } from "@omnixa/core/location"
import { LocationMutation } from "@omnixa/core/location-mutation"
import { ProjectTable } from "@omnixa/core/project/sql"
import { AbsolutePath } from "@omnixa/core/schema"
import { Session } from "@omnixa/core/session"
import { SessionMessage } from "@omnixa/core/session/message"
import { SessionMessageTable, SessionTable } from "@omnixa/core/session/sql"
import { Agent } from "@omnixa/schema/agent"
import { Model } from "@omnixa/schema/model"
import { PermissionTier } from "@omnixa/schema/permission-tier"
import { Project } from "@omnixa/schema/project"
import { Provider } from "@omnixa/schema/provider"
import { WorkflowAsset } from "@omnixa/schema/workflow-asset"
import { FSUtil } from "@omnixa/util/fs-util"
import { Global } from "@omnixa/util/global"
import { Hash } from "@omnixa/util/hash"
import { WorkArtifact } from "../src/session/artifact"
import { hostEnvironmentLayer } from "./fixture/environment"
import { location } from "./fixture/location"
import { tmpdir } from "./fixture/tmpdir"
import { it } from "./lib/effect"

const fsLayer = FSUtil.layer.pipe(Layer.provide(NodeFileSystem.layer))

const sessionID = Session.ID.make("ses_artifact_apply")
const projectID = Project.ID.make("proj_artifact_apply")
const published: Array<{ type: string; data: unknown }> = []

function provide(directory: string) {
  const activeLocation = Layer.succeed(
    Location.Service,
    Location.Service.of(location({ directory: AbsolutePath.make(directory) })),
  )
  const globalLayer = Layer.succeed(Global.Service, Global.make({ data: directory }))
  const databaseLayer = Database.layer().pipe(Layer.provide(globalLayer))
  const busLayer = AppNodeBuilder.build(LayerNode.group([Database.node, Bus.node]), [
    Database.node.replace(databaseLayer),
  ])
  const resolution = LocationMutation.layer.pipe(Layer.provide(fsLayer), Layer.provide(activeLocation))
  const mutation = FileMutation.layer.pipe(Layer.provide(fsLayer), Layer.provide(hostEnvironmentLayer))
  const artifact = WorkArtifact.layer.pipe(
    Layer.provide(resolution),
    Layer.provide(mutation),
    Layer.provide(busLayer),
    Layer.provide(fsLayer),
    Layer.provide(databaseLayer),
    Layer.provide(activeLocation),
  )
  return Effect.provide(
    Layer.mergeAll(activeLocation, globalLayer, databaseLayer, busLayer, resolution, mutation, artifact),
  )
}

function withTmp<A, E, R>(f: (directory: string) => Effect.Effect<A, E, R>) {
  return Effect.acquireRelease(
    Effect.promise(() => tmpdir()),
    (tmp) => Effect.promise(() => tmp[Symbol.asyncDispose]()),
  ).pipe(Effect.flatMap((tmp) => f(tmp.path)))
}

const seedCandidate = Effect.fnUntraced(function* (
  directory: string,
  text: string,
  messageID = SessionMessage.ID.create(),
) {
  const { db } = yield* Database.Service
  const existingProject = yield* db.select().from(ProjectTable).all().pipe(Effect.orDie)
  if (existingProject.length === 0) {
    yield* db
      .insert(ProjectTable)
      .values({ id: projectID, worktree: AbsolutePath.make(directory), sandboxes: [] })
      .run()
      .pipe(Effect.orDie)
  }
  const existingSession = yield* db.select().from(SessionTable).all().pipe(Effect.orDie)
  if (existingSession.length === 0) {
    yield* db
      .insert(SessionTable)
      .values({
        id: sessionID,
        project_id: projectID,
        mode: "work",
        slug: sessionID,
        directory: AbsolutePath.make(directory),
        version: "test",
        permission_tier: PermissionTier.Default,
        time_created: 1,
        time_updated: 1,
      })
      .run()
      .pipe(Effect.orDie)
  }
  const seqRows = yield* db.select().from(SessionMessageTable).all().pipe(Effect.orDie)
  const encoded = Schema.encodeSync(SessionMessage.Info)({
    id: messageID,
    type: "assistant",
    agent: Agent.ID.make("work-orchestrator"),
    model: { id: Model.ID.make("test"), providerID: Provider.ID.make("test") },
    content: [{ type: "text", text }],
    time: { created: DateTime.makeUnsafe(2), completed: DateTime.makeUnsafe(3) },
  })
  const { id, type, ...data } = encoded
  yield* db
    .insert(SessionMessageTable)
    .values({
      id: SessionMessage.ID.make(id),
      session_id: sessionID,
      seq: seqRows.length + 1,
      type,
      time_created: 2,
      time_updated: 2,
      data,
    })
    .run()
    .pipe(Effect.orDie)
  return {
    messageID,
    digest: WorkflowAsset.Revision.make(Hash.sha256(Buffer.from(text))),
  }
})

describe("WorkArtifact.apply", () => {
  it.live("writes the candidate to the current location atomically and publishes the event", () =>
    withTmp((directory) =>
      Effect.gen(function* () {
        published.length = 0
        const bus = yield* Bus.Service
        const unsub = yield* bus.listen((event) =>
          Effect.sync(() => {
            published.push({ type: event.type, data: event.data })
          }),
        )
        yield* Effect.addFinalizer(() => unsub)
        const service = yield* WorkArtifact.Service
        const candidate = yield* seedCandidate(directory, "# 分镜脚本\n\n镜头一")
        const result = yield* service.apply({
          sessionID,
          messageID: candidate.messageID,
          expectedContentDigest: candidate.digest,
          title: "视频分镜脚本",
          relativePath: "分镜脚本.md",
          overwrite: false,
          clientIntentID: "intent-1",
        })
        expect(result.artifact.status).toBe("available")
        expect(result.artifact.mediaType).toBe("text/markdown")
        expect(yield* Effect.promise(() => fs.readFile(path.join(directory, "分镜脚本.md"), "utf8"))).toBe(
          "# 分镜脚本\n\n镜头一",
        )
        expect(published).toEqual([
          { type: "work.artifact_applied", data: { sessionID, artifactID: result.artifact.id } },
        ])
      }).pipe(provide(directory)),
    ),
  )

  it.live("rejects a relative path escaping the location", () =>
    withTmp((directory) =>
      Effect.gen(function* () {
        const service = yield* WorkArtifact.Service
        const candidate = yield* seedCandidate(directory, "x")
        const failure = yield* service
          .apply({
            sessionID,
            messageID: candidate.messageID,
            expectedContentDigest: candidate.digest,
            title: "x",
            relativePath: "../escape.md",
            overwrite: false,
            clientIntentID: "intent-escape",
          })
          .pipe(Effect.flip)
        expect(failure._tag).toBe("WorkArtifact.PathValidation")
      }).pipe(provide(directory)),
    ),
  )

  it.live("rejects an absolute path", () =>
    withTmp((directory) =>
      Effect.gen(function* () {
        const service = yield* WorkArtifact.Service
        const candidate = yield* seedCandidate(directory, "x")
        const failure = yield* service
          .apply({
            sessionID,
            messageID: candidate.messageID,
            expectedContentDigest: candidate.digest,
            title: "x",
            relativePath: "/etc/escape.md",
            overwrite: false,
            clientIntentID: "intent-abs",
          })
          .pipe(Effect.flip)
        expect(failure._tag).toBe("WorkArtifact.PathValidation")
      }).pipe(provide(directory)),
    ),
  )

  it.live("rejects an existing target when overwrite is not confirmed", () =>
    withTmp((directory) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => fs.writeFile(path.join(directory, "分镜脚本.md"), "existing"))
        const service = yield* WorkArtifact.Service
        const candidate = yield* seedCandidate(directory, "new")
        const failure = yield* service
          .apply({
            sessionID,
            messageID: candidate.messageID,
            expectedContentDigest: candidate.digest,
            title: "x",
            relativePath: "分镜脚本.md",
            overwrite: false,
            clientIntentID: "intent-no-overwrite",
          })
          .pipe(Effect.flip)
        expect(failure._tag).toBe("WorkArtifact.Conflict")
      }).pipe(provide(directory)),
    ),
  )

  it.live("overwrites an existing target when overwrite and expectedFileDigest match", () =>
    withTmp((directory) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => fs.writeFile(path.join(directory, "分镜脚本.md"), "existing"))
        const service = yield* WorkArtifact.Service
        const candidate = yield* seedCandidate(directory, "new")
        const result = yield* service.apply({
          sessionID,
          messageID: candidate.messageID,
          expectedContentDigest: candidate.digest,
          title: "x",
          relativePath: "分镜脚本.md",
          overwrite: true,
          expectedFileDigest: WorkflowAsset.Revision.make(Hash.sha256("existing")),
          clientIntentID: "intent-overwrite",
        })
        expect(result.existed).toBe(true)
        expect(yield* Effect.promise(() => fs.readFile(path.join(directory, "分镜脚本.md"), "utf8"))).toBe("new")
      }).pipe(provide(directory)),
    ),
  )

  it.live("second concurrent apply without overwrite fails with conflict, not silent overwrite", () =>
    withTmp((directory) =>
      Effect.gen(function* () {
        const service = yield* WorkArtifact.Service
        const first = yield* seedCandidate(directory, "first")
        const second = yield* seedCandidate(directory, "second")
        const input = {
          sessionID,
          messageID: first.messageID,
          expectedContentDigest: first.digest,
          title: "x",
          relativePath: "concurrent.md",
          overwrite: false,
          clientIntentID: "intent-c1",
        }
        const input2 = {
          sessionID,
          messageID: second.messageID,
          expectedContentDigest: second.digest,
          title: "x",
          relativePath: "concurrent.md",
          overwrite: false,
          clientIntentID: "intent-c2",
        }
        const results = yield* Effect.all(
          [service.apply(input).pipe(Effect.exit), service.apply(input2).pipe(Effect.exit)],
          { concurrency: 2 },
        )
        const successes = results.filter((r) => r._tag === "Success")
        const failures = results.filter((r) => r._tag === "Failure")
        expect(successes).toHaveLength(1)
        expect(failures).toHaveLength(1)
        const failureCause = (failures[0] as { cause: unknown }).cause
        const pretty = String(failureCause)
        expect(pretty).toContain("WorkArtifact.Conflict")
        const content = yield* Effect.promise(() => fs.readFile(path.join(directory, "concurrent.md"), "utf8"))
        expect(["first", "second"]).toContain(content)
      }).pipe(provide(directory)),
    ),
  )
})
