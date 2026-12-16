import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { Model, ModelSource, Plugin, Provider } from "../src/promise/index.js"
import type { SessionModelQuota } from "../src/promise/session.js"
import { fromPromise } from "../src/promise/adapter.js"

describe("Promise Plugin SDK connection and quota surface", () => {
  it("types connection refs, model.quota hooks, editor scope/connection, and ModelSource exports", () => {
    const plugin = Plugin.define({
      id: "fixture.sdk.connection",
      async setup(ctx) {
        await ctx.provider.transform((editor) => {
          const scope:
            | { readonly providerID: Provider.ID; readonly connection: ModelSource.ConnectionRef }
            | undefined = editor.scope
          const connection = editor.connection("fixture")
          if (!scope || !connection) return
          const base = editor.get("fixture")
          if (!base) return
          editor.add({
            info: base.provider,
            models: [Model.Info.default(Provider.ID.make("fixture"), Model.ID.make("chat"))],
            sourceConnection: connection,
          })
        })

        await ctx.model.transform((editor) => {
          const connection = editor.connection("fixture")
          const scopedProvider = editor.scope?.providerID
          if (!connection || !scopedProvider) return
          editor.update(scopedProvider, "chat", (draft) => {
            draft.name = connection.type === "credential" ? (connection.label ?? "chat") : connection.name
          })
        })

        await ctx.session.hook("model.quota", async (evt: SessionModelQuota) => {
          if (evt.connection) {
            await ctx.integration.connection.resolve(evt.connection)
          }
          evt.quota = {
            status: "known",
            source: "fixture",
            connection: evt.connection,
            windows: [
              {
                id: "primary",
                unit: "request",
                scope: "account",
                remaining: 42,
                total: 100,
              },
            ],
          }
        })

        await ctx.session.hook("model.request", (evt) => {
          if (evt.connection?.type === "credential") {
            evt.headers["x-connection-id"] = evt.connection.id
          }
        })

        await ctx.session.hook("http.request", (evt) => {
          if (evt.connection?.type === "credential") {
            evt.request.headers.set("x-connection-id", evt.connection.id)
          }
        })

        await ctx.session.hook("http.response", (evt) => {
          if (evt.connection?.type === "credential" && evt.response.status === 200) {
            evt.response = new Response(evt.response.body, {
              status: evt.response.status,
              headers: evt.response.headers,
            })
          }
        })

        await ctx.session.hook("retry", (evt) => {
          if (evt.connection?.type === "credential" && evt.attempt === 1) {
            evt.decision = { retry: true, delay: 10 }
          }
        })
      },
    })

    const adapted = fromPromise(plugin)
    assert.equal(adapted.id, "fixture.sdk.connection")
    assert.equal(typeof adapted.effect, "function")
  })
})
