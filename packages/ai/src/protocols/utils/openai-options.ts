import { OpenResponsesOptions } from "./open-responses-options.js"

export type OpenAIReasoningEffort = OpenResponsesOptions.ReasoningEffort

// Mirrors OpenAI's `ResponseIncludable` union from the official SDK. Keep this
// in lockstep with `openai-node/src/resources/responses/responses.ts`.
export type OpenAIResponseIncludable = OpenResponsesOptions.ResponseIncludable
// Mirrors OpenAI's `ServiceTier` union from the official SDK.
export const OpenAIServiceTiers = [...OpenResponsesOptions.ServiceTiers, "scale", "fast", "ultrafast"] as const
export type OpenAIServiceTier = (typeof OpenAIServiceTiers)[number] | (string & {})

export const OpenAIReasoningEffort = OpenResponsesOptions.ReasoningEffort
export const OpenAIResponseIncludable = OpenResponsesOptions.ResponseIncludableSchema
export const OpenAIServiceTier = OpenResponsesOptions.ServiceTierSchema

export const resolve = OpenResponsesOptions.resolve

export * as OpenAIOptions from "./openai-options.js"
