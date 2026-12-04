import { Effect } from "effect"
import { define } from "@omnixa/plugin/effect/plugin"
import { Npm } from "@omnixa/util/npm"
import { loadSDKFactory } from "./sdk-factory.js"
import { packageFor } from "../../composition/provider-sdk-source.js"

export const DynamicProviderPlugin = define({
  id: "omnixa.provider.dynamic",
  effect: Effect.fn(function* (ctx) {
    const npm = yield* Npm.Service
    yield* ctx.aisdk.hook(
      "sdk",
      Effect.fn(function* (evt) {
        if (evt.sdk) return

        const packageName = yield* packageFor(evt.model, evt.package)
        const factory = yield* loadSDKFactory(npm, packageName)
        if (typeof factory !== "function") {
          yield* Effect.die(new Error(`Package ${packageName} provider factory export is not callable`))
          return
        }

        evt.sdk = factory(evt.options)
      }),
    )
  }),
})
