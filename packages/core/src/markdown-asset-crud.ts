export * as MarkdownAssetCrud from "./markdown-asset-crud"

import path from "path"
import { Effect } from "effect"
import { FSUtil } from "@omnixa/util/fs-util"
import { Hash } from "@omnixa/util/hash"
import { AssetPlacement } from "./asset-placement"
import { FileMutation } from "./file-mutation"
import { LocationMutation } from "./location-mutation"

export interface CandidateLike {
  readonly name: string
  readonly description: string
  readonly relativePath: string
}

export interface InfoLike {
  readonly kind: string
  readonly relativePath: string
  readonly revision: string
  readonly name: string
  readonly description: string
  readonly target?: AssetPlacement.Target | undefined
}

export interface ProposeFacts<Rev extends string> {
  readonly relativePath: string
  readonly exists: boolean
  readonly revision: Rev | null
  readonly nameConflict: boolean
  readonly pathConflict: boolean
}

export interface ApplyInput<Candidate> {
  readonly candidate: Candidate
  readonly baseRevision: string | null
  readonly overwrite: boolean
  readonly target?: AssetPlacement.Target
}

export interface DeleteInput {
  readonly relativePath: string
  readonly baseRevision: string | null
  readonly target?: AssetPlacement.Target
}

export interface InspectInput<Candidate> {
  readonly candidate: Candidate
  readonly scope: AssetPlacement.Scope
}

export interface OwnerLike<Info extends InfoLike, AssetNotFound> {
  readonly reload: () => Effect.Effect<void, AssetPlacement.Error | FSUtil.Error>
  readonly hasNameConflict: (name: string, excludeRelativePath: string) => Effect.Effect<boolean, AssetPlacement.Error>
  readonly getByPath: (relativePath: string) => Effect.Effect<Info, AssetNotFound | AssetPlacement.Error>
}

export interface SelectedOwnerLike<Info extends InfoLike, AssetNotFound> extends OwnerLike<Info, AssetNotFound> {
  readonly target: AssetPlacement.Target
}

export interface RegistryLike<Info extends InfoLike, AssetNotFound> extends OwnerLike<Info, AssetNotFound> {
  readonly select: (
    scope: AssetPlacement.Scope,
  ) => Effect.Effect<SelectedOwnerLike<Info, AssetNotFound>, AssetPlacement.Error>
}

function failureMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

export function make<
  Candidate extends CandidateLike,
  Info extends InfoLike,
  Rev extends string,
  Inspection,
  AssetNotFound,
  InvalidCandidate,
  StaleRevision,
  OverwriteRequired,
  WriteFailed,
  ReadbackMismatch,
  RollbackFailed,
  ConcurrentModification,
>(options: {
  readonly kind: "command" | "prompt"
  readonly kindTitle: string
  readonly serviceName: string
  readonly fs: FSUtil.Interface
  readonly registry: RegistryLike<Info, AssetNotFound>
  readonly files: FileMutation.Interface
  readonly isAssetNotFound: (error: unknown) => error is AssetNotFound
  readonly validateRelativePath: (relativePath: string) => string
  readonly nameToRelativePath: (name: string) => string
  readonly resolveSafeTarget: (
    relativePath: string,
  ) => Effect.Effect<LocationMutation.Target, InvalidCandidate | FSUtil.Error>
  readonly resolveSelectedTarget: (
    relativePath: string,
    target: AssetPlacement.Target,
  ) => Effect.Effect<LocationMutation.Target, AssetPlacement.Error>
  readonly makeRevision: (hash: string) => Rev
  readonly makeInspection: (facts: ProposeFacts<Rev>, target: AssetPlacement.Target) => Inspection
  readonly render: (candidate: Candidate) => string
  readonly isReviewedForApply: (input: ApplyInput<Candidate>) => boolean
  readonly matchesCandidate: (info: Info, candidate: Candidate) => boolean
  readonly onApplied?: ((relativePath: string) => Effect.Effect<void>) | undefined
  readonly errors: {
    readonly invalidCandidate: (args: { readonly reason: string }) => InvalidCandidate
    readonly staleRevision: (args: { readonly relativePath: string }) => StaleRevision
    readonly overwriteRequired: (args: { readonly relativePath: string }) => OverwriteRequired
    readonly writeFailed: (args: { readonly relativePath: string; readonly reason: string }) => WriteFailed
    readonly readbackMismatch: (args: { readonly relativePath: string }) => ReadbackMismatch
    readonly rollbackFailed: (args: { readonly relativePath: string; readonly reason: string }) => RollbackFailed
    readonly concurrentModification: (args: { readonly relativePath: string }) => ConcurrentModification
  }
}) {
  const readBytes = (absolute: string) =>
    options.fs.readFile(absolute).pipe(Effect.catchReason("PlatformError", "NotFound", () => Effect.succeed(null)))

  const derivedCandidatePath = (name: string) => {
    try {
      return options.validateRelativePath(path.basename(options.nameToRelativePath(name)))
    } catch {
      return undefined
    }
  }

  const candidatePath = (input: Candidate, reviewed: boolean) => {
    const derivedPath = derivedCandidatePath(input.name)
    if (!reviewed) {
      if (!derivedPath) {
        throw options.errors.invalidCandidate({
          reason: `${options.kindTitle} name is not a valid file segment`,
        })
      }
      return { relativePath: derivedPath, inPlaceOnly: false }
    }
    const relativePath = options.validateRelativePath(input.relativePath)
    return { relativePath, inPlaceOnly: relativePath !== derivedPath }
  }

  const resolveTarget = Effect.fnUntraced(function* (relativePath: string, reviewed?: AssetPlacement.Target) {
    if (!reviewed) {
      const target = yield* options.resolveSafeTarget(relativePath)
      return { owner: options.registry, target }
    }
    const owner = yield* options.registry.select(reviewed.scope)
    const mismatch = AssetPlacement.targetMismatch(owner.target, reviewed)
    if (mismatch) return yield* mismatch
    const target = yield* options.resolveSelectedTarget(relativePath, owner.target)
    return { owner, target }
  })

  const inspectOwner = Effect.fnUntraced(function* (
    input: Candidate,
    relativePath: string,
    inPlaceOnly: boolean,
    prepared: {
      readonly owner: OwnerLike<Info, AssetNotFound>
      readonly target: LocationMutation.Target
    },
  ) {
    yield* prepared.owner.reload()
    const bytes = yield* readBytes(prepared.target.absolute)
    if (inPlaceOnly && bytes === null) {
      return yield* Effect.fail(
        options.errors.invalidCandidate({
          reason: `Candidate path does not match the reviewed ${options.kind} name`,
        }),
      )
    }
    const nameConflict = yield* prepared.owner.hasNameConflict(input.name, relativePath)
    const existingPath = yield* prepared.owner
      .getByPath(relativePath)
      .pipe(Effect.catchIf(options.isAssetNotFound, () => Effect.succeed(undefined)))
    return {
      relativePath,
      exists: bytes !== null,
      revision: bytes === null ? null : options.makeRevision(Hash.sha256(Buffer.from(bytes))),
      nameConflict,
      pathConflict: existingPath !== undefined && existingPath.name !== input.name,
    }
  })

  const rollback = Effect.fnUntraced(function* (
    relativePath: string,
    reviewed: AssetPlacement.Target | undefined,
    previous: Uint8Array | null,
    expected: Uint8Array | null,
  ) {
    const prepared = yield* resolveTarget(relativePath, reviewed).pipe(
      Effect.mapError((error) => options.errors.rollbackFailed({ relativePath, reason: failureMessage(error) })),
    )
    const current = yield* readBytes(prepared.target.absolute).pipe(
      Effect.mapError(() => options.errors.rollbackFailed({ relativePath, reason: "Cannot read the rollback target" })),
    )
    if (!FileMutation.sameBytes(current, expected)) {
      yield* Effect.fail(options.errors.concurrentModification({ relativePath }))
      return
    }

    if (previous === null) {
      yield* options.files
        .remove({ target: prepared.target })
        .pipe(
          Effect.mapError((error) => options.errors.rollbackFailed({ relativePath, reason: failureMessage(error) })),
        )
    }
    if (previous !== null) {
      yield* options.files
        .writeAtomic({ target: prepared.target, content: previous })
        .pipe(
          Effect.mapError((error) => options.errors.rollbackFailed({ relativePath, reason: failureMessage(error) })),
        )
    }
    const restored = yield* readBytes(prepared.target.absolute).pipe(
      Effect.mapError(() =>
        options.errors.rollbackFailed({ relativePath, reason: `Cannot verify the restored ${options.kind} file` }),
      ),
    )
    if (!FileMutation.sameBytes(restored, previous)) {
      yield* Effect.fail(
        options.errors.rollbackFailed({
          relativePath,
          reason: `Restored content differs from the original ${options.kind} file`,
        }),
      )
      return
    }
    yield* prepared.owner
      .reload()
      .pipe(Effect.mapError((error) => options.errors.rollbackFailed({ relativePath, reason: failureMessage(error) })))
  })

  const propose = Effect.fn(`${options.serviceName}.propose`)(
    function* (input: Candidate) {
      const resolved = yield* Effect.try({
        try: () => candidatePath(input, false),
        catch: (error) => options.errors.invalidCandidate({ reason: failureMessage(error) }),
      })
      const initial = yield* resolveTarget(resolved.relativePath)
      return yield* options.files.withLock([initial.target.absolute])(
        Effect.gen(function* () {
          const prepared = yield* resolveTarget(resolved.relativePath)
          return yield* inspectOwner(input, resolved.relativePath, resolved.inPlaceOnly, prepared)
        }),
      )
    },
    Effect.mapError((error) =>
      error instanceof AssetPlacement.PathError ||
      error instanceof AssetPlacement.TargetMismatchError ||
      error instanceof LocationMutation.PathError
        ? options.errors.invalidCandidate({ reason: failureMessage(error) })
        : error,
    ),
  )

  const inspect = Effect.fn(`${options.serviceName}.inspect`)(function* (input: InspectInput<Candidate>) {
    const resolved = yield* Effect.try({
      try: () => candidatePath(input.candidate, true),
      catch: (error) => options.errors.invalidCandidate({ reason: failureMessage(error) }),
    })
    const owner = yield* options.registry.select(input.scope)
    const initial = yield* resolveTarget(resolved.relativePath, owner.target)
    return yield* options.files.withLock([initial.target.absolute])(
      Effect.gen(function* () {
        const prepared = yield* resolveTarget(resolved.relativePath, owner.target)
        const facts = yield* inspectOwner(input.candidate, resolved.relativePath, resolved.inPlaceOnly, prepared)
        return options.makeInspection(facts, owner.target)
      }),
    )
  })

  const apply = Effect.fn(`${options.serviceName}.apply`)(function* (input: ApplyInput<Candidate>) {
    const resolved = yield* Effect.try({
      try: () => candidatePath(input.candidate, options.isReviewedForApply(input)),
      catch: (error) => options.errors.invalidCandidate({ reason: failureMessage(error) }),
    })
    if (resolved.inPlaceOnly && input.baseRevision === null) {
      return yield* Effect.fail(
        options.errors.invalidCandidate({
          reason: `Candidate path does not match the reviewed ${options.kind} name`,
        }),
      )
    }
    const relativePath = resolved.relativePath
    const initial = yield* resolveTarget(relativePath, input.target)
    return yield* options.files.withLock([initial.target.absolute])(
      Effect.uninterruptible(
        Effect.gen(function* () {
          // Recompute placement after waiting for another Location graph's transaction.
          const prepared = yield* resolveTarget(relativePath, input.target)
          yield* prepared.owner.reload()
          const previous = yield* readBytes(prepared.target.absolute)
          const revision = previous === null ? null : Hash.sha256(Buffer.from(previous))
          if (input.baseRevision !== revision) return yield* Effect.fail(options.errors.staleRevision({ relativePath }))
          if (previous !== null && !input.overwrite)
            return yield* Effect.fail(options.errors.overwriteRequired({ relativePath }))

          const expected = new TextEncoder().encode(options.render(input.candidate))
          const writtenRevision = Hash.sha256(Buffer.from(expected))
          yield* options.files
            .writeAtomic({ target: prepared.target, content: expected })
            .pipe(
              Effect.mapError((error) => options.errors.writeFailed({ relativePath, reason: failureMessage(error) })),
            )

          const info = yield* Effect.gen(function* () {
            const bytes = yield* readBytes(prepared.target.absolute).pipe(
              Effect.mapError((error) =>
                options.errors.writeFailed({ relativePath, reason: `Readback failed: ${failureMessage(error)}` }),
              ),
            )
            if (!FileMutation.sameBytes(bytes, expected))
              return yield* Effect.fail(options.errors.readbackMismatch({ relativePath }))
            yield* prepared.owner
              .reload()
              .pipe(
                Effect.mapError((error) => options.errors.writeFailed({ relativePath, reason: failureMessage(error) })),
              )
            const loaded = yield* prepared.owner
              .getByPath(relativePath)
              .pipe(Effect.mapError(() => options.errors.readbackMismatch({ relativePath })))
            if (
              loaded.kind !== options.kind ||
              loaded.relativePath !== relativePath ||
              loaded.revision !== writtenRevision ||
              loaded.name !== input.candidate.name ||
              loaded.description !== input.candidate.description ||
              !options.matchesCandidate(loaded, input.candidate) ||
              (input.target
                ? loaded.target === undefined ||
                  AssetPlacement.targetMismatch(input.target, loaded.target) !== undefined
                : loaded.target !== undefined)
            ) {
              return yield* Effect.fail(options.errors.readbackMismatch({ relativePath }))
            }
            return loaded
          }).pipe(
            Effect.catch((error) =>
              Effect.gen(function* () {
                yield* rollback(relativePath, input.target, previous, expected)
                return yield* Effect.fail(error)
              }),
            ),
          )

          if (options.onApplied) yield* options.onApplied(relativePath)
          return info
        }),
      ),
    )
  })

  const deleteAsset = Effect.fn(`${options.serviceName}.delete`)(function* (input: DeleteInput) {
    const relativePath = yield* Effect.try({
      try: () => options.validateRelativePath(input.relativePath),
      catch: (error) => options.errors.invalidCandidate({ reason: failureMessage(error) }),
    })
    const initial = yield* resolveTarget(relativePath, input.target)
    yield* options.files.withLock([initial.target.absolute])(
      Effect.uninterruptible(
        Effect.gen(function* () {
          const prepared = yield* resolveTarget(relativePath, input.target)
          yield* prepared.owner.reload()
          const previous = yield* readBytes(prepared.target.absolute).pipe(
            Effect.mapError((error) =>
              options.errors.writeFailed({
                relativePath,
                reason: `Read before delete failed: ${failureMessage(error)}`,
              }),
            ),
          )
          const revision = previous === null ? null : Hash.sha256(Buffer.from(previous))
          // Legacy null revisions remain unconditional; missing legacy files remain idempotent.
          if (
            input.baseRevision !== revision &&
            (input.target !== undefined || (previous !== null && input.baseRevision !== null))
          ) {
            yield* Effect.fail(options.errors.staleRevision({ relativePath }))
            return
          }
          if (previous === null) return

          yield* options.files
            .remove({ target: prepared.target })
            .pipe(
              Effect.mapError((error) => options.errors.writeFailed({ relativePath, reason: failureMessage(error) })),
            )
          yield* Effect.gen(function* () {
            const bytes = yield* readBytes(prepared.target.absolute).pipe(
              Effect.mapError((error) =>
                options.errors.writeFailed({
                  relativePath,
                  reason: `Read after delete failed: ${failureMessage(error)}`,
                }),
              ),
            )
            if (bytes !== null) {
              yield* Effect.fail(options.errors.concurrentModification({ relativePath }))
              return
            }
            yield* prepared.owner
              .reload()
              .pipe(
                Effect.mapError((error) => options.errors.writeFailed({ relativePath, reason: failureMessage(error) })),
              )
            const present = yield* prepared.owner
              .getByPath(relativePath)
              .pipe(Effect.catchIf(options.isAssetNotFound, () => Effect.succeed(undefined)))
            if (present) {
              yield* Effect.fail(options.errors.concurrentModification({ relativePath }))
            }
          }).pipe(
            Effect.catch((error) =>
              Effect.gen(function* () {
                yield* rollback(relativePath, input.target, previous, null)
                yield* Effect.fail(error)
              }),
            ),
          )
        }),
      ),
    )
  })

  return { propose, inspect, apply, delete: deleteAsset }
}
