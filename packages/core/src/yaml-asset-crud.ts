export * as YamlAssetCrud from "./yaml-asset-crud"

import path from "path"
import { Effect, Option } from "effect"
import { FSUtil } from "@omnixa/util/fs-util"
import { Hash } from "@omnixa/util/hash"
import { FileMutation } from "./file-mutation"
import { LocationMutation } from "./location-mutation"

export interface CandidateLike {
  readonly name: string
  readonly description: string
  readonly content: string
  readonly relativePath?: string
}

export interface ProposeResult {
  readonly relativePath: string
  readonly exists: boolean
  readonly revision: string | null
  readonly nameConflict: boolean
  readonly pathConflict: boolean
}

export interface ApplyInput<Candidate extends CandidateLike> {
  readonly candidate: Candidate
  readonly baseRevision: string | null
  readonly overwrite: boolean
}

export interface DeleteInput {
  readonly relativePath: string
  readonly baseRevision: string | null
}

export interface InfoLike {
  readonly kind: string
  readonly relativePath: string
  readonly revision: string
  readonly content: string
  readonly name: string
  readonly description: string
  readonly version: string
}

export interface DeclarationLike {
  readonly name: string
  readonly description: string
  readonly version: string
}

export type ParseResult<Declaration extends DeclarationLike> =
  | { readonly kind: "valid"; readonly value: Declaration }
  | { readonly kind: "invalid"; readonly errorTag: string }

export interface RegistryLike<Info extends InfoLike, NotFoundError> {
  readonly reload: () => Effect.Effect<void, FSUtil.Error>
  readonly hasNameConflict: (name: string, excludeRelativePath: string) => Effect.Effect<boolean>
  readonly getByPath: (relativePath: string) => Effect.Effect<Info, NotFoundError>
}

export function make<
  Candidate extends CandidateLike,
  Declaration extends DeclarationLike,
  Info extends InfoLike,
  NotFoundError,
  InvalidCandidate,
  StaleRevision,
  OverwriteRequired,
  WriteFailed,
  ReadbackMismatch,
  RollbackFailed,
  ConcurrentModification,
>(options: {
  readonly kind: "plugin" | "workflow"
  readonly spanPrefix: string
  readonly fs: FSUtil.Interface
  readonly registry: RegistryLike<Info, NotFoundError>
  readonly files: FileMutation.Interface
  readonly validateRelativePath: (relativePath: string) => string
  readonly nameToRelativePath: (name: string) => string
  readonly resolveTarget: (
    relativePath: string,
  ) => Effect.Effect<LocationMutation.Target, InvalidCandidate | FSUtil.Error>
  readonly parseContent: (content: string) => ParseResult<Declaration>
  readonly validateContent?: (content: string) => string | undefined
  readonly validateDeclaration?: (declaration: Declaration) => string | undefined
  readonly matchesDeclaration: (info: Info, declaration: Declaration) => boolean
  readonly errors: {
    readonly invalidCandidate: (reason: string) => InvalidCandidate
    readonly staleRevision: (relativePath: string) => StaleRevision
    readonly overwriteRequired: (relativePath: string) => OverwriteRequired
    readonly writeFailed: (relativePath: string, reason: string) => WriteFailed
    readonly readbackMismatch: (relativePath: string) => ReadbackMismatch
    readonly rollbackFailed: (relativePath: string, reason: string) => RollbackFailed
    readonly concurrentModification: (relativePath: string) => ConcurrentModification
  }
}) {
  const readBytes = (absolute: string) =>
    options.fs.readFile(absolute).pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(null)))

  const prepare = Effect.fnUntraced(function* (input: Candidate) {
    const contentError = options.validateContent?.(input.content)
    if (contentError !== undefined) return yield* Effect.fail(options.errors.invalidCandidate(contentError))
    const parsed = options.parseContent(input.content)
    if (parsed.kind === "invalid")
      return yield* Effect.fail(options.errors.invalidCandidate(`Invalid ${options.kind} content: ${parsed.errorTag}`))
    if (parsed.value.name !== input.name || parsed.value.description !== input.description)
      return yield* Effect.fail(
        options.errors.invalidCandidate("Candidate name or description does not match its YAML"),
      )
    const declarationError = options.validateDeclaration?.(parsed.value)
    if (declarationError !== undefined) return yield* Effect.fail(options.errors.invalidCandidate(declarationError))

    const derivedPath = (() => {
      try {
        return options.validateRelativePath(path.basename(options.nameToRelativePath(input.name)))
      } catch {
        return undefined
      }
    })()
    const explicitPath = input.relativePath !== undefined && input.relativePath !== "" ? input.relativePath : undefined
    const relativePath = yield* Effect.try({
      try: () => {
        if (explicitPath !== undefined) return options.validateRelativePath(explicitPath)
        if (!derivedPath) throw new Error(`Invalid ${options.kind} name or path`)
        return derivedPath
      },
      catch: () => options.errors.invalidCandidate(`Invalid ${options.kind} name or path`),
    })

    return {
      relativePath,
      inPlaceOnly: relativePath !== derivedPath,
      declaration: parsed.value,
      target: yield* options.resolveTarget(relativePath),
    }
  })

  const rollback = Effect.fnUntraced(function* (
    target: LocationMutation.Target,
    relativePath: string,
    previous: Uint8Array | null,
    expected: Uint8Array | null,
  ) {
    const current = yield* readBytes(target.absolute).pipe(
      Effect.mapError(() => options.errors.rollbackFailed(relativePath, "Cannot read the rollback target")),
    )
    if (!FileMutation.sameBytes(current, expected)) {
      yield* Effect.fail(options.errors.concurrentModification(relativePath))
      return
    }

    if (previous === null) {
      yield* options.files
        .remove({ target })
        .pipe(
          Effect.mapError(() =>
            options.errors.rollbackFailed(relativePath, `Cannot remove the new ${options.kind} file`),
          ),
        )
    }
    if (previous !== null) {
      yield* options.files
        .writeAtomic({ target, content: previous })
        .pipe(
          Effect.mapError(() =>
            options.errors.rollbackFailed(relativePath, `Cannot restore the previous ${options.kind} file`),
          ),
        )
    }

    const restored = yield* readBytes(target.absolute).pipe(
      Effect.mapError(() =>
        options.errors.rollbackFailed(relativePath, `Cannot verify the restored ${options.kind} file`),
      ),
    )
    if (!FileMutation.sameBytes(restored, previous)) {
      yield* Effect.fail(
        options.errors.rollbackFailed(relativePath, "Restored content does not match the original file"),
      )
      return
    }
    yield* options.registry
      .reload()
      .pipe(
        Effect.mapError(() =>
          options.errors.rollbackFailed(relativePath, `Cannot reload the restored ${options.kind} registry`),
        ),
      )
  })

  const propose = Effect.fn(`${options.spanPrefix}.propose`)(function* (input: Candidate) {
    const prepared = yield* prepare(input)
    return yield* options.files.withLock([prepared.target.absolute])(
      Effect.gen(function* () {
        yield* options.registry.reload()
        const bytes = yield* readBytes(prepared.target.absolute)
        if (prepared.inPlaceOnly && bytes === null)
          return yield* Effect.fail(options.errors.invalidCandidate("Candidate target does not match its name"))
        const nameConflict = yield* options.registry.hasNameConflict(input.name, prepared.relativePath)
        const existingPath = yield* options.registry.getByPath(prepared.relativePath).pipe(Effect.option)
        return {
          relativePath: prepared.relativePath,
          exists: bytes !== null,
          revision: bytes === null ? null : Hash.sha256(Buffer.from(bytes)),
          nameConflict,
          pathConflict: bytes !== null && Option.isSome(existingPath) && existingPath.value.name !== input.name,
        } satisfies ProposeResult
      }),
    )
  })

  const apply = Effect.fn(`${options.spanPrefix}.apply`)(function* (input: ApplyInput<Candidate>) {
    const prepared = yield* prepare(input.candidate)
    if (prepared.inPlaceOnly && input.baseRevision === null)
      return yield* Effect.fail(options.errors.invalidCandidate("Candidate target does not match its name"))
    const relativePath = prepared.relativePath
    const target = prepared.target
    return yield* options.files.withLock([target.absolute])(
      Effect.uninterruptible(
        Effect.gen(function* () {
          const previous = yield* readBytes(target.absolute)
          const revision = previous === null ? null : Hash.sha256(Buffer.from(previous))
          if (input.baseRevision !== revision) return yield* Effect.fail(options.errors.staleRevision(relativePath))
          if (previous !== null && !input.overwrite)
            return yield* Effect.fail(options.errors.overwriteRequired(relativePath))

          // Compute the intended bytes before writing, so even the first failed readback can roll back safely.
          const expected = new TextEncoder().encode(input.candidate.content)
          const writtenRevision = Hash.sha256(Buffer.from(expected))
          yield* options.files
            .writeAtomic({ target, content: expected })
            .pipe(
              Effect.mapError(() => options.errors.writeFailed(relativePath, `Cannot write the ${options.kind} file`)),
            )

          return yield* Effect.gen(function* () {
            const bytes = yield* readBytes(target.absolute).pipe(
              Effect.mapError(() =>
                options.errors.writeFailed(relativePath, `Cannot read the written ${options.kind} file`),
              ),
            )
            if (!FileMutation.sameBytes(bytes, expected))
              return yield* Effect.fail(options.errors.readbackMismatch(relativePath))
            yield* options.registry
              .reload()
              .pipe(
                Effect.mapError(() =>
                  options.errors.writeFailed(relativePath, `Cannot reload the ${options.kind} registry`),
                ),
              )
            const info = yield* options.registry
              .getByPath(relativePath)
              .pipe(Effect.mapError(() => options.errors.readbackMismatch(relativePath)))
            const declaration = prepared.declaration
            if (
              info.kind !== options.kind ||
              info.relativePath !== relativePath ||
              info.revision !== writtenRevision ||
              info.content !== input.candidate.content ||
              info.name !== declaration.name ||
              info.description !== declaration.description ||
              info.version !== declaration.version ||
              !options.matchesDeclaration(info, declaration)
            )
              return yield* Effect.fail(options.errors.readbackMismatch(relativePath))
            return info
          }).pipe(
            Effect.catch((error) =>
              Effect.gen(function* () {
                yield* rollback(target, relativePath, previous, expected)
                return yield* Effect.fail(error)
              }),
            ),
          )
        }),
      ),
    )
  })

  const deleteAsset = Effect.fn(`${options.spanPrefix}.delete`)(function* (input: DeleteInput) {
    const relativePath = yield* Effect.try({
      try: () => options.validateRelativePath(input.relativePath),
      catch: () => options.errors.invalidCandidate(`Invalid ${options.kind} path`),
    })
    const target = yield* options.resolveTarget(relativePath)
    yield* options.files.withLock([target.absolute])(
      Effect.uninterruptible(
        Effect.gen(function* () {
          const previous = yield* readBytes(target.absolute)
          if (previous === null) {
            if (input.baseRevision !== null) {
              yield* Effect.fail(options.errors.staleRevision(relativePath))
              return
            }
            yield* options.registry.reload()
            return
          }
          if (input.baseRevision !== Hash.sha256(Buffer.from(previous))) {
            yield* Effect.fail(options.errors.staleRevision(relativePath))
            return
          }

          yield* options.files
            .remove({ target })
            .pipe(
              Effect.mapError(() => options.errors.writeFailed(relativePath, `Cannot delete the ${options.kind} file`)),
            )
          yield* Effect.gen(function* () {
            if ((yield* readBytes(target.absolute)) !== null) {
              yield* Effect.fail(options.errors.concurrentModification(relativePath))
              return
            }
            yield* options.registry
              .reload()
              .pipe(
                Effect.mapError(() =>
                  options.errors.writeFailed(relativePath, `Cannot reload after ${options.kind} deletion`),
                ),
              )
            const present = yield* options.registry.getByPath(relativePath).pipe(Effect.option)
            if (Option.isSome(present)) yield* Effect.fail(options.errors.readbackMismatch(relativePath))
          }).pipe(
            Effect.catch((error) =>
              Effect.gen(function* () {
                yield* rollback(target, relativePath, previous, null)
                return yield* Effect.fail(error)
              }),
            ),
          )
        }),
      ),
    )
  })

  return { propose, apply, delete: deleteAsset }
}
