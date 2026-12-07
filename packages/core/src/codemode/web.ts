export * as CodeModeWeb from "./web.js"

import { Extension } from "@omnixa/codemode"
import { Effect } from "effect"

export const TIMEOUT_MS = 30_000
export const MAX_RESPONSE_BYTES = 5 * 1024 * 1024
const parseJson: (input: string) => unknown = JSON.parse

export type Init = {
  readonly method?: string
  readonly headers?: Record<string, string> | Array<[string, string]>
  readonly body?: string | Uint8Array<ArrayBuffer> | URLSearchParams
}

export type Gate = {
  readonly run: (
    authorize: (args: ReadonlyArray<unknown>) => Effect.Effect<URL, unknown>,
  ) => Effect.Effect<void, unknown>
}

export function parseHttpUrl(input: unknown) {
  const url = new URL(String(input))
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("URL must use http:// or https://")
  return url
}

async function readBoundedBytes(response: Response, abort: () => void) {
  const contentLength = response.headers.get("content-length")
  const declared = contentLength ? Number.parseInt(contentLength, 10) : undefined
  if (declared !== undefined && Number.isSafeInteger(declared) && declared > MAX_RESPONSE_BYTES) {
    abort()
    throw new Error(`Response too large (exceeds ${MAX_RESPONSE_BYTES} byte limit)`)
  }
  if (!response.body) return new Uint8Array(0)
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const step = await reader.read()
      if (step.done) break
      if (step.value.byteLength === 0) continue
      total += step.value.byteLength
      if (total > MAX_RESPONSE_BYTES) {
        abort()
        throw new Error(`Response too large (exceeds ${MAX_RESPONSE_BYTES} byte limit)`)
      }
      chunks.push(step.value)
    }
  } finally {
    reader.releaseLock()
  }
  const result = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    result.set(chunk, offset)
    offset += chunk.byteLength
  }
  return result
}

export function create(enqueueGate?: (gate: Gate) => void) {
  const fetch = async (input: string | URL, init: Init = {}) => {
    if (!enqueueGate) throw new Error("Permission service is required for Code Mode fetch")
    // The interpreter starts the host Promise before extension.before. Keep the
    // transfer in that hook's Effect so all redirect approvals share its cancellation.
    return new Promise<unknown>((resolve) =>
      enqueueGate({
        run: (authorize) =>
          request(input, init, authorize).pipe(
            Effect.tap((response) => Effect.sync(() => resolve(response))),
            Effect.asVoid,
          ),
      }),
    )
  }

  return Extension.make({ name: "web", globals: { fetch } })
}

const request = (input: string | URL, init: Init, authorize: Parameters<Gate["run"]>[0]) =>
  Effect.gen(function* () {
    const url = yield* authorize([input, init])
    const current = yield* Effect.try({
      try: () => ({
        url,
        method: new Request(url.href, { method: init.method }).method,
        headers: new Headers(init.headers),
        body: init.body,
        redirects: 0,
      }),
      catch: (error) => error,
    })
    const controller = new AbortController()
    return yield* Effect.gen(function* () {
      while (true) {
        const response = yield* Effect.tryPromise({
          try: (signal) =>
            globalThis.fetch(current.url, {
              method: current.method,
              headers: current.headers,
              body: current.body,
              redirect: "manual",
              signal: AbortSignal.any([signal, controller.signal]),
            }),
          catch: (error) => error,
        })
        const location = response.headers.get("location")
        if (![301, 302, 303, 307, 308].includes(response.status) || location === null) {
          const bytes = yield* Effect.tryPromise({
            try: () => readBoundedBytes(response, () => controller.abort()),
            catch: (error) => error,
          })
          const headers = Object.fromEntries(response.headers)
          const text = () => new TextDecoder().decode(bytes)
          return {
            url: response.url,
            status: response.status,
            statusText: response.statusText,
            ok: response.ok,
            redirected: current.redirects > 0,
            headers: {
              get: (name: string) => headers[name.toLowerCase()] ?? null,
              has: (name: string) => name.toLowerCase() in headers,
              entries: () => Object.entries(headers),
            },
            text: async () => text(),
            json: async () => parseJson(text()),
            bytes: async () => bytes,
          }
        }
        yield* Effect.tryPromise({
          try: () => response.body?.cancel() ?? Promise.resolve(),
          catch: (error) => error,
        })
        if (current.redirects >= 20) return yield* Effect.fail(new Error("Too many redirects"))
        const next = yield* Effect.try({
          try: () => new URL(location, current.url),
          catch: (error) => error,
        })
        if (!location.includes("#")) next.hash = current.url.hash
        if (current.url.origin !== next.origin) {
          current.headers.delete("authorization")
          current.headers.delete("proxy-authorization")
          current.headers.delete("cookie")
        }
        if (
          ((response.status === 301 || response.status === 302) && current.method === "POST") ||
          (response.status === 303 && current.method !== "GET" && current.method !== "HEAD")
        ) {
          current.method = "GET"
          current.body = undefined
          for (const name of [
            "content-encoding",
            "content-language",
            "content-location",
            "content-type",
            "content-length",
          ])
            current.headers.delete(name)
        }
        current.url = yield* authorize([next, { method: current.method }])
        current.redirects++
      }
    }).pipe(
      Effect.timeoutOrElse({ duration: TIMEOUT_MS, orElse: () => Effect.fail(new Error("Request timed out")) }),
      Effect.ensuring(Effect.sync(() => controller.abort())),
    )
  })

export const extension = create()

/** What to show for a fetch call: its method and URL. */
export const display = (args: ReadonlyArray<unknown>) => {
  const [input, init] = args as [string | URL, Init | undefined]
  return { method: init?.method?.toUpperCase() ?? "GET", url: String(input) }
}
