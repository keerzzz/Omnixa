import path from "node:path"
import { Effect, Stream } from "effect"
import { TestLLM } from "../../../ai/src/testing"
import { Model } from "../../../core/src/model"
import { Provider } from "../../../core/src/provider"
import { useOfflineCatalog } from "../../../core/test/fixture/models"
import { AssetHttpFixture } from "./asset-http"
import { pilotMaterial, reviewerAgent, reviewerProfile } from "./p2a-pilot-assets"

/**
 * The P2a pilot's isolated server. It reuses the existing HTTP fixture for the app's routes and adds a loopback
 * listener, so the pilot App talks to a real server over HTTP rather than an in-process handler.
 *
 * The model is the repository's TestLLM: it first calls `read` on the pilot's own material, then answers once the
 * tool result is in, so the run produces a real `read` result in the Session.
 */

export const pilotModel = Model.Ref.make({ providerID: Provider.ID.make("test"), id: Model.ID.make("test-model") })

/** The file the pilot Agent reads; it lives inside the synthetic project's material directory. */
export const pilotMaterialFile = `${pilotMaterial}readme.md`

export const pilotMaterialContent = "P2a pilot material: one line to review.\n"

/**
 * Starts the pilot server on a loopback port and returns it with the base URL and a stop function. The caller owns
 * cleanup; nothing here writes outside the fixture's temporary project.
 */
export const startPilotServer = Effect.fn("P2aPilot.startServer")(function* (
  options: { directory?: string; browserCors?: true } = {},
) {
  const fixture = yield* AssetHttpFixture.setup({
    prefix: "omnixa-p2a-pilot-",
    assetDirectory: ".omnixa/agents",
    model: pilotModel,
    // Only the pilot entry passes a fixed project directory; existing callers keep the temporary one.
    ...(options.directory === undefined ? {} : { directory: options.directory }),
    // A browser-facing pilot run needs the product's CORS policy; in-process tests do not.
    ...(options.browserCors === undefined ? {} : { browserCors: options.browserCors }),
    // `files` all land under `assetDirectory`, so only the Agent goes there. The saved Profile and the material
    // belong to their own roots and are written by `prepare`.
    files: [{ relativePath: "p2a-code-reviewer.md", content: reviewerAgent }],
    prepare: async (directory) => {
      await Bun.write(path.join(directory, ".omnixa/custom-profiles/p2a/reviewer.yaml"), reviewerProfile)
      await Bun.write(path.join(directory, pilotMaterialFile), pilotMaterialContent)
    },
  })

  yield* useOfflineCatalog([
    {
      info: Provider.Info.make({
        ...Provider.Info.empty(pilotModel.providerID),
        activation: "enabled",
        package: "@omnixa/ai/providers/openai/responses",
      }),
      models: [Model.Info.make(Model.Info.default(pilotModel.providerID, pilotModel.id))],
    },
  ]).pipe(Effect.provideContext(fixture.local))

  // SessionTitle runs concurrently on a background fiber; route title vs primary requests by shape so the Agent
  // deterministically calls `read` on its material and then answers once the tool result arrives.
  const titles = [TestLLM.text("P2a pilot review", "p2a-title")]
  const replies = [
    TestLLM.tool("p2a-read", "read", { path: pilotMaterialFile }),
    TestLLM.text("Reviewed the pilot material; one line.", "p2a-reply"),
  ]
  yield* fixture.llm.serve((request) => {
    const next =
      request.tools.length === 0 && request.generation?.maxTokens === undefined ? titles.shift() : replies.shift()
    return next ?? Stream.die(new Error("Unexpected TestLLM request"))
  })

  const server = yield* Effect.acquireRelease(
    Effect.sync(() => Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => fixture.handler(request) })),
    (server) => Effect.promise(() => server.stop(true)),
  )

  return {
    fixture,
    baseUrl: `http://127.0.0.1:${server.port}`,
    project: fixture.directory,
    other: fixture.other,
    stop: () => server.stop(true),
  }
})

export * as P2aPilotServer from "./p2a-pilot-server"
