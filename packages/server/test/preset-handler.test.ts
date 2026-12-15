import { expect } from "bun:test"
import path from "node:path"
import { AssetPlacement } from "@omnixa/core/asset-placement"
import { AssistantPresetService } from "@omnixa/core/assistant-preset-service"
import { WorkPresetService } from "@omnixa/core/work-preset-service"
import { ApiNotFoundError, ConflictError, InvalidRequestError } from "@omnixa/protocol/errors"
import { AssistantPreset } from "@omnixa/schema/assistant-preset"
import { WorkPreset } from "@omnixa/schema/work-preset"
import { FSUtil } from "@omnixa/util/fs-util"
import { Global } from "@omnixa/util/global"
import { Context, Effect, Layer, Schema } from "effect"
import { HttpEffect, HttpRouter, HttpServer } from "effect/http"
import { tempGlobalLayer } from "../../core/test/fixture/global"
import { tmpdirScoped } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { createRoutes } from "../src/routes"

const decodeInvalidRequest = Schema.decodeUnknownSync(InvalidRequestError)
const decodeConflict = Schema.decodeUnknownSync(ConflictError)
const decodeNotFound = Schema.decodeUnknownSync(ApiNotFoundError)
const decodeAssistantList = Schema.decodeUnknownSync(AssistantPreset.ListResult)
const decodeWorkList = Schema.decodeUnknownSync(WorkPreset.ListResult)

const decodeTarget = Schema.decodeUnknownSync(AssetPlacement.Target)

const rev = AssistantPreset.Revision.make("a".repeat(64))
const assistantCandidate = {
  id: "daily-brief",
  title: "Daily Briefing",
  description: "Summarize morning inbox",
  guidance: "Keep it short",
}
const workCandidate = WorkPreset.Candidate.make({
  id: "write-prd",
  title: "Write PRD",
  category: "general-office",
  description: "Draft product requirements",
  guided: false,
  guidance: "Draft a concise PRD",
  questions: [],
  outputType: "markdown",
  artifact: { title: "PRD", filename: "doc.md" },
})
const assistantItems = [
  AssistantPreset.Preset.make({ ...assistantCandidate, revision: rev }),
  AssistantPreset.Preset.make({
    id: "code-reviewer",
    title: "PR Auditor",
    description: "Inspect diffs and invariants",
    guidance: "Check invariants",
    origin: "location",
    relativePath: "code-reviewer.md",
    revision: rev,
  }),
]
const workItems = [
  WorkPreset.Preset.make({ ...workCandidate, guided: true, revision: rev }),
  WorkPreset.Preset.make({
    ...workCandidate,
    id: "arch-adr",
    title: "Architecture Decision",
    description: "Record product architecture tradeoffs",
    category: "it-development",
    origin: "location",
    relativePath: "arch-adr.md",
    revision: rev,
  }),
]
const invalid = [
  { scope: "location", relativePath: "broken.md", errorTag: "bad_frontmatter", message: "bad yaml" },
] as const
const assistantDetail = AssistantPreset.Preset.make({ ...assistantItems[0], content: "Morning brief guidance" })
const workDetail = WorkPreset.Preset.make({ ...workItems[0], content: "Draft a concise PRD" })

type Stub<T> = { -readonly [K in keyof T]: T[K] }

const setup = Effect.fnUntraced(function* () {
  const directory = (yield* tmpdirScoped("omnixa-preset-handler-parity-")).path
  const assistant: Stub<AssistantPresetService.Interface> = {
    list: () => Effect.succeed({ presets: assistantItems, invalid }),
    get: () => Effect.succeed(assistantDetail),
    resolveForAdoption: () => Effect.succeed(assistantDetail),
    content: () => Effect.succeed(assistantDetail),
    apply: () => Effect.succeed(assistantDetail),
    remove: () => Effect.void,
    setPreferences: () => Effect.succeed(assistantDetail),
  }
  const work: Stub<WorkPresetService.Interface> = {
    list: () => Effect.succeed({ presets: workItems, invalid }),
    get: () => Effect.succeed(workDetail),
    resolveForAdoption: () => Effect.succeed(workDetail),
    content: () => Effect.succeed(workDetail),
    apply: () => Effect.succeed(workDetail),
    remove: () => Effect.void,
    setPreferences: () => Effect.succeed(workDetail),
  }
  const context = yield* Layer.build(
    createRoutes(
      {
        password: "secret",
        app: { version: "test" },
        database: { path: ":memory:" },
        events: { persist: false },
        config: { directory: path.join(directory, "config"), project: true, content: "{}" },
        models: { fetch: false },
        fs: { filewatcher: false },
      },
      () => [],
      [
        Global.node.replace(tempGlobalLayer),
        AssistantPresetService.node.replace(Layer.succeed(AssistantPresetService.Service, assistant)),
        WorkPresetService.node.replace(Layer.succeed(WorkPresetService.Service, work)),
      ],
    ).pipe(Layer.provide(HttpServer.layerServices)),
  )

  const router = Context.get(context, HttpRouter.HttpRouter).asHttpEffect()
  const handler = router.pipe(HttpEffect.toWebHandlerWith(context))

  const request = (route: string, body?: unknown) =>
    Effect.promise(async () => {
      const url = new URL(route, "http://omnixa.local")
      url.searchParams.set("directory", directory)
      const response = await handler(
        new Request(url, {
          method: body === undefined ? "GET" : "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Basic ${btoa("omnixa:secret")}`,
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        }),
      )
      return {
        status: response.status,
        json: response.status === 204 ? undefined : await response.json(),
      }
    })

  return { directory, assistant, work, request }
})

it.live("filters lists, preserves invalid entries and forwards content parameters", () =>
  Effect.gen(function* () {
    const fixture = yield* setup()
    for (const [query, ids] of [
      ["", ["daily-brief", "code-reviewer"]],
      ["?search=%20DAILY-BRIEF%20", ["daily-brief"]],
      ["?search=auditor", ["code-reviewer"]],
      ["?search=invariants", ["code-reviewer"]],
    ] as const) {
      const response = yield* fixture.request(`/assistant-preset${query}`)
      expect(response.status).toBe(200)
      const listed = decodeAssistantList(response.json)
      expect(listed.presets.map((p) => p.id)).toEqual([...ids])
      expect(listed.invalid).toEqual([...invalid])
    }
    for (const [query, ids] of [
      ["category=it-development", ["arch-adr"]],
      ["search=%20TRADEOFFS%20", ["arch-adr"]],
      ["category=general-office&search=product", ["write-prd"]],
      ["category=general-office&search=tradeoffs", []],
    ] as const) {
      const response = yield* fixture.request(`/work-preset?${query}`)
      expect(response.status).toBe(200)
      const listed = decodeWorkList(response.json)
      expect(listed.presets.map((p) => p.id)).toEqual([...ids])
      expect(listed.invalid).toEqual([...invalid])
    }
    fixture.assistant.content = (query) => {
      expect(query).toEqual({ id: "daily-brief", scope: "location", relativePath: "daily.md" })
      return Effect.succeed(assistantDetail)
    }
    fixture.work.content = (query) => {
      expect(query).toEqual({ id: "write-prd", scope: "global", relativePath: "prd.md" })
      return Effect.succeed(workDetail)
    }
    const assistant = yield* fixture.request("/assistant-preset/content?id=daily-brief&scope=location&path=daily.md")
    expect(assistant.status).toBe(200)
    expect(assistant.json).toMatchObject({ content: assistantDetail.content })
    const work = yield* fixture.request("/work-preset/content?id=write-prd&scope=global&path=prd.md")
    expect(work.status).toBe(200)
    expect(work.json).toMatchObject({ content: workDetail.content })
  }),
)

function failure<E extends Error>(error: E) {
  return { error, run: () => Effect.fail(error) }
}

const missing = { id: "missing" }
const broken = {
  id: "broken",
  scope: "location",
  relativePath: "broken.md",
  errorTag: "bad_frontmatter",
  reason: "bad yaml",
} as const
const failures = {
  assistant: {
    missing: failure(new AssistantPresetService.NotFoundError(missing)),
    broken: failure(new AssistantPresetService.BrokenOverrideError(broken)),
    invalid: failure(new AssistantPresetService.InvalidCandidateError({ reason: "empty guidance" })),
    stale: failure(new AssistantPresetService.StaleRevisionError({ relativePath: "a.md" })),
    overwrite: failure(new AssistantPresetService.OverwriteRequiredError({ relativePath: "b.md" })),
    concurrent: failure(new AssistantPresetService.ConcurrentModificationError({ relativePath: "c.md" })),
    mismatch: failure(new AssistantPresetService.ReadbackMismatchError({ relativePath: "d.md" })),
    write: failure(new AssistantPresetService.WriteFailedError({ relativePath: "a.md", reason: "disk full" })),
  },
  work: {
    missing: failure(new WorkPresetService.NotFoundError(missing)),
    broken: failure(new WorkPresetService.BrokenOverrideError(broken)),
    invalid: failure(new WorkPresetService.InvalidCandidateError({ reason: "bad category" })),
    stale: failure(new WorkPresetService.StaleRevisionError({ relativePath: "a.md" })),
    overwrite: failure(new WorkPresetService.OverwriteRequiredError({ relativePath: "b.md" })),
    concurrent: failure(new WorkPresetService.ConcurrentModificationError({ relativePath: "c.md" })),
    mismatch: failure(new WorkPresetService.ReadbackMismatchError({ relativePath: "d.md" })),
    write: failure(new WorkPresetService.WriteFailedError({ relativePath: "a.md", reason: "disk full" })),
  },
}

for (const name of ["assistant", "work"] as const) {
  it.live(`maps ${name}-preset HTTP errors`, () =>
    Effect.gen(function* () {
      const fixture = yield* setup()
      const stub = fixture[name]
      const errors = failures[name]
      const root = `/${name}-preset`
      const apply = {
        scope: "location",
        overwrite: false,
        candidate: name === "assistant" ? assistantCandidate : workCandidate,
      }
      const remove = { scope: "location", relativePath: "preset.md", baseRevision: rev }
      const preferences = { id: "preset-1", pinned: true }
      const pathError = failure(new AssetPlacement.PathError({ path: "../bad.md", reason: "escapes root" }))
      const mismatch = failure(
        new AssetPlacement.TargetMismatchError({
          expected: decodeTarget({ scope: "global", root: path.resolve(fixture.directory, "global") }),
          actual: decodeTarget({ scope: "location", root: path.resolve(fixture.directory, "location") }),
        }),
      )
      const fs = failure(new FSUtil.FileSystemError({ method: "read", cause: "EACCES" }))
      const invalidRequest = Effect.fnUntraced(function* (
        route: string,
        body: unknown,
        kind: string,
        field?: string,
        message?: string,
      ) {
        const response = yield* fixture.request(root + route, body)
        expect(response.status).toBe(400)
        const error = decodeInvalidRequest(response.json)
        expect(error.kind).toBe(kind)
        expect(error.field).toBe(field)
        if (message !== undefined) expect(error.message).toBe(message)
      })
      const notFound = Effect.fnUntraced(function* (route: string, body?: unknown) {
        const response = yield* fixture.request(root + route, body)
        expect(response.status).toBe(404)
        expect(decodeNotFound(response.json).data.message).toBe(errors.missing.error.message)
      })
      stub.list = pathError.run
      yield* invalidRequest("", undefined, "invalid_target", "scope")
      stub.list = fs.run
      yield* invalidRequest("", undefined, "read_failed", "scope")
      stub.content = errors.missing.run
      yield* notFound("/content?id=missing")
      stub.content = errors.broken.run
      yield* invalidRequest("/content?id=broken", undefined, "broken_override", "id", errors.broken.error.message)
      stub.content = pathError.run
      yield* invalidRequest("/content?id=broken", undefined, "invalid_target", "scope")
      stub.content = mismatch.run
      yield* invalidRequest("/content?id=broken", undefined, "read_failed", "scope")

      for (const conflict of [errors.stale, errors.overwrite, errors.concurrent, errors.mismatch]) {
        stub.apply = conflict.run
        const response = yield* fixture.request(root + "/apply", apply)
        expect(response.status).toBe(409)
        expect(decodeConflict(response.json)).toMatchObject({
          message: conflict.error.message,
          resource: conflict.error.relativePath,
        })
      }
      stub.remove = errors.missing.run
      yield* notFound("/delete", remove)
      stub.remove = errors.stale.run
      const deleted = yield* fixture.request(root + "/delete", remove)
      expect(deleted.status).toBe(409)
      expect(decodeConflict(deleted.json)).toMatchObject({
        message: errors.stale.error.message,
        resource: errors.stale.error.relativePath,
      })
      stub.apply = errors.invalid.run
      stub.remove = errors.invalid.run
      yield* invalidRequest("/apply", apply, "invalid_candidate", undefined, errors.invalid.error.reason)
      yield* invalidRequest("/delete", remove, "invalid_candidate", undefined, errors.invalid.error.reason)
      stub.apply = errors.write.run
      stub.remove = fs.run
      yield* invalidRequest("/apply", apply, "write_failed")
      yield* invalidRequest("/delete", remove, "write_failed")
      stub.setPreferences = errors.missing.run
      yield* notFound("/preferences", preferences)
      stub.setPreferences = errors.broken.run
      yield* invalidRequest("/preferences", preferences, "broken_override", "id")

      // Only Assistant reports placement failures here. Work instead reports invalid candidates.
      for (const placement of [pathError, mismatch]) {
        stub.apply = placement.run
        stub.remove = placement.run
        stub.setPreferences = placement.run
        yield* invalidRequest("/apply", apply, "invalid_target", "scope")
        yield* invalidRequest("/delete", remove, "invalid_target", "scope")
        if (name === "assistant") {
          yield* invalidRequest("/preferences", preferences, "invalid_target", "scope")
          continue
        }
        yield* invalidRequest("/preferences", preferences, "write_failed")
      }
      stub.setPreferences = errors.invalid.run
      yield* invalidRequest(
        "/preferences",
        preferences,
        name === "assistant" ? "write_failed" : "invalid_candidate",
        undefined,
        errors.invalid.error.reason,
      )
    }),
  )
}
