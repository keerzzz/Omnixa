import { parse } from "acorn"
import { randomUUID } from "node:crypto"
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { Context, Effect, Schema } from "effect"
import { Composition } from "@omnixa/schema/composition"
import { Hash } from "@omnixa/util/hash"
import { Global } from "@omnixa/util/global"
import { Model } from "../model.js"
import { Provider } from "../provider.js"

export class SourceError extends Schema.TaggedError<SourceError>()("ProviderSDKSource.Error", {
  package: Schema.String,
  reason: Schema.String,
}) {
  override get message() {
    return "Cannot use provider SDK source " + this.package + ": " + this.reason
  }
}

const Current = Context.Reference<ReadonlyMap<string, string> | undefined>("@omnixa/ProviderSDKSource/Current", {
  defaultValue: () => undefined,
})

export const withPackages =
  (packages: ReadonlyMap<string, string>) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.provideService(effect, Current, packages)

export const packageFor = Effect.fnUntraced(function* (
  model: { readonly providerID: string; readonly id: string },
  fallback: string,
) {
  const packages = yield* Current
  return packages?.get(model.providerID + "/" + model.id) ?? fallback
})

const read = Effect.fnUntraced(function* (source: Composition.SnapshotProviderSDKSource) {
  const url = yield* Effect.try({
    try: () => new URL(source.package),
    catch: () => new SourceError({ package: source.package, reason: "source is not a valid file URL" }),
  })
  if (url.protocol !== "file:" || url.search !== "" || url.hash !== "")
    return yield* new SourceError({ package: source.package, reason: "only plain file URLs are supported" })
  const file = yield* Effect.try({
    try: () => fileURLToPath(url),
    catch: () => new SourceError({ package: source.package, reason: "file URL has no local path" }),
  })
  if (path.extname(file) !== source.extension)
    return yield* new SourceError({ package: source.package, reason: "file extension changed after preview" })
  const bytes = yield* Effect.tryPromise({
    try: () => readFile(file),
    catch: () => new SourceError({ package: source.package, reason: "source file cannot be read" }),
  })
  if (Hash.sha256(bytes) !== source.contentDigest)
    return yield* new SourceError({ package: source.package, reason: "source bytes changed after preview" })
  return bytes
})

export const capture = Effect.fnUntraced(function* (
  model: Model.Info,
  selection: Model.Ref,
): Effect.fn.Return<Composition.SnapshotProviderSDKSource | undefined, SourceError> {
  if (!Provider.isAISDK(model.package)) return undefined
  const packageName = Provider.packageName(model.package)
  if (!packageName?.startsWith("file://"))
    return yield* new SourceError({
      package: packageName ?? model.package ?? "unknown",
      reason: "managed adoption supports only content-addressed file SDK modules",
    })
  const url = yield* Effect.try({
    try: () => new URL(packageName),
    catch: () => new SourceError({ package: packageName, reason: "source is not a valid file URL" }),
  })
  if (url.protocol !== "file:" || url.search !== "" || url.hash !== "")
    return yield* new SourceError({ package: packageName, reason: "only plain file URLs are supported" })
  const file = yield* Effect.try({
    try: () => fileURLToPath(url),
    catch: () => new SourceError({ package: packageName, reason: "file URL has no local path" }),
  })
  const extension = path.extname(file)
  if (extension !== ".js" && extension !== ".mjs")
    return yield* new SourceError({ package: packageName, reason: "only .js and .mjs modules are supported" })
  const bytes = yield* Effect.tryPromise({
    try: () => readFile(file),
    catch: () => new SourceError({ package: packageName, reason: "source file cannot be read" }),
  })
  const content = yield* Effect.try({
    try: () => new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    catch: () => new SourceError({ package: packageName, reason: "source is not valid UTF-8" }),
  })
  const ast = yield* Effect.try({
    try: () => parse(content, { ecmaVersion: "latest", sourceType: "module" }),
    catch: () => new SourceError({ package: packageName, reason: "source is not valid JavaScript" }),
  })
  if (hasExternalDependency(ast))
    return yield* new SourceError({ package: packageName, reason: "module import graphs are not supported" })
  const contentDigest = Schema.decodeUnknownSync(Composition.Digest)(Hash.sha256(bytes))
  const generation = Schema.decodeUnknownSync(Composition.Digest)(
    Hash.sha256(JSON.stringify({ package: packageName, extension, contentDigest })),
  )
  return new Composition.SnapshotProviderSDKSource({
    model: selection,
    package: packageName,
    extension,
    contentDigest,
    generation,
  })
})

export const materialize = Effect.fnUntraced(function* (
  global: Global.Interface,
  source: Composition.SnapshotProviderSDKSource,
) {
  const bytes = yield* read(source)
  const directory = path.join(global.cache, "provider-sdk", source.generation)
  const parent = path.dirname(directory)
  const entry = path.join(directory, "entry" + source.extension)
  const existing = yield* Effect.tryPromise({
    try: () => readFile(entry),
    catch: () => undefined,
  }).pipe(Effect.option)
  if (existing._tag === "Some") {
    if (Hash.sha256(existing.value) !== source.contentDigest)
      return yield* new SourceError({ package: source.package, reason: "materialized generation was modified" })
    return entry
  }
  const staging = path.join(parent, "." + source.generation + "-" + randomUUID())
  yield* Effect.tryPromise({
    try: async () => {
      await mkdir(parent, { recursive: true })
      await mkdir(staging)
      await writeFile(path.join(staging, "entry" + source.extension), bytes, { flag: "wx" })
      await chmod(path.join(staging, "entry" + source.extension), 0o444)
      await chmod(staging, 0o555)
      await rename(staging, directory)
    },
    catch: (cause) =>
      new SourceError({
        package: source.package,
        reason: "generation could not be materialized: " + String(cause),
      }),
  }).pipe(
    Effect.onError(() =>
      Effect.promise(async () => {
        await chmod(staging, 0o755).catch(() => undefined)
        await rm(staging, { recursive: true, force: true }).catch(() => undefined)
      }),
    ),
  )
  const materialized = yield* Effect.tryPromise({
    try: () => readFile(entry),
    catch: () => new SourceError({ package: source.package, reason: "materialized generation cannot be read" }),
  })
  if (Hash.sha256(materialized) !== source.contentDigest)
    return yield* new SourceError({
      package: source.package,
      reason: "materialized generation failed byte verification",
    })
  return entry
})

export const verifyGeneration = Effect.fnUntraced(function* (
  global: Global.Interface,
  source: Composition.SnapshotProviderSDKSource,
) {
  const entry = path.join(global.cache, "provider-sdk", source.generation, "entry" + source.extension)
  const bytes = yield* Effect.tryPromise({
    try: () => readFile(entry),
    catch: () => new SourceError({ package: source.package, reason: "materialized generation is missing" }),
  })
  if (Hash.sha256(bytes) !== source.contentDigest)
    return yield* new SourceError({ package: source.package, reason: "materialized generation was modified" })
  return pathToFileURL(entry).href
})

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function hasExternalDependency(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasExternalDependency)
  if (!isRecord(value)) return false
  const meta = isRecord(value.meta) ? value.meta : undefined
  const callee = isRecord(value.callee) ? value.callee : undefined
  if (
    value.type === "ImportDeclaration" ||
    value.type === "ImportExpression" ||
    value.type === "ExportAllDeclaration" ||
    (value.type === "ExportNamedDeclaration" && value.source !== null) ||
    (value.type === "MetaProperty" && meta?.name === "import") ||
    ((value.type === "CallExpression" || value.type === "NewExpression") &&
      callee?.type === "Identifier" &&
      ["require", "eval", "Function"].includes(String(callee.name)))
  )
    return true
  return Object.entries(value).some(
    ([key, child]) => !["start", "end", "loc"].includes(key) && hasExternalDependency(child),
  )
}
