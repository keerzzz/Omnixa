import { expect, test } from "bun:test"
import { Schema } from "effect"
import { OpenApi } from "effect/http-api"
import { ClientApi } from "../src/client.js"
import { ModelGroup, ModelListScope } from "../src/groups/model.js"

test("model list accepts the default query and only complete explicit scopes", () => {
  const query = ModelGroup.endpoints["model.list"].query
  if (!query) throw new Error("The model list query is missing")
  const accepts = Schema.is(query)
  expect(accepts({})).toBe(true)
  expect(accepts({ location: { directory: "/project" } })).toBe(true)
  const credential = { providerID: "custom", connection: { type: "credential", id: "cred_b" } }
  const environment = { providerID: "custom", connection: { type: "env", name: "CUSTOM_KEY" } }
  expect(accepts({ scope: credential })).toBe(true)
  expect(accepts({ scope: environment })).toBe(true)
  expect(accepts({ scope: { providerID: "custom" } })).toBe(false)
  expect(() => Schema.decodeUnknownSync(ModelListScope)({ connection: credential.connection })).toThrow()
  expect(accepts({ scope: { providerID: "custom", connection: { type: "credential" } } })).toBe(false)
})

test("model scope is an optional read-only deepObject query", () => {
  const operation = OpenApi.fromApi(ClientApi).paths["/api/model"]?.get
  expect(operation?.operationId).toBe("model.list")
  expect(operation?.parameters).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: "location", in: "query", style: "deepObject", explode: true }),
      expect.objectContaining({ name: "scope", in: "query", required: false, style: "deepObject", explode: true }),
    ]),
  )
})
