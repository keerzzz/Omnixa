export * as ExecutionSourcePreferences from "./preferences.js"

import { Effect, Schema } from "effect"
import { ExecutionSource, ExecutionSourceEvent } from "@omnixa/schema/execution-source"
import type { Bus } from "../bus.js"
import type { KV } from "../kv.js"

/** Separate global KV key from execution_source:settings:v1 so legacy disabled/instances entries remain untouched. */
export const KV_KEY = "execution_source:preferences:v1"

export const defaultPreferences = (): ExecutionSource.Preferences => ({
  showInComposer: true,
})

const encodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))

export const get = (kv: KV.Interface): Effect.Effect<ExecutionSource.Preferences> =>
  kv.get(KV_KEY).pipe(
    Effect.map((raw) => {
      if (raw === undefined) return defaultPreferences()
      const decoded = Schema.decodeUnknownOption(ExecutionSource.Preferences)(raw)
      if (decoded._tag === "None") return defaultPreferences()
      return { showInComposer: decoded.value.showInComposer }
    }),
    Effect.orElseSucceed(() => defaultPreferences()),
  )

export const set = (
  kv: KV.Interface,
  bus: Bus.Interface,
  input: ExecutionSource.Preferences,
): Effect.Effect<ExecutionSource.Preferences> =>
  Effect.gen(function* () {
    const next: ExecutionSource.Preferences = { showInComposer: input.showInComposer }
    yield* kv.set(KV_KEY, encodeJson(JSON.stringify(next)))
    yield* bus
      .publish(ExecutionSourceEvent.SettingsChanged, { scope: "preferences" }, { global: true })
      .pipe(Effect.ignore)
    return next
  })
