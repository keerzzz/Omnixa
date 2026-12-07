import path from "path"
import { Effect, Schema } from "effect"
import { Scope, SourceSnapshot, Target } from "@omnixa/schema/asset-placement"
import { AbsolutePath } from "@omnixa/schema/schema"
import { FSUtil } from "@omnixa/util/fs-util"
import { Global } from "@omnixa/util/global"
import { Hash } from "@omnixa/util/hash"
import { Location } from "./location"
import { LocationMutation } from "./location-mutation"
import { ASSISTANT_PRESETS_DIR, COMMANDS_DIR, PROMPTS_DIR, SKILLS_DIR, WORK_PRESETS_DIR } from "./constants"

export { Scope, SourceSnapshot, Target }

export class PathError extends Schema.TaggedError<PathError>()("AssetPlacement.PathError", {
  path: Schema.String,
  reason: Schema.String,
}) {
  override get message() {
    return this.reason
  }
}

export class TargetMismatchError extends Schema.TaggedError<TargetMismatchError>()("AssetPlacement.TargetMismatch", {
  expected: Target,
  actual: Target,
}) {
  override get message() {
    return "The selected asset owner has changed; inspect and confirm the target again"
  }
}

export type Error = PathError | TargetMismatchError | LocationMutation.PathError | FSUtil.Error

interface Sources {
  readonly fs: FSUtil.Interface
  readonly mutation: LocationMutation.Interface
  readonly location: Location.Interface
  readonly global: Global.Interface
}

/** The server chooses the directory from a finite scope; a reviewed root only proves equality. */
export const resolve = Effect.fn("AssetPlacement.resolve")(function* (
  scope: Scope,
  sources: Sources,
  reviewed?: Target,
  family: "skill" | "command" | "prompt" | "work-preset" | "assistant-preset" = "skill",
) {
  const directory =
    scope === "global"
      ? sources.global.config
      : scope === "project"
        ? sources.location.project.directory
        : sources.location.directory
  // A configured base may itself be an alias. Descendants must not redirect out of that canonical base.
  const base = yield* sources.fs
    .realPath(directory)
    .pipe(
      Effect.catchReason("PlatformError", "NotFound", () =>
        sources.mutation.resolve({ path: directory, kind: "directory" }).pipe(Effect.map((value) => value.absolute)),
      ),
    )
  const ownerDirectory =
    family === "command"
      ? COMMANDS_DIR
      : family === "prompt"
        ? PROMPTS_DIR
        : family === "work-preset"
          ? WORK_PRESETS_DIR
          : family === "assistant-preset"
            ? ASSISTANT_PRESETS_DIR
            : SKILLS_DIR
  const owner = yield* resolveWithin(
    AbsolutePath.make(base),
    scope === "global" ? path.basename(ownerDirectory) : ownerDirectory,
    sources,
    "directory",
  )
  const target = new Target({ scope, root: owner.absolute })
  const mismatch = reviewed && targetMismatch(target, reviewed)
  if (mismatch) return yield* mismatch
  return target
})

export function targetMismatch(expected: Target, actual: Target) {
  if (expected.scope !== actual.scope || expected.root !== actual.root)
    return new TargetMismatchError({ expected, actual })
}

/** Resolve beneath a server-derived canonical owner, rejecting redirects including dangling symlinks. */
export const resolveWithin = Effect.fn("AssetPlacement.resolveWithin")(function* (
  root: AbsolutePath,
  relativePath: string,
  sources: Pick<Sources, "fs" | "mutation">,
  kind: "file" | "directory" = "file",
) {
  const segments = relativePath.replaceAll("\\", "/").split("/")
  if (path.isAbsolute(relativePath) || segments.some((part) => part === "" || part === "." || part === ".."))
    return yield* new PathError({ path: relativePath, reason: "Asset path must stay below its owner" })

  // realPath alone treats a dangling symlink as a missing file. Inspect directory entries before resolving it.
  yield* Effect.forEach(segments, (_, index) =>
    Effect.gen(function* () {
      const parent = path.join(root, ...segments.slice(0, index))
      const info = yield* sources.fs
        .stat(parent)
        .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(undefined)))
      if (!info) return
      if (info.type !== "Directory")
        return yield* new PathError({ path: parent, reason: "Asset path has a non-directory ancestor" })
      const entries = yield* sources.fs.readDirectoryEntries(parent)
      if (entries.some((entry) => entry.name === segments[index] && entry.type === "symlink"))
        return yield* new PathError({
          path: path.join(parent, segments[index]),
          reason: "Asset path must not redirect through a symlink",
        })
    }),
  )

  const absolute = path.resolve(root, ...segments)
  const target = yield* sources.mutation.resolve({ path: absolute, kind })
  if (target.absolute !== absolute)
    return yield* new PathError({ path: relativePath, reason: "Canonical asset path differs from its selected owner" })
  const info = yield* sources.fs
    .stat(absolute)
    .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(undefined)))
  if (info && info.type !== (kind === "directory" ? "Directory" : "File"))
    return yield* new PathError({ path: absolute, reason: `Asset path must be a ${kind}` })
  return target
})

const MAX_SOURCE_BYTES = 5_000_000

export const readSource = Effect.fn("AssetPlacement.readSource")(function* <NotFound>(options: {
  readonly fs: FSUtil.Interface
  readonly baseDirectory: string
  readonly ownerSubdir?: string
  readonly relativePath: string
  readonly validatePath: (relativePath: string) => string
  readonly notFound: (relativePath: string) => NotFound
  readonly loadCatalog: () => Effect.Effect<
    {
      readonly assets: ReadonlyMap<string, unknown>
      readonly invalid: ReadonlyMap<string, { readonly errorTag: string }>
    },
    Error
  >
  readonly target?: Target
  readonly ignoreBOM?: boolean
}) {
  const validated = yield* Effect.try({
    try: () => options.validatePath(options.relativePath),
    catch: (error) =>
      new PathError({
        path: options.relativePath,
        reason: error instanceof globalThis.Error ? error.message : String(error),
      }),
  })
  const canonicalBase = yield* options.fs
    .realPath(options.baseDirectory)
    .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(undefined)))
  if (!canonicalBase) return yield* Effect.fail(options.notFound(validated))

  const prefixSegments = options.ownerSubdir
    ? options.ownerSubdir
        .replaceAll("\\", "/")
        .split("/")
        .filter((part) => part !== "" && part !== ".")
    : []
  const segments = [...prefixSegments, ...validated.split("/")]

  for (let index = 0; index < segments.length; index++) {
    const parent = path.join(canonicalBase, ...segments.slice(0, index))
    const parentInfo = yield* options.fs
      .stat(parent)
      .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(undefined)))
    if (!parentInfo) return yield* Effect.fail(options.notFound(validated))
    if (parentInfo.type !== "Directory")
      return yield* new PathError({ path: validated, reason: "Asset path has a non-directory ancestor" })
    const entries = yield* options.fs.readDirectoryEntries(parent)
    if (entries.some((entry) => entry.name === segments[index] && entry.type === "symlink"))
      return yield* new PathError({
        path: validated,
        reason: "Asset path must not redirect through a symlink",
      })
  }

  const absolute = path.resolve(canonicalBase, ...segments)
  const fileInfo = yield* options.fs
    .stat(absolute)
    .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(undefined)))
  if (!fileInfo) return yield* Effect.fail(options.notFound(validated))
  if (fileInfo.type !== "File") return yield* new PathError({ path: validated, reason: "Asset path must be a file" })
  if (fileInfo.size > MAX_SOURCE_BYTES)
    return yield* new PathError({ path: validated, reason: "Asset file exceeds maximum source byte size" })

  const raw = yield* options.fs
    .readFile(absolute)
    .pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(undefined)))
  if (!raw) return yield* Effect.fail(options.notFound(validated))
  if (raw.byteLength > MAX_SOURCE_BYTES)
    return yield* new PathError({ path: validated, reason: "Asset file exceeds maximum source byte size" })

  const catalog = yield* options.loadCatalog()
  const validEntry = catalog.assets.get(validated)
  const invalidEntry = catalog.invalid.get(validated)
  const content = new TextDecoder("utf-8", { ignoreBOM: options.ignoreBOM ?? false }).decode(raw)
  const revision = Hash.sha256(Buffer.from(raw))

  return new SourceSnapshot({
    relativePath: validated,
    revision,
    content,
    status: validEntry ? "valid" : "invalid",
    ...(validEntry ? {} : { errorTag: invalidEntry?.errorTag ?? "parse_error" }),
    ...(options.target ? { target: options.target } : {}),
  })
})

export * as AssetPlacement from "./asset-placement"
