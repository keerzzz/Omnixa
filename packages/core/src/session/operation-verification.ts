export * as OperationVerification from "./operation-verification.js"

import { Effect, Option, Result, Schema } from "effect"
import { Composition } from "@omnixa/schema/composition"
import { Session } from "@omnixa/schema/session"
import { SessionTask } from "@omnixa/schema/session-task"
import { Shell } from "@omnixa/schema/shell"
import { Patch } from "@omnixa/util/patch"
import type { Database } from "../database/database.js"
import { FileAccess } from "../file-access.js"
import { SessionInputResult } from "./input-result.js"
import { VerificationRouter } from "./verification-router.js"
import { Verifier } from "./verifier.js"

/** Bind expectations once at the same durable settlement boundary as the Task result. */
export const settle = Effect.fn("OperationVerification.settle")(function* (
  db: Database.Interface["db"],
  target: Session.Info,
  request: SessionTask.OperationRequest,
  home: string,
  compositionDigest?: Composition.Digest,
) {
  if (!request.acceptance) return undefined
  const resolve = (file: string) => FileAccess.resolvePath(target.location.directory, file, home)
  const evidence = yield* SessionInputResult.toolEvidence(db, { sessionID: target.id, inputID: request.inputID })
  const claims = yield* Effect.forEach(request.acceptance, (rule) =>
    Effect.gen(function* () {
      if (!evidence || evidence.some((item) => item.ambiguous || item.tool === undefined))
        return VerificationRouter.evaluateClaim({
          claim: rule.claim,
          reason: "Input membership or tool source is missing or ambiguous",
        })
      const candidates = evidence.flatMap((item) => {
        const tool = item.tool
        if (!tool || tool.state.status === "streaming") return []
        const metadata =
          tool.state.status === "completed" || tool.state.status === "error" ? tool.state.metadata : undefined
        if (rule.kind === "command") {
          if (tool.name !== "shell") return []
          const actual = Option.getOrUndefined(Schema.decodeUnknownOption(Shell.CommandResult)(metadata?.commandResult))
          const matches = actual?.command === rule.command && actual.cwd === resolve(rule.cwd)
          // An attempted retry without a terminal CommandResult cannot fall back to an older success.
          const workdir = tool.state.input.workdir
          const attempted =
            tool.state.input.command === rule.command &&
            (workdir === undefined || typeof workdir === "string") &&
            resolve(workdir ?? ".") === resolve(rule.cwd)
          return matches || attempted ? [{ ...item, tool, matched: matches, mechanical: undefined }] : []
        }
        if (tool.name !== "write" && tool.name !== "edit" && tool.name !== "patch") return []
        const mechanical = Option.getOrUndefined(Schema.decodeUnknownOption(Verifier.Result)(metadata?.verification))
        const matches =
          mechanical !== undefined &&
          rule.files.every((file) => mechanical.files.some((change) => change.path === resolve(file))) &&
          rule.packages.every((pkg) =>
            mechanical.packages.some(
              (check) =>
                check.directory === resolve(pkg.directory) &&
                check.executed === true &&
                check.signature !== undefined &&
                check.manifestHash !== undefined &&
                (pkg.script === undefined || check.script === pkg.script),
            ),
          )
        const parsed =
          typeof tool.state.input.patchText === "string" ? Patch.parse(tool.state.input.patchText) : undefined
        const paths =
          typeof tool.state.input.path === "string"
            ? [resolve(tool.state.input.path)]
            : parsed && Result.isSuccess(parsed)
              ? parsed.success.flatMap((hunk) => [
                  resolve(hunk.path),
                  ...(hunk.type === "update" && hunk.movePath ? [resolve(hunk.movePath)] : []),
                ])
              : []
        const attempted = rule.files.some((file) => paths.includes(resolve(file)))
        return matches || attempted ? [{ ...item, tool, matched: matches, mechanical }] : []
      })
      const selected = candidates.at(-1)
      if (!selected)
        return VerificationRouter.evaluateClaim({
          claim: rule.claim,
          reason: "No matching evidence in this input's durable execution group",
        })
      const source = new VerificationRouter.Source(selected.source)
      if (!selected.matched || !selected.settled)
        return VerificationRouter.evaluateClaim({
          claim: rule.claim,
          source,
          reason:
            "Latest matching attempt has no completed evidence covering the requested command, directory, files and packages",
        })
      const verifierCurrent = selected.mechanical
        ? yield* Verifier.isCurrent(target.location.directory, selected.mechanical).pipe(
            Effect.orElseSucceed(() => false),
          )
        : undefined
      return VerificationRouter.evaluateClaim({ claim: rule.claim, source, tool: selected.tool, verifierCurrent })
    }),
  )
  return new SessionTask.OperationVerification({
    status: VerificationRouter.summarizeClaims(claims),
    claims,
    compositionDigest,
  })
})
