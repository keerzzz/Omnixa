export * as WorkPresetTool from "./work-preset.js"

import type { Context } from "@omnixa/plugin/effect/plugin"
import { ToolFailure } from "@omnixa/ai"
import { Effect, Option, Schema } from "effect"
import { WorkPreset } from "@omnixa/schema/work-preset"
import { Database } from "../database/database.js"
import { SessionStore } from "../session/store.js"
import { SessionWorkSnapshot } from "../session/work-snapshot.js"
import { WorkPresetRegistry } from "../session/work-preset.js"
import { WorkPresetService } from "../work-preset-service.js"

export const name = "work-preset"

export const description = `Load the guidance and clarifying questions for an official Work preset by id.

Call this tool at the start of a Work session to load the preset's guidance (injected as system guidance), the clarifying questions to ask the user, and the target artifact spec. The preset id comes from the official preset catalog shown in Work mode.

Usage:
- \`presetID\`: The preset id from the Work preset catalog, e.g. "storyboard-video".`

export const Input = Schema.Struct({
  presetID: Schema.String,
})

export const Output = Schema.Struct({
  preset: WorkPreset.Preset,
})

const toModelContent = (preset: WorkPreset.Preset) => {
  const questions = preset.questions
    .map(
      (q) =>
        `- ${q.prompt}${q.options?.length ? ` (options: ${q.options.join(", ")})` : ""}${q.required ? " [required]" : ""}`,
    )
    .join("\n")
  return `Preset "${preset.title}" loaded.\n\nGuidance:\n${preset.guidance}\n\nClarifying questions:\n${questions}\n\nAsk the user these questions one batch at a time (max 5), then produce the document as your message.`
}

export const Plugin = {
  id: "omnixa.tool.work-preset",
  effect: Effect.fn("WorkPresetTool.Plugin")(function* (ctx: Context) {
    const dbOpt = yield* Effect.serviceOption(Database.Service)
    const storeOpt = yield* Effect.serviceOption(SessionStore.Service)
    const presetServiceOpt = yield* Effect.serviceOption(WorkPresetService.Service)

    yield* ctx.tool
      .transform((editor) =>
        editor.add({
          name,
          options: { codemode: false },
          description,
          input: Input,
          output: Output,
          execute: (input, toolContext) =>
            Effect.gen(function* () {
              if (Option.isSome(dbOpt) && toolContext?.sessionID) {
                const frozen = yield* SessionWorkSnapshot.read(dbOpt.value.db, toolContext.sessionID)
                if (
                  frozen &&
                  frozen.contract.source === "preset" &&
                  frozen.contract.presetID === input.presetID &&
                  frozen.guidance !== undefined
                ) {
                  const session = Option.isSome(storeOpt) ? yield* storeOpt.value.get(toolContext.sessionID) : undefined
                  const frozenPreset: WorkPreset.Preset = {
                    id: frozen.contract.presetID,
                    revision: frozen.contract.revision,
                    title: frozen.presetTitle ?? frozen.contract.presetID,
                    category: session?.presetCategoryId ?? "general-office",
                    description: frozen.presetTitle ?? frozen.contract.presetID,
                    guided: (frozen.questions?.length ?? 0) > 0,
                    guidance: frozen.guidance,
                    questions: [...(frozen.questions ?? [])],
                    outputType: frozen.contract.output.outputType,
                    artifact: frozen.contract.output.artifact,
                    recommendedAgent: frozen.contract.recommendedAgent ?? "work-orchestrator",
                    requireReview: frozen.contract.requireReview ?? false,
                    linkedAssets: [...(frozen.contract.linkedAssets ?? [])],
                    origin: "builtin",
                    pinned: false,
                    enabled: true,
                  }
                  return { output: { preset: frozenPreset }, content: toModelContent(frozenPreset) }
                }
              }

              if (Option.isSome(presetServiceOpt)) {
                const preset = yield* presetServiceOpt.value
                  .get(input.presetID)
                  .pipe(
                    Effect.mapError(
                      (error) => new ToolFailure({ message: error instanceof Error ? error.message : String(error) }),
                    ),
                  )
                return { output: { preset }, content: toModelContent(preset) }
              }

              const preset = WorkPresetRegistry.byId(input.presetID)
              if (!preset)
                return yield* Effect.fail(new ToolFailure({ message: `Unknown work preset: ${input.presetID}` }))
              return { output: { preset }, content: toModelContent(preset) }
            }),
        }),
      )
      .pipe(Effect.orDie)
  }),
}
