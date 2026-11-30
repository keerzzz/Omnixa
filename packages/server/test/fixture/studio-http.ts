import { Model } from "@omnixa/core/model"
import { Provider } from "@omnixa/core/provider"
import { Effect } from "effect"
import { AssetHttpFixture } from "./asset-http"

/** Use the actual Studio transport and a loopback text completion controlled by the test. */
export const studioHttp = Effect.fnUntraced(function* (
  reply: (focus: string) => { content: string; finish: "stop" | "length" },
) {
  const packets: string[] = []
  const receiver = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        async fetch(req) {
          const wire = await req.text()
          packets.push(wire)
          const response = reply(JSON.parse(JSON.parse(wire).messages[1].content).focus)
          const choice = { index: 0, delta: { content: response.content }, finish_reason: response.finish }
          return new Response(
            `data: ${JSON.stringify({ id: "fixture", model: "local", choices: [choice] })}\n\ndata: [DONE]\n\n`,
            { headers: { "content-type": "text/event-stream" } },
          )
        },
      }),
    ),
    (server) => Effect.promise(() => server.stop(true)),
  )
  const app = yield* AssetHttpFixture.setup({
    prefix: "notebook-studio-",
    assetDirectory: ".omnixa",
    loopbackPort: Number(receiver.url.port),
    model: Model.Ref.make({ providerID: Provider.ID.make("studio"), id: Model.ID.make("local") }),
    files: [
      {
        relativePath: "omnixa.jsonc",
        content: JSON.stringify({
          model: "studio/local",
          providers: {
            studio: {
              package: "@omnixa/ai/providers/openai-compatible",
              settings: { baseURL: `${receiver.url.origin}/v1` },
              models: { local: { modelID: "local" } },
            },
          },
        }),
      },
    ],
  })
  return { ...app, packets }
})
