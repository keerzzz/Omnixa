import { Auth } from "@omnixa/ai"
import { Effect } from "effect"
import { WebSocketConstructor } from "../effect/websocket-constructor"
import { Location } from "../location"
import { Model } from "../model"
import { ModelResolver } from "../model-resolver"
import { Provider } from "../provider"
import type { NotebookExecutionTarget } from "./notebook.sql"

/** Only a deliberately selected, first-party anonymous local Chat Completions route can receive pasted text. */
export const notebookModel = Effect.gen(function* () {
  const models = yield* Model.Service
  const providers = yield* Provider.Service
  const resolver = yield* ModelResolver.Service
  const location = yield* Location.Service
  const ref = yield* models.selection({ fallback: false })
  if (!ref || Model.Selection.isGroup(ref) || ref.variant) return undefined
  const provider = yield* providers.get(ref.providerID)
  const model = yield* models.get(ref.providerID, ref.id)
  if (
    !model?.enabled ||
    !Model.supportsText(model) ||
    provider?.activation !== "enabled" ||
    model.package !== "@omnixa/ai/providers/openai-compatible"
  )
    return undefined
  if (
    Object.keys(model.headers ?? {}).length ||
    Object.keys(model.body ?? {}).length ||
    Object.keys(model.settings ?? {}).some((key) => key !== "baseURL") ||
    Object.keys(provider.settings ?? {}).some(
      (key) => key !== "baseURL" && !(key === "transport" && provider.settings?.transport === "http"),
    )
  )
    return undefined
  const configured = model.settings?.baseURL
  if (typeof configured !== "string" || !/^http:\/\/(?:127\.0\.0\.1|\[::1\])(?::\d+)?\/v1\/?$/.test(configured))
    return undefined
  const endpoint = URL.parse(configured)
  if (!endpoint || !allowsNotebookLoopback(endpoint)) return undefined
  const runtime = yield* resolver.resolve(ref).pipe(Effect.orElseSucceed(() => undefined))
  if (!runtime || runtime.connection || runtime.transport === "websocket") return undefined
  const route = runtime.model.route
  if (
    route.id !== "openai-compatible-chat" ||
    route.auth !== Auth.none ||
    route.endpoint.path !== "/chat/completions" ||
    route.endpoint.baseURL !== configured
  )
    return undefined
  const target: NotebookExecutionTarget = {
    location: Location.Ref.make({ directory: location.directory, workspaceID: location.workspaceID }),
    model: runtime.ref,
    apiModelID: runtime.model.id,
    baseURL: endpoint.href.replace(/\/$/, ""),
  }
  return { runtime, target }
})

// Bun fetch can use the environment proxy even for numeric loopback unless NO_PROXY covers it.
export function allowsNotebookLoopback(
  endpoint: URL,
  environment: Readonly<Record<string, string | undefined>> = process.env,
) {
  const proxyConfigured = ["http_proxy", "HTTP_PROXY", "all_proxy", "ALL_PROXY"].some((key) => environment[key])
  if (!proxyConfigured) return true
  return WebSocketConstructor.bypassesProxy(endpoint, environment.NO_PROXY ?? environment.no_proxy)
}
