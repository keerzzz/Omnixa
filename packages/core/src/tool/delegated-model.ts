import { ConfigProvider } from "@omnixa/schema/config/provider"
import { Effect, Redacted } from "effect"
import type { Document } from "@omnixa/schema/config"
import type { Credential } from "../credential.js"
import type { Model } from "../model.js"
import { CliAdapter } from "./cli-adapter.js"

export interface DelegatedRoute {
  readonly selection: ConfigProvider.DelegatedModel
  readonly baseURL: string
  readonly apiModelID: string
  readonly apiKey: Redacted.Redacted<string>
}

/** Never take the endpoint or executable receiving a stored key from a project override. */
export const resolveDelegatedRoute = Effect.fn("Task.resolveDelegatedRoute")(function* (
  selection: ConfigProvider.DelegatedModel,
  global: readonly Document[],
  adapter: Pick<CliAdapter.CliAdapterValue, "name" | "delegatedProtocol">,
  models: Pick<Model.Interface, "get">,
  credentials: Pick<Credential.Interface, "get">,
) {
  const fail = (reason: string) => new CliAdapter.UnavailableError({ target: adapter.name, reason })
  if (adapter.delegatedProtocol !== "anthropic-messages")
    return yield* fail("The configured delegated model requires the standard claude executable and SDK transport")
  const definition = global.findLast((doc) => doc.info.providers?.[selection.providerID])?.info.providers?.[
    selection.providerID
  ]
  const baseURL = definition && ConfigProvider.delegatedMessagesEndpoint(definition, selection.modelID)
  if (!baseURL || !definition)
    return yield* fail(
      "The selected global model requires an Anthropic Messages /v1 endpoint without request overrides",
    )
  const model = yield* models.get(selection.providerID, selection.modelID, {
    type: "credential",
    id: selection.credentialID,
  })
  const apiModelID = definition.models?.[selection.modelID]?.modelID ?? selection.modelID
  if (!model?.enabled || model.modelID !== apiModelID)
    return yield* fail("The selected model is unavailable on this connection")
  const credential = yield* credentials.get(selection.credentialID)
  if (
    !credential ||
    String(credential.integrationID) !== String(selection.providerID) ||
    credential.value.type !== "key" ||
    !credential.value.key.trim()
  )
    return yield* fail("The selected provider API key is unavailable; select its connection again")
  return { selection, baseURL, apiModelID, apiKey: Redacted.make(credential.value.key) } satisfies DelegatedRoute
})
