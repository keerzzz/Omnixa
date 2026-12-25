import { describe, expect, test } from "bun:test"
import { Omnixa } from "@omnixa/client/effect"
import { Model } from "@omnixa/schema/model"
import { Effect } from "effect"
import { FetchHttpClient } from "effect/http"
import { ACPCatalog } from "../../src/acp/catalog"
import { currentValue } from "./select-options"
import { durableEvent, makeSession, rpcError, secondModel, startWire, testModel } from "./wire-fixture"

describe("acp catalog and config options over the wire", () => {
  test.each([true, false])(
    "loads a bound connection catalog without default-account fallback (available %s)",
    async (available) => {
      const connection = { type: "credential" as const, id: "cred_b" }
      await using acp = await startWire({
        fetch: (request) => {
          if (request.path !== "/api/model" || request.query["scope[connection][id]"] !== connection.id)
            return undefined
          return Response.json({
            location: { directory: "/workspace" },
            data: available
              ? [
                  { ...testModel, sourceRevision: "source-B", limit: { context: 900_000, output: 16_000 } },
                  { ...secondModel, id: "b-only", name: "B Only", sourceRevision: "source-B" },
                ]
              : [],
          })
        },
      })
      acp.server.sessions.set("ses_bound", {
        ...makeSession("ses_bound", { agent: "build", model: { providerID: "test", id: "test-model", connection } }),
        modelBindings: { test: connection },
        selectionRevision: 7,
      })
      await acp.initialize()
      const loaded = await acp.request("session/load", { sessionId: "ses_bound", cwd: "/workspace", mcpServers: [] })
      const values = loaded.configOptions?.find((option) => option.id === "model")
      expect(values).toMatchObject({
        options: available
          ? [
              { value: "test/b-only", name: "test/B Only" },
              { value: "test/test-model", name: "test/Test Model" },
            ]
          : [{ value: "test/test-model", name: "test/test-model", description: "Unavailable model; saved selection" }],
      })
      expect(
        acp.server.requests.some(
          (request) => request.path === "/api/model" && request.query["scope[connection][id]"] === "cred_b",
        ),
      ).toBe(true)
      if (!available) return
      await acp.request("session/set_config_option", {
        sessionId: "ses_bound",
        configId: "model",
        value: "test/b-only",
      })
      expect(acp.server.selections.at(-1)).toEqual({
        sessionID: "ses_bound",
        model: { providerID: "test", id: "b-only", connection },
      })
      await acp.prompt("ses_bound", [
        { type: "text", text: "use B" },
        { type: "text", text: "hidden selection", annotations: { audience: ["assistant"] } },
      ])
      expect(acp.server.submissions).toEqual([
        expect.objectContaining({
          kind: "prompt",
          text: "use B",
          context: ["hidden selection"],
          selection: {
            model: { providerID: "test", id: "b-only", connection },
            selectionRevision: 8,
            sourceRevision: "source-B",
          },
        }),
      ])
      const updated = { type: "credential" as const, id: "cred_a" }
      acp.server.sessions.set("ses_bound", {
        ...makeSession("ses_bound", {
          agent: "build",
          model: { providerID: "test", id: "test-model", connection: updated },
        }),
        modelBindings: { test: updated },
        selectionRevision: 9,
      })
      acp.server.send(
        durableEvent("session.model.binding.selected", {
          sessionID: "ses_bound",
          providerID: "test",
          connection: updated,
        }),
      )
      await acp.waitForUpdate(
        (event) =>
          event.sessionId === "ses_bound" &&
          event.update.sessionUpdate === "config_option_update" &&
          event.update.configOptions.some(
            (option) =>
              option.id === "model" &&
              option.type === "select" &&
              "options" in option &&
              option.options.some((entry) => "value" in entry && entry.value === "test/second-model"),
          ),
        "bound catalog update",
      )
    },
  )

  test.each(["explicit variant", "group", "fallback"])("preserves the model catalog %s selection", async (mode) => {
    const preferred =
      mode === "group"
        ? Model.Selection.parse("group:fallback")
        : mode === "explicit variant"
          ? { ...Model.Ref.parse("test/test-model"), variant: Model.VariantID.make("high") }
          : undefined
    await using acp = await startWire({
      fetch: (request) => {
        if (request.path !== "/api/model/group") return undefined
        return Response.json({
          location: { directory: "/workspace" },
          data: {
            targets: [],
            definitions: [],
            effective:
              mode === "group"
                ? [
                    {
                      groupID: "fallback",
                      definition: {
                        name: "Fallback",
                        enabled: true,
                        members: [Model.Ref.parse("test/test-model")],
                        strategy: "order",
                        affinity: "turn",
                      },
                    },
                  ]
                : [],
            ...(preferred ? { defaultSelection: preferred } : {}),
          },
        })
      },
    })
    const value = await Effect.runPromise(
      Omnixa.make({ baseUrl: acp.server.url }).pipe(
        Effect.flatMap(ACPCatalog.make),
        Effect.flatMap((catalog) => catalog.get("/workspace")),
        Effect.scoped,
        Effect.provide(FetchHttpClient.layer),
      ),
    )
    expect(value.defaultModel).toEqual(
      preferred ?? { ...Model.Ref.parse("test/test-model"), variant: Model.VariantID.make("default") },
    )
  })

  test("switches model, effort, and mode against the warm catalog", async () => {
    await using acp = await startWire()
    acp.server.catalog.models.push({ ...secondModel, providerID: "test/sub" })
    await acp.initialize()
    const sessionId = (await acp.newSession()).sessionId
    const set = (configId: string, value: string) =>
      acp.request("session/set_config_option", { sessionId, configId, value })

    const selectedModel = await set("model", "test/second-model")
    const selectedEffort = await set("effort", "medium")
    const selectedMode = await set("mode", "plan")
    await acp.request("session/set_mode", { sessionId, modeId: "build" })

    expect(currentValue(selectedModel, "model")).toBe("test/second-model")
    // This switch sends no variant; the effort control reports the implicit default.
    expect(currentValue(selectedModel, "effort")).toBe("implicit")
    expect(currentValue(selectedEffort, "effort")).toBe("medium")
    expect(currentValue(selectedMode, "mode")).toBe("plan")
    expect(acp.server.selections).toEqual([
      { sessionID: sessionId, model: { providerID: "test", id: secondModel.id } },
      { sessionID: sessionId, model: { providerID: "test", id: secondModel.id, variant: "medium" } },
      { sessionID: sessionId, agent: "plan" },
      { sessionID: sessionId, agent: "build" },
    ])

    expect(await rpcError(set("effort", "maximum"))).toMatchObject({ code: -32602, data: { effort: "maximum" } })
    expect(await rpcError(set("mode", "missing"))).toMatchObject({ code: -32602, data: { mode: "missing" } })
    expect(await rpcError(set("missing", "value"))).toMatchObject({ code: -32602, data: { configId: "missing" } })
    expect(await rpcError(set("model", "test/missing-model"))).toMatchObject({
      code: -32602,
      data: { modelId: "test/missing-model" },
    })
    const overlap = "test/sub/second-model"
    expect(currentValue(await set("model", overlap), "model")).toBe(overlap)
    expect(currentValue(await set("model", `${overlap}/low`), "effort")).toBe("low")
  })

  test("answers the first session after a cold location activates its plugins (#52729, #52472)", async () => {
    await using acp = await startWire()
    const plugins = acp.server.catalog.plugins.splice(0)
    acp.server.catalog.models.splice(1)
    await acp.initialize()
    const activated = Bun.sleep(200).then(() => {
      acp.server.catalog.plugins.push(...plugins)
      acp.server.catalog.models.push(secondModel)
    })

    const session = await acp.newSession()
    const selected = await acp.request("session/set_config_option", {
      sessionId: session.sessionId,
      configId: "model",
      value: "test/second-model",
    })
    await activated

    expect(session.configOptions).toContainEqual(
      expect.objectContaining({
        id: "model",
        options: [
          { value: "test/second-model", name: "test/Second Model" },
          { value: "test/test-model", name: "test/Test Model" },
        ],
      }),
    )
    expect(currentValue(selected, "model")).toBe("test/second-model")
  })
})
