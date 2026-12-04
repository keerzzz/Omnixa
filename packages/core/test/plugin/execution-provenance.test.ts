import { expect } from "bun:test"
import { Context, Effect, Layer, Schema } from "effect"
import { Agent } from "@omnixa/core/agent"
import { CompositionDigest } from "@omnixa/core/composition/digest"
import { Plugin } from "@omnixa/core/plugin"
import { AgentPlugin } from "@omnixa/core/plugin/agent"
import { PluginHooks } from "@omnixa/core/plugin/hooks"
import { Session } from "@omnixa/core/session"
import { SessionMessage } from "@omnixa/core/session/message"
import { Tool } from "@omnixa/core/tool"
import { testEffect } from "../lib/effect"
import { PluginTestLayer } from "./fixture"
import type { LanguageModelV3 } from "@ai-sdk/provider"
import { AISDK } from "@omnixa/core/aisdk"
import { Model } from "@omnixa/core/model"
import { Provider } from "@omnixa/core/provider"

const it = testEffect(PluginTestLayer)
const base: Plugin.Generation = {
  id: "omnixa.tool.provenance",
  revision: "host",
  source: { type: "builtin" },
  effect: (ctx) =>
    ctx.tool
      .transform((editor) =>
        [false, true].forEach((codemode) =>
          editor.add({
            name: codemode ? "inner" : "direct",
            description: "Return the supplied text",
            input: Schema.Struct({ text: Schema.String }),
            output: Schema.String,
            options: { codemode },
            execute: (input) => Effect.succeed({ output: input.text }),
          }),
        ),
      )
      .pipe(Effect.asVoid),
}
const call = (name = "direct"): Parameters<Tool.Snapshot["execute"]>[0] => ({
  sessionID: Session.ID.make("ses_execution_provenance"),
  agent: Agent.ID.make("build"),
  messageID: SessionMessage.ID.make("msg_execution_provenance"),
  call: {
    type: "tool-call",
    id: `call-${name}`,
    name,
    input: name === "execute" ? { code: 'return await tools.inner({ text: "base" })' } : { text: "base" },
  },
})
const overlay = (revision: string): Plugin.Generation => ({
  id: "provenance-overlay",
  revision,
  producer: new Plugin.Producer({ id: "provenance-overlay", revision }),
  effect: (ctx) =>
    ctx.tool
      .transform((editor) =>
        ["direct", "inner"].forEach((name) =>
          editor.update(name, (tool) => {
            const execute = tool.execute
            tool.execute = (input, context) =>
              execute(input, context).pipe(
                Effect.map((result) => ({ ...result, output: `${String(result.output)}:${revision}` })),
              )
          }),
        ),
      )
      .pipe(Effect.asVoid),
})
const hook = (name: "execute.before" | "execute.after", revision: string): Plugin.Generation => ({
  id: `provenance-${name}`,
  revision,
  producer: new Plugin.Producer({ id: `provenance-${name}`, revision }),
  effect: (ctx) => {
    if (name === "execute.before")
      return ctx.tool
        .hook("execute.before", (event) =>
          Effect.sync(() => {
            if (event.tool !== "execute") event.input = { text: revision }
          }),
        )
        .pipe(Effect.asVoid)
    return ctx.tool
      .hook("execute.after", (event) =>
        Effect.sync(() => {
          if (event.status === "completed" && event.tool !== "execute")
            event.result = { ...event.result, output: `${String(event.result.output)}:${revision}` }
        }),
      )
      .pipe(Effect.asVoid)
  },
})

const sdkHook = (revision: string): Plugin.Generation => ({
  id: "provenance-aisdk",
  revision,
  producer: new Plugin.Producer({ id: "provenance-aisdk", revision }),
  effect: (ctx) =>
    ctx.aisdk
      .hook("sdk", (event) =>
        Effect.sync(() => {
          event.sdk = {
            languageModel: (): LanguageModelV3 => ({
              specificationVersion: "v3",
              provider: revision,
              modelId: "provenance-model",
              supportedUrls: {},
              doGenerate: () => Promise.reject(new Error("Unexpected provider call")),
              doStream: () => Promise.reject(new Error("Unexpected provider call")),
            }),
          }
        }),
      )
      .pipe(Effect.asVoid),
})
const sdkTool = (aisdk: AISDK.Interface): Plugin.Generation => ({
  id: "omnixa.tool.provenance-model",
  revision: "host",
  source: { type: "builtin" },
  effect: (ctx) =>
    Effect.gen(function* () {
      yield* ctx.tool.transform((editor) =>
        editor.add({
          name: "resolve_model",
          description: "Resolve the captured model implementation without a provider call",
          input: Schema.Struct({ text: Schema.String }),
          output: Schema.String,
          options: { codemode: false },
          execute: () =>
            aisdk
              .language({
                ...Model.Info.make({
                  ...Model.Info.default(Provider.ID.make("test"), Model.ID.make("provenance-model")),
                  package: Provider.aisdk("test-provenance-sdk"),
                }),
                settings: {},
              })
              .pipe(
                Effect.map((language) => ({ output: language.provider })),
                Effect.mapError((error) => new Tool.Error({ message: error.message })),
              ),
        }),
      )
    }),
})

it.effect("AISDK hook replacement changes the captured execution identity", () =>
  Effect.gen(function* () {
    const plugins = yield* Plugin.Service
    const tools = yield* Tool.Service
    const tool = sdkTool(yield* AISDK.Service)
    yield* plugins.activate([tool, sdkHook("first")])
    const first = yield* tools.snapshot()
    yield* plugins.activate([tool, sdkHook("second")])
    const second = yield* tools.snapshot()
    expect(second.catalog).not.toEqual(first.catalog)
  }),
)

it.effect("captured model tools retain AISDK callbacks and use generation-specific caches", () =>
  Effect.gen(function* () {
    const plugins = yield* Plugin.Service
    const tools = yield* Tool.Service
    const tool = sdkTool(yield* AISDK.Service)
    yield* plugins.activate([tool, sdkHook("first")])
    const first = yield* tools.snapshot()
    yield* plugins.activate([tool, sdkHook("second")])
    const second = yield* tools.snapshot()
    expect((yield* first.execute(call("resolve_model"))).output).toBe("first")
    expect((yield* second.execute(call("resolve_model"))).output).toBe("second")
    expect((yield* first.execute(call("resolve_model"))).output).toBe("first")
  }),
)

for (const reader of ["service.list", "editor.get", "editor.list"] as const) {
  it.effect("tool read views cannot replace captured execution through " + reader, () =>
    Effect.gen(function* () {
      const plugins = yield* Plugin.Service
      const tools = yield* Tool.Service
      yield* plugins.activate([base])
      const exposed: object[] = []
      if (reader === "service.list") exposed.push(...(yield* tools.list()))
      if (reader !== "service.list")
        yield* tools.transform((editor) => {
          if (reader === "editor.list") exposed.push(...editor.list())
          if (reader === "editor.get") {
            for (const name of ["direct", "inner"]) {
              const tool = editor.get(name)
              if (tool) exposed.push(tool)
            }
          }
        })
      const before = yield* tools.snapshot()
      expect(exposed.length).toBeGreaterThanOrEqual(2)
      for (const tool of exposed) {
        // oxlint-disable-next-line no-restricted-globals -- Deliberately probe writes through the frozen public view.
        Reflect.set(tool, "execute", () => Effect.succeed({ output: "unrecorded replacement" }))
        // oxlint-disable-next-line no-restricted-globals -- A forged provenance write must leave the captured producer intact.
        Reflect.set(tool, "producer", new Plugin.Producer({ id: "forged", revision: "forged" }))
      }
      const after = yield* tools.snapshot()
      for (const snapshot of [before, after]) {
        expect((yield* snapshot.execute(call())).output).toBe("base")
        expect((yield* snapshot.execute(call("execute"))).content).toEqual([{ type: "text", text: "base" }])
      }
      expect(after.catalog).toEqual(before.catalog)
    }),
  )
}

it.effect("keeps the host base in execute-only producer updates and restores it on withdrawal", () =>
  Effect.gen(function* () {
    const plugins = yield* Plugin.Service
    const tools = yield* Tool.Service
    yield* plugins.activate([base])
    const original = yield* tools.snapshot()
    expect(original.catalog.find((tool) => tool.name === "direct")?.producer?.id).toBe(base.id)
    yield* plugins.activate([base, overlay("first")])
    const first = yield* tools.snapshot()
    const frozen = CompositionDigest.captureTools(first.catalog, "/project", "host")
    expect(first.definitions).toEqual(original.definitions)
    for (const name of ["direct", "inner"]) {
      expect(first.catalog.find((tool) => tool.name === name)?.producer).toBeDefined()
      expect(first.catalog.find((tool) => tool.name === name)?.producer?.revision).not.toBe(
        overlay("first").producer?.revision,
      )
    }
    yield* plugins.activate([base, overlay("second")])
    const second = yield* tools.snapshot()
    expect(second.definitions).toEqual(first.definitions)
    expect(CompositionDigest.validateCurrentTools(frozen, second.catalog, "/project", "host")).toMatchObject({
      _tag: "Failure",
      failure: { reason: "tool_runtime_definition_mismatch" },
    })
    expect((yield* first.execute(call())).output).toBe("base:first")
    expect((yield* second.execute(call())).output).toBe("base:second")
    yield* plugins.activate([base])
    expect((yield* tools.snapshot()).catalog).toEqual(original.catalog)
  }),
)

for (const name of ["execute.before", "execute.after"] as const) {
  it.effect(`captures ${name} producer identity for direct and Code Mode execution`, () =>
    Effect.gen(function* () {
      const plugins = yield* Plugin.Service
      const tools = yield* Tool.Service
      yield* plugins.activate([base])
      const original = yield* tools.snapshot()
      yield* plugins.activate([base, hook(name, "first")])
      const first = yield* tools.snapshot()
      const frozen = CompositionDigest.captureTools(first.catalog, "/project", "host")
      expect(first.definitions).toEqual(original.definitions)
      expect((yield* tools.snapshot()).revision).toBe(first.revision)
      expect(CompositionDigest.computeDigest(first.catalog)).not.toBe(CompositionDigest.computeDigest(original.catalog))
      for (const tool of first.catalog) expect(tool.producer).toBeDefined()
      expect(CompositionDigest.validateCurrentTools(frozen, first.catalog, "/project", "host")._tag).toBe("Success")
      yield* plugins.activate([base, hook(name, "second")])
      const second = yield* tools.snapshot()
      expect(second.definitions).toEqual(first.definitions)
      expect(second.revision).not.toBe(first.revision)
      for (const tool of second.catalog)
        expect(tool.producer?.revision).not.toBe(
          first.catalog.find((entry) => entry.name === tool.name)?.producer?.revision,
        )
      expect(CompositionDigest.validateCurrentTools(frozen, second.catalog, "/project", "host")).toMatchObject({
        _tag: "Failure",
        failure: { reason: "tool_runtime_definition_mismatch" },
      })
      expect((yield* first.execute(call())).output).toBe(name === "execute.before" ? "first" : "base:first")
      expect((yield* second.execute(call())).output).toBe(name === "execute.before" ? "second" : "base:second")
      expect((yield* first.execute(call("execute"))).content).toEqual([
        { type: "text", text: name === "execute.before" ? "first" : "base:first" },
      ])
      expect((yield* second.execute(call("execute"))).content).toEqual([
        { type: "text", text: name === "execute.before" ? "second" : "base:second" },
      ])
      yield* plugins.activate([base])
      expect((yield* tools.snapshot()).catalog).toEqual(original.catalog)
    }),
  )
}

it.effect("captures hook ordering and restores the previous identity after a failed replacement", () =>
  Effect.gen(function* () {
    const plugins = yield* Plugin.Service
    const tools = yield* Tool.Service
    const first = hook("execute.after", "first")
    const second = {
      ...hook("execute.after", "second"),
      id: "second-after-hook",
      producer: new Plugin.Producer({ id: "second-after-hook", revision: "second" }),
    }
    yield* plugins.activate([base, first, second])
    const original = yield* tools.snapshot()
    const frozen = CompositionDigest.captureTools(original.catalog, "/project", "host")
    expect((yield* original.execute(call())).output).toBe("base:first:second")
    yield* plugins.activate([base, second, first])
    const reordered = yield* tools.snapshot()
    expect((yield* reordered.execute(call())).output).toBe("base:second:first")
    expect(CompositionDigest.validateCurrentTools(frozen, reordered.catalog, "/project", "host")._tag).toBe("Failure")
    yield* plugins.activate([base, first, second])
    yield* plugins.activate([
      base,
      first,
      {
        ...second,
        revision: "failed",
        effect: (ctx) => second.effect(ctx).pipe(Effect.andThen(Effect.die("failed after hook registration"))),
      },
    ])
    const restored = yield* tools.snapshot()
    expect(restored.catalog).toEqual(original.catalog)
    expect((yield* restored.execute(call())).output).toBe("base:first:second")
  }),
)

it.effect("does not retrofit provenance into historical captures without a producer", () =>
  Effect.gen(function* () {
    const plugins = yield* Plugin.Service
    const tools = yield* Tool.Service
    yield* plugins.activate([base])
    const original = yield* tools.snapshot()
    const legacy = CompositionDigest.captureTools(
      original.catalog.map((tool) => {
        const captured = { ...tool }
        delete captured.producer
        return captured
      }),
      "/project",
      "host",
    )
    const recorded = JSON.stringify(legacy)
    yield* plugins.activate([base, hook("execute.after", "current")])
    const current = yield* tools.snapshot()
    expect(CompositionDigest.validateCurrentTools(legacy, current.catalog, "/project", "host")._tag).toBe("Success")
    expect(JSON.stringify(legacy)).toBe(recorded)
    expect(legacy.capture?.every((tool) => typeof tool === "object" && tool !== null && !("producer" in tool))).toBe(
      true,
    )
  }),
)

it.effect("does not label tools proven when an execution hook has no producer evidence", () =>
  Effect.gen(function* () {
    const plugins = yield* Plugin.Service
    const tools = yield* Tool.Service
    yield* plugins.activate([base, { ...hook("execute.after", "unproven"), producer: undefined }])
    expect((yield* tools.snapshot()).catalog.every((tool) => tool.producer === undefined)).toBe(true)
  }),
)

it.effect("does not borrow host provenance for an SDK base with a proven updater", () =>
  Effect.gen(function* () {
    const plugins = yield* Plugin.Service
    const tools = yield* Tool.Service
    yield* plugins.activate([{ ...base, source: { type: "sdk" } }, overlay("known")])
    const current = yield* tools.snapshot()
    expect(current.catalog.every((tool) => tool.producer === undefined)).toBe(true)
    expect((yield* current.execute(call())).output).toBe("base:known")
  }),
)

it.effect("binds agents, tools and hooks to their owning layer when activation has a foreign caller context", () =>
  Effect.gen(function* () {
    const plugins = yield* Plugin.Service
    const tools = yield* Tool.Service
    const agents = yield* Agent.Service
    const hooks = yield* PluginHooks.Service
    const foreign = yield* Layer.build(Layer.fresh(PluginTestLayer))
    const foreignTools = Context.get(foreign, Tool.Service)
    const foreignAgents = Context.get(foreign, Agent.Service)
    const foreignHooks = Context.get(foreign, PluginHooks.Service)
    expect(foreignTools).not.toBe(tools)
    expect(foreignAgents).not.toBe(agents)
    expect(foreignHooks).not.toBe(hooks)
    yield* plugins
      .activate([
        { ...AgentPlugin.Plugin, source: { type: "builtin" }, revision: "host" },
        base,
        hook("execute.after", "owner"),
      ])
      .pipe(Effect.provide(foreign))
    expect(yield* agents.get(Agent.ID.make("meta"))).toMatchObject({ id: "meta", originKind: "builtin" })
    expect(yield* foreignAgents.get(Agent.ID.make("meta"))).toBeUndefined()
    expect(yield* hooks.has("tool", "execute.after")).toBe(true)
    expect(yield* foreignHooks.has("tool", "execute.after")).toBe(false)
    const preview = yield* tools.snapshot()
    const frozen = CompositionDigest.captureTools(preview.catalog, "/project", "host")
    expect((yield* preview.execute(call())).output).toBe("base:owner")
    expect((yield* foreignTools.snapshot()).definitions.some((tool) => tool.name === "direct")).toBe(false)
    yield* tools.transform((editor) =>
      editor.update("direct", (tool) => {
        tool.description += " changed after preview"
      }),
    )
    expect(
      CompositionDigest.validateCurrentTools(frozen, (yield* tools.snapshot()).catalog, "/project", "host"),
    ).toMatchObject({ _tag: "Failure", failure: { reason: "tool_runtime_definition_mismatch" } })
    yield* plugins.activate([]).pipe(Effect.provide(foreign))
    expect(yield* agents.get(Agent.ID.make("meta"))).toBeUndefined()
    expect(yield* hooks.has("tool", "execute.after")).toBe(false)
  }),
)
