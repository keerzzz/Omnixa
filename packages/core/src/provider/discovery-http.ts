export * as ProviderDiscoveryHTTP from "./discovery-http.js"

import { Clock, Effect, Option, Schema, Stream } from "effect"
import { HttpClient, HttpClientRequest } from "effect/http"
import { Model } from "@omnixa/schema/model"
import { ModelSource } from "@omnixa/schema/model-source"
import { NonNegativeInt, optional } from "@omnixa/schema/schema"

export class FetchError extends Schema.TaggedError<FetchError>()("ProviderDiscovery.Fetch", {
  kind: Schema.Literals(["auth", "network", "timeout", "invalid", "incomplete"]),
  message: Schema.String,
  httpStatus: Schema.Int.pipe(optional),
  latencyMs: NonNegativeInt.pipe(optional),
}) {}

interface Request {
  readonly url: string
  readonly headers: Readonly<Record<string, string>>
  readonly timeoutMs?: number
  readonly maxBytes?: number
  readonly maxPages?: number
}

export interface Listing {
  readonly complete: boolean
  readonly models: readonly { readonly id: Model.ID; readonly metadata: ModelSource.Metadata }[]
  readonly latencyMs: number
  readonly error?: { readonly kind: "incomplete"; readonly message: string }
}

const timed = <R>(
  timeoutMs: number | undefined,
  run: Effect.Effect<Omit<Listing, "latencyMs">, FetchError, R>,
): Effect.Effect<Listing, FetchError, R> =>
  Effect.gen(function* () {
    const startedAt = yield* Clock.monotonicTimeNanos
    const result = yield* run.pipe(
      Effect.timeoutOrElse({
        duration: timeoutMs ?? 10_000,
        orElse: () =>
          Effect.fail(new FetchError({ kind: "timeout", message: "The model directory request timed out" })),
      }),
      Effect.result,
    )
    const elapsedNanos = (yield* Clock.monotonicTimeNanos) - startedAt
    const latencyMs = elapsedNanos <= 0n ? 0 : Number((elapsedNanos + 500_000n) / 1_000_000n)
    if (result._tag === "Failure") {
      return yield* new FetchError({
        kind: result.failure.kind,
        message: result.failure.message,
        ...(result.failure.httpStatus === undefined ? {} : { httpStatus: result.failure.httpStatus }),
        latencyMs,
      })
    }
    return { ...result.success, latencyMs } satisfies Listing
  })

const OpenAIPage = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: Schema.String.check(Schema.isMinLength(1)),
      // A relay can provide Omnixa's typed metadata extension. Standard OpenAI
      // listings provide IDs only; owned_by and ID spelling imply no capabilities.
      metadata: ModelSource.Metadata.pipe(optional),
    }),
  ),
  has_more: Schema.Boolean.pipe(optional),
  next: Schema.NullOr(Schema.String).pipe(optional),
  next_page: Schema.NullOr(Schema.String).pipe(optional),
})

const Support = Schema.Struct({ supported: Schema.Boolean })
const AnthropicPage = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: Schema.String.check(Schema.isMinLength(1)),
      display_name: Schema.String.pipe(optional),
      line: Schema.NullOr(Schema.String).pipe(optional),
      max_input_tokens: Schema.NullOr(Schema.Int).pipe(optional),
      max_tokens: Schema.NullOr(Schema.Int).pipe(optional),
      capabilities: Schema.NullOr(
        Schema.Struct({ image_input: Support.pipe(optional), pdf_input: Support.pipe(optional) }),
      ).pipe(optional),
      metadata: ModelSource.Metadata.pipe(optional),
    }),
  ),
  has_more: Schema.Boolean,
  last_id: Schema.NullOr(Schema.String).pipe(optional),
})

const GooglePage = Schema.Struct({
  models: Schema.Array(
    Schema.Struct({
      name: Schema.String.check(Schema.isMinLength(1)),
      displayName: Schema.String.pipe(optional),
      supportedGenerationMethods: Schema.Array(Schema.String).pipe(optional),
      inputTokenLimit: Schema.NullOr(Schema.Int).pipe(optional),
      outputTokenLimit: Schema.NullOr(Schema.Int).pipe(optional),
      metadata: ModelSource.Metadata.pipe(optional),
    }),
  ).pipe(optional),
  nextPageToken: Schema.NullOr(Schema.String).pipe(optional),
})

export const google = Effect.fn("ProviderDiscoveryHTTP.google")(
  function* (input: Request) {
    const http = yield* HttpClient.HttpClient
    const models = new Map<string, Listing["models"][number]>()
    const cursors = new Set<string>()
    let cursor: string | undefined
    let bytes = 0
    for (let index = 0; index < (input.maxPages ?? 100); index++) {
      const url = new URL(input.url)
      if (cursor) url.searchParams.set("pageToken", cursor)
      const response = yield* http
        .execute(HttpClientRequest.get(url.href).pipe(HttpClientRequest.setHeaders(input.headers)))
        .pipe(
          Effect.mapError(
            () => new FetchError({ kind: "network", message: "The model directory could not be reached" }),
          ),
        )
      if (response.status === 401 || response.status === 403)
        return yield* new FetchError({
          kind: "auth",
          message: "The selected connection was rejected by the model directory",
          httpStatus: response.status,
        })
      if (response.status < 200 || response.status >= 300)
        return yield* new FetchError({
          kind: "network",
          message: `The model directory returned HTTP ${response.status}`,
          httpStatus: response.status,
        })
      const body = yield* response.stream.pipe(
        Stream.mapError(
          () => new FetchError({ kind: "network", message: "The model directory response could not be read" }),
        ),
        Stream.runFoldEffect(
          () => ({ bytes, chunks: [] as Uint8Array[] }),
          (state, chunk) => {
            if (state.bytes + chunk.byteLength > (input.maxBytes ?? 8 * 1024 * 1024))
              return Effect.fail(
                new FetchError({ kind: "incomplete", message: "The model directory exceeded the response size limit" }),
              )
            state.chunks.push(chunk)
            return Effect.succeed({ bytes: state.bytes + chunk.byteLength, chunks: state.chunks })
          },
        ),
      )
      const buffer = new Uint8Array(body.bytes - bytes)
      let offset = 0
      for (const chunk of body.chunks) {
        buffer.set(chunk, offset)
        offset += chunk.byteLength
      }
      bytes = body.bytes
      const page = Schema.decodeUnknownOption(Schema.fromJsonString(GooglePage))(new TextDecoder().decode(buffer))
      if (Option.isNone(page))
        return yield* new FetchError({
          kind: "invalid",
          message: "The model directory returned an invalid Google listing",
        })
      for (const model of page.value.models ?? []) {
        const methods = model.supportedGenerationMethods
        if (methods !== undefined && !methods.includes("generateContent")) continue
        const id = model.name.startsWith("models/") ? model.name.slice("models/".length) : model.name
        if (!id) continue
        models.set(id, {
          id: Model.ID.make(id),
          metadata: {
            ...(model.displayName === undefined ? {} : { name: model.displayName }),
            ...model.metadata,
            ...(model.inputTokenLimit == null && model.outputTokenLimit == null && !model.metadata?.limit
              ? {}
              : {
                  limit: {
                    ...(model.inputTokenLimit == null ? {} : { context: model.inputTokenLimit }),
                    ...(model.outputTokenLimit == null ? {} : { output: model.outputTokenLimit }),
                    ...model.metadata?.limit,
                  },
                }),
          },
        })
      }
      const next = page.value.nextPageToken
      if (!next) return { complete: true, models: [...models.values()] } satisfies Omit<Listing, "latencyMs">
      if (cursors.has(next))
        return {
          complete: false,
          models: [...models.values()],
          error: { kind: "incomplete", message: "The model directory did not advance its pagination cursor" },
        } satisfies Omit<Listing, "latencyMs">
      cursor = next
      cursors.add(next)
    }
    return {
      complete: false,
      models: [...models.values()],
      error: { kind: "incomplete", message: "The model directory exceeded the page limit" },
    } satisfies Omit<Listing, "latencyMs">
  },
  (effect, input) => timed(input.timeoutMs, effect),
)

export const openai = Effect.fn("ProviderDiscoveryHTTP.openai")(
  function* (input: Request) {
    const http = yield* HttpClient.HttpClient
    const response = yield* http
      .execute(HttpClientRequest.get(input.url).pipe(HttpClientRequest.setHeaders(input.headers)))
      .pipe(
        Effect.mapError(() => new FetchError({ kind: "network", message: "The model directory could not be reached" })),
      )
    if (response.status === 401 || response.status === 403)
      return yield* new FetchError({
        kind: "auth",
        message: "The selected connection was rejected by the model directory",
        httpStatus: response.status,
      })
    if (response.status < 200 || response.status >= 300)
      return yield* new FetchError({
        kind: "network",
        message: `The model directory returned HTTP ${response.status}`,
        httpStatus: response.status,
      })
    const body = yield* response.stream.pipe(
      Stream.mapError(
        () => new FetchError({ kind: "network", message: "The model directory response could not be read" }),
      ),
      Stream.runFoldEffect(
        () => ({ bytes: 0, chunks: [] as Uint8Array[] }),
        (state, chunk) => {
          if (state.bytes + chunk.byteLength > (input.maxBytes ?? 8 * 1024 * 1024))
            return Effect.fail(
              new FetchError({ kind: "incomplete", message: "The model directory exceeded the response size limit" }),
            )
          state.chunks.push(chunk)
          return Effect.succeed({ bytes: state.bytes + chunk.byteLength, chunks: state.chunks })
        },
      ),
    )
    const buffer = new Uint8Array(body.bytes)
    let offset = 0
    for (const chunk of body.chunks) {
      buffer.set(chunk, offset)
      offset += chunk.byteLength
    }
    const page = Schema.decodeUnknownOption(Schema.fromJsonString(OpenAIPage))(new TextDecoder().decode(buffer))
    if (Option.isNone(page))
      return yield* new FetchError({
        kind: "invalid",
        message: "The model directory returned an invalid OpenAI listing",
      })
    const incomplete = page.value.has_more === true || Boolean(page.value.next) || Boolean(page.value.next_page)
    return {
      complete: !incomplete,
      models: Array.from(
        new Map(
          page.value.data.map((model) => [model.id, { id: Model.ID.make(model.id), metadata: model.metadata ?? {} }]),
        ).values(),
      ),
      ...(incomplete
        ? {
            error: {
              kind: "incomplete" as const,
              message: "This listing requires a pagination protocol that is not configured",
            },
          }
        : {}),
    } satisfies Omit<Listing, "latencyMs">
  },
  (effect, input) => timed(input.timeoutMs, effect),
)

export const anthropic = Effect.fn("ProviderDiscoveryHTTP.anthropic")(
  function* (input: Request) {
    const http = yield* HttpClient.HttpClient
    const models = new Map<string, Listing["models"][number]>()
    const cursors = new Set<string>()
    let cursor: string | undefined
    let bytes = 0
    for (let index = 0; index < (input.maxPages ?? 100); index++) {
      const url = new URL(input.url)
      if (cursor) url.searchParams.set("after_id", cursor)
      const response = yield* http
        .execute(HttpClientRequest.get(url.href).pipe(HttpClientRequest.setHeaders(input.headers)))
        .pipe(
          Effect.mapError(
            () => new FetchError({ kind: "network", message: "The model directory could not be reached" }),
          ),
        )
      if (response.status === 401 || response.status === 403)
        return yield* new FetchError({
          kind: "auth",
          message: "The selected connection was rejected by the model directory",
          httpStatus: response.status,
        })
      if (response.status < 200 || response.status >= 300)
        return yield* new FetchError({
          kind: "network",
          message: `The model directory returned HTTP ${response.status}`,
          httpStatus: response.status,
        })
      const body = yield* response.stream.pipe(
        Stream.mapError(
          () => new FetchError({ kind: "network", message: "The model directory response could not be read" }),
        ),
        Stream.runFoldEffect(
          () => ({ bytes, chunks: [] as Uint8Array[] }),
          (state, chunk) => {
            if (state.bytes + chunk.byteLength > (input.maxBytes ?? 8 * 1024 * 1024))
              return Effect.fail(
                new FetchError({ kind: "incomplete", message: "The model directory exceeded the response size limit" }),
              )
            state.chunks.push(chunk)
            return Effect.succeed({ bytes: state.bytes + chunk.byteLength, chunks: state.chunks })
          },
        ),
      )
      const buffer = new Uint8Array(body.bytes - bytes)
      let offset = 0
      for (const chunk of body.chunks) {
        buffer.set(chunk, offset)
        offset += chunk.byteLength
      }
      bytes = body.bytes
      const page = Schema.decodeUnknownOption(Schema.fromJsonString(AnthropicPage))(new TextDecoder().decode(buffer))
      if (Option.isNone(page))
        return yield* new FetchError({
          kind: "invalid",
          message: "The model directory returned an invalid Anthropic listing",
        })
      for (const model of page.value.data) {
        const capabilities = model.capabilities
        const nativeInput =
          capabilities?.image_input !== undefined && capabilities.pdf_input !== undefined
            ? [
                "text",
                ...(capabilities.image_input.supported ? ["image"] : []),
                ...(capabilities.pdf_input.supported ? ["pdf"] : []),
              ]
            : undefined
        models.set(model.id, {
          id: Model.ID.make(model.id),
          metadata: {
            ...(model.display_name === undefined ? {} : { name: model.display_name }),
            ...(model.line == null ? {} : { family: Model.Family.make(model.line) }),
            ...model.metadata,
            ...(nativeInput || model.metadata?.capabilities
              ? { capabilities: { ...(nativeInput ? { input: nativeInput } : {}), ...model.metadata?.capabilities } }
              : {}),
            ...(model.max_input_tokens == null && model.max_tokens == null && !model.metadata?.limit
              ? {}
              : {
                  limit: {
                    ...(model.max_input_tokens == null
                      ? {}
                      : { context: model.max_input_tokens, input: model.max_input_tokens }),
                    ...(model.max_tokens == null ? {} : { output: model.max_tokens }),
                    ...model.metadata?.limit,
                  },
                }),
          },
        })
      }
      if (!page.value.has_more)
        return { complete: true, models: [...models.values()] } satisfies Omit<Listing, "latencyMs">
      const next = page.value.last_id
      if (!next || cursors.has(next))
        return {
          complete: false,
          models: [...models.values()],
          error: { kind: "incomplete", message: "The model directory did not advance its pagination cursor" },
        } satisfies Omit<Listing, "latencyMs">
      cursor = next
      cursors.add(next)
    }
    return {
      complete: false,
      models: [...models.values()],
      error: { kind: "incomplete", message: "The model directory exceeded the page limit" },
    } satisfies Omit<Listing, "latencyMs">
  },
  (effect, input) => timed(input.timeoutMs, effect),
)
