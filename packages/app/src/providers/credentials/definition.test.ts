import { expect, test } from "bun:test"
import type { ProviderDefinitionInfo } from "@omnixa/client/promise"
import { connectionDefinition, connectionPatch } from "./definition"

const connection = { type: "credential", id: "editor-b" } as const

const info: ProviderDefinitionInfo = {
  providerID: "relay",
  source: { scope: "global", path: "/tmp/editor.jsonc" },
  redactedPaths: [],
  inherited: [],
  connections: [],
  definition: {
    adoption: {
      phase: "applying",
      submissionID: "shared-save",
      targetDefinitionDigest: "shared-digest",
      stage: "catalog",
      credentialAction: "keep",
      activate: false,
      addedModelIDs: [],
    },
    models: {
      shared: {
        disabled: true,
        settings: { nested: { preserve: 1, change: 1 } },
        body: { nested: { preserve: true, change: false } },
        headers: { "X-Editor": "shared", Accept: "application/json" },
        variants: [
          {
            id: "high",
            settings: { nested: { preserve: 1, change: 1 } },
            headers: { "X-Editor": "shared" },
            body: { nested: { preserve: 1, change: 1 } },
          },
        ],
      },
      "a-only": { name: "Account A only" },
    },
    connections: {
      "credential:editor-b": {
        modelsMode: "explicit",
        disabled: true,
        models: {
          shared: {
            name: "Account B shared",
            disabled: false,
            settings: { nested: { change: 2 } },
            headers: { "x-editor": "local" },
            body: { nested: { change: true } },
            variants: [
              {
                id: "high",
                settings: { nested: { change: 2 } },
                headers: { "x-editor": "local" },
                body: { nested: { change: 2 } },
              },
            ],
          },
        },
      },
    },
  },
}

test("the connection editor retains inherited overlays and restrictions in its effective view", () => {
  const definition = connectionDefinition(info, connection).definition
  expect(Object.keys(definition.models ?? {})).toEqual(["shared"])
  expect(definition.disabled).toBe(true)
  expect(definition.adoption).toEqual(info.definition.adoption)
  expect(definition.models?.shared).toMatchObject({
    disabled: true,
    name: "Account B shared",
    settings: { nested: { preserve: 1, change: 2 } },
    body: { nested: { preserve: true, change: true } },
    headers: { Accept: "application/json", "x-editor": "local" },
    variants: [
      {
        id: "high",
        settings: { nested: { preserve: 1, change: 2 } },
        headers: { "x-editor": "local" },
        body: { nested: { preserve: 1, change: 2 } },
      },
    ],
  })
  expect(definition.models?.shared.headers).not.toHaveProperty("X-Editor")
})

test("saving one connection model writes only its changed fields and preserves membership", () => {
  const patch = connectionPatch(
    info,
    connection,
    {
      set: {
        models: { shared: { ...connectionDefinition(info, connection).definition.models?.shared, name: "Renamed B" } },
      },
      unset: [
        ["models", "shared", "limit", "context"],
        ["models", "shared", "name"],
      ],
    },
    "preserve",
  )

  expect(patch.set?.modelsMode).toBe("explicit")
  expect(patch.set?.models).toEqual({ shared: { name: "Renamed B" } })
  expect(patch.unset).toEqual([["models", "shared", "name"]])
  expect(info.definition.models?.shared.name).toBeUndefined()
  expect(info.definition.connections?.["credential:editor-b"].models?.shared.name).toBe("Account B shared")
})

test("the connection editor uses its own completed receipt unless the shared platform is pending", () => {
  const shared = info.definition.adoption!
  const local = { ...shared, phase: "ready" as const, stage: "complete" as const, submissionID: "account-b" }

  const source = {
    ...info,
    definition: {
      ...info.definition,
      connections: { "credential:editor-b": { adoption: local } },
    },
  }

  expect(connectionDefinition(source, connection).definition.adoption).toEqual(shared)
  const ready = { ...source, definition: { ...source.definition, adoption: { ...local, submissionID: "platform" } } }
  expect(connectionDefinition(ready, connection).definition.adoption).toEqual(local)
})

test("the connection editor keeps required cost and quote fields while inheriting unchanged limits", () => {
  const model = {
    cost: { input: 1, output: 2 },
    quote: { status: "known" as const, prices: [{ input: 1, output: 2, cache: { read: 0, write: 0 } }] },
    limit: { context: 128000, output: 16000 },
  }

  const source = { ...info, definition: { ...info.definition, models: { shared: model } } }

  const patch = connectionPatch(
    source,
    connection,
    {
      set: {
        models: {
          shared: {
            cost: { input: 1, output: 3 },
            quote: { ...model.quote, source: "updated" },
            limit: { context: 128000, output: 32000 },
          },
        },
      },
    },
    "preserve",
  )

  expect(patch.set?.models?.shared).toEqual({
    cost: { input: 1, output: 3 },
    quote: { ...model.quote, source: "updated" },
    limit: { output: 32000 },
  })
})
