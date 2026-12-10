export * as ReadTool from "./read.js"

import type { Context } from "@omnixa/plugin/effect/plugin"
import { basename, dirname, join } from "path"
import { ToolFailure } from "@omnixa/ai"
import { Effect, Option, Schema } from "effect"
import { FSUtil } from "@omnixa/util/fs-util"
import { Database } from "../../database/database.js"
import { Location } from "../../location.js"
import { FileAccess } from "../../file-access.js"
import { Permission } from "../../permission.js"
import { SessionAssistantSnapshot } from "../../session/assistant-snapshot.js"
import { SessionInstructions } from "../../session/instructions.js"
import { SessionStore } from "../../session/store.js"
import { AbsolutePath, PositiveInt, RelativePath } from "../../schema.js"
import { ReadToolFileSystem } from "../read-filesystem.js"
import { Environment } from "../../environment/index.js"

export const name = "read"
const FILENAME = "AGENTS.md"
const LocationInput = Schema.Struct({
  path: Schema.String.annotate({ description: "File or directory to read" }),
  offset: ReadToolFileSystem.PageInput.fields.offset.annotate({
    description: "The line or directory entry to start reading from (1-based)",
  }),
  limit: ReadToolFileSystem.PageInput.fields.limit.annotate({
    description: "The maximum number of lines or directory entries to read (defaults to and capped at 2000)",
  }),
})
export const Input = LocationInput
const Output = Schema.Union([ReadToolFileSystem.FileContent, ReadToolFileSystem.TextPage, ReadToolFileSystem.ListPage])

export const Plugin = {
  id: "omnixa.tool.read",
  effect: Effect.fn("ReadTool.Plugin")(function* (ctx: Context) {
    const reader = yield* ReadToolFileSystem.Service
    const access = yield* FileAccess.Service
    const sessionInstructions = yield* SessionInstructions.Service
    const fs = yield* FSUtil.Service
    const location = yield* Location.Service
    const sessionsOpt = yield* Effect.serviceOption(SessionStore.Service)
    const permission = yield* Permission.Service
    const dbOpt = yield* Effect.serviceOption(Database.Service)

    const readVirtualAssistantSkill = Effect.fn("ReadTool.readVirtualAssistantSkill")(function* (
      rawPath: string,
      offset: number | undefined,
      limit: number | undefined,
      context: {
        readonly sessionID: Permission.AssertInput["sessionID"]
        readonly agent: Permission.AssertInput["agent"]
        readonly messageID: Permission.ToolSource["messageID"]
        readonly id: string
      },
    ) {
      const parsed = SessionAssistantSnapshot.parseVirtualSkillPath(rawPath)
      if (!parsed || !parsed.valid) {
        return yield* new ToolFailure({ message: `Invalid frozen skill path: ${rawPath}` })
      }
      if (Option.isNone(sessionsOpt) || Option.isNone(dbOpt)) {
        return yield* new ToolFailure({ message: `File not found: ${rawPath}` })
      }
      const sessions = sessionsOpt.value
      const session = yield* sessions.get(context.sessionID)
      if (session?.mode !== "assistant") {
        return yield* new ToolFailure({ message: `File not found: ${rawPath}` })
      }
      const snapshot = yield* SessionAssistantSnapshot.readEffective(dbOpt.value.db, session, sessions.get).pipe(
        Effect.mapError((error) => new ToolFailure({ message: error.message, error })),
      )
      const frozenSkill = snapshot?.skills.find((item) => item.id === parsed.skillID)
      if (!frozenSkill) {
        return yield* new ToolFailure({ message: `File not found: ${rawPath}` })
      }
      yield* permission
        .assert({
          action: name,
          resources: [parsed.canonical],
          save: [parsed.canonical],
          sessionID: context.sessionID,
          agent: context.agent,
          source: { type: "tool", messageID: context.messageID, id: context.id },
        })
        .pipe(Effect.mapError((error) => new ToolFailure({ message: error.message, error })))

      if (parsed.relativePath === "SKILL.md") {
        return yield* paginateText(parsed.canonical, frozenSkill.content, "text/markdown", offset, limit)
      }
      const exactHelper = frozenSkill.helpers.find((item) => item.relativePath === parsed.relativePath)
      if (exactHelper) {
        if (exactHelper.encoding === "base64") {
          const mime = exactHelper.mime ?? "application/octet-stream"
          if (!ReadToolFileSystem.MEDIA_MIMES.has(mime)) {
            return yield* Effect.fail(new ReadToolFileSystem.BinaryFileError({ resource: parsed.canonical }))
          }
          const content: ReadToolFileSystem.FileContent = {
            type: "file",
            uri: parsed.canonical,
            content: exactHelper.content,
            encoding: "base64",
            mime,
          }
          return { output: content, path: parsed.canonical }
        }
        return yield* paginateText(
          parsed.canonical,
          exactHelper.content,
          exactHelper.mime ?? "text/plain",
          offset,
          limit,
        )
      }

      const dirPrefix = parsed.relativePath === "" ? "" : `${parsed.relativePath}/`
      const childHelpers =
        parsed.relativePath === ""
          ? [{ relativePath: "SKILL.md" }, ...frozenSkill.helpers]
          : frozenSkill.helpers.filter((item) => item.relativePath.startsWith(dirPrefix))
      if (childHelpers.length === 0) {
        return yield* new ToolFailure({ message: `File not found: ${rawPath}` })
      }
      const allEntries = childHelpers
        .map((item) => ({
          path: RelativePath.make(dirPrefix === "" ? item.relativePath : item.relativePath.slice(dirPrefix.length)),
          type: "file" as const,
        }))
        .toSorted((a, b) => a.path.localeCompare(b.path))
      const startIndex = Math.max(0, (offset ?? 1) - 1)
      const maxEntries = Math.min(limit ?? 2000, 2000)
      const sliced = allEntries.slice(startIndex, startIndex + maxEntries)
      const truncated = startIndex + maxEntries < allEntries.length
      const listPage = new ReadToolFileSystem.ListPage({
        type: "list-page",
        entries: sliced,
        truncated,
        ...(truncated ? { next: PositiveInt.make(startIndex + maxEntries + 1) } : {}),
      })
      return { output: listPage, path: parsed.canonical }
    })

    yield* ctx.tool
      .transform((editor) =>
        editor.add({
          name,
          options: { codemode: false },
          description:
            "Read the contents of a file or directory. Supports text files, images, and PDFs. Images and PDFs are presented directly to the model. Each text line is prefixed by its 1-based line number as <line>: <content>. The prefix is for reference and is not part of the file content. Directory entries are returned one per line. Use offset and limit to read large files or directories in sections. Prefer one larger read over many small slices, and use grep to find specific content in large files.",
          input: Input,
          output: Output,
          execute: (input, context) => {
            return Effect.gen(function* () {
              if (SessionAssistantSnapshot.parseVirtualSkillPath(input.path) !== undefined) {
                return yield* readVirtualAssistantSkill(input.path, input.offset, input.limit, context)
              }
              const read = (target: FileAccess.Target) =>
                reader.read(target.absolute, target.resource, {
                  offset: input.offset,
                  limit: input.limit,
                })

              const requested = yield* access.authorizeRead(input.path, context)
              const result = yield* read(requested).pipe(
                Effect.map((content) => ({ content, target: requested, path: input.path })),
                Effect.catchIf(
                  (error) => error instanceof Environment.NotFound,
                  () =>
                    Effect.gen(function* () {
                      const alternate = yield* alternatePath(requested.absolute).pipe(
                        Effect.orElseSucceed(() => undefined),
                      )
                      if (!alternate) return yield* missing(input.path, requested.absolute)
                      const target = yield* access.authorizeRead(alternate, context, { siblingOf: requested })
                      const content = yield* read(target).pipe(
                        Effect.catchIf(
                          (error) => error instanceof Environment.NotFound,
                          () => missing(input.path, requested.absolute),
                        ),
                      )
                      if (content.type === "list-page") return yield* missing(input.path, requested.absolute)
                      return {
                        content,
                        target,
                        path: join(dirname(input.path), basename(alternate)),
                      }
                    }),
                ),
              )
              // After a successful read, discover nearby AGENTS.md walking up to the Location
              // root exclusive and inject them as durable synthetic instructions. For a
              // directory listing the walk starts at the directory itself (so its own AGENTS.md
              // is discovered); for a file it starts at the file's dirname. External reads are
              // skipped, and discovery failures never fail the read.
              yield* Effect.gen(function* () {
                if (result.target.externalDirectory !== undefined) return
                const resolved = yield* fs.resolve(result.target.absolute)
                const root = yield* fs.resolve(location.directory)
                // The Location and its ancestors are already supplied by initial instructions,
                // even when an upward walk from elsewhere in the project cannot reach root.
                const discovered = yield* fs.up({
                  targets: [FILENAME],
                  start: result.content.type === "list-page" ? resolved : dirname(resolved),
                  stop: root,
                  type: "file",
                })
                const candidates = (yield* Effect.forEach(discovered, fs.resolve)).filter(
                  (file) => !FSUtil.contains(dirname(file), root) && file !== resolved,
                )
                if (candidates.length === 0) return
                yield* sessionInstructions.load({ sessionID: context.sessionID, paths: candidates })
              }).pipe(
                Effect.catch(() => Effect.void),
                Effect.catchDefect(() => Effect.void),
              )
              if (
                result.content.type === "file" &&
                result.content.encoding === "base64" &&
                !ReadToolFileSystem.MEDIA_MIMES.has(result.content.mime)
              )
                return yield* Effect.fail(new ReadToolFileSystem.BinaryFileError({ resource: result.target.resource }))
              return { output: result.content, path: result.path }
            }).pipe(
              Effect.map((result) => ({
                output: result.output,
                content: toModelContent(result.path, input.offset, result.output),
                metadata: {
                  truncated: result.output.type === "file" ? false : result.output.truncated,
                  type: result.output.type === "list-page" ? "directory" : "file",
                },
              })),
              Effect.mapError((error) => {
                if (error instanceof ToolFailure) return error
                const message =
                  error instanceof ReadToolFileSystem.BinaryFileError ||
                  error instanceof ReadToolFileSystem.MediaIngestLimitError ||
                  error instanceof ReadToolFileSystem.OffsetOutOfRangeError ||
                  error instanceof ReadToolFileSystem.PathKindError
                    ? error.message
                    : `Unable to read ${input.path}`
                return new ToolFailure({ message, error })
              }),
            )
          },
        }),
      )
      .pipe(Effect.orDie)

    const alternatePath = Effect.fn("ReadTool.alternatePath")(function* (absolute: string) {
      const canonical = (name: string) =>
        name
          .normalize("NFC")
          .replace(/[\u00a0\u202f]/g, " ")
          .replace(/[\u2018\u2019]/g, "'")
      const base = canonical(basename(absolute))
      const matches = (yield* reader.list(AbsolutePath.make(dirname(absolute)))).filter(
        (entry) => entry.type === "file" && canonical(entry.name) === base,
      )
      if (matches.length !== 1) return
      return join(dirname(absolute), matches[0].name)
    })

    const missing = Effect.fn("ReadTool.missing")(function* (input: string, absolute: string) {
      const base = basename(input).toLowerCase()
      const suggestions = yield* fs.readDirectory(dirname(absolute)).pipe(
        Effect.map((entries) =>
          entries
            .filter((entry) => {
              const candidate = entry.toLowerCase()
              return candidate.includes(base) || base.includes(candidate)
            })
            .map((entry) => join(dirname(input), entry))
            .slice(0, 3),
        ),
        Effect.orElseSucceed(() => [] as string[]),
      )
      const message =
        suggestions.length === 0
          ? `File not found: ${input}`
          : `File not found: ${input}\n\nDid you mean one of these?\n${suggestions.join("\n")}`
      return yield* new ToolFailure({ message })
    })
  }),
}

export const toModelContent = (path: string, offset: number | undefined, output: typeof Output.Type) => {
  if (output.type === "file" && output.encoding === "base64")
    return [
      { type: "text", text: output.mime === "application/pdf" ? "PDF read successfully" : "Image read successfully" },
      {
        type: "file",
        uri: `data:${output.mime};base64,${output.content}`,
        mime: output.mime,
        name: path,
      },
    ] as const

  if (output.type === "list-page") {
    const start = offset || 1
    const content = [
      output.entries.length === 0
        ? `Read directory ${path}, 0 entries`
        : `Read directory ${path}, entries ${start}-${start + output.entries.length - 1}`,
    ]
    output.entries.forEach((entry) => content.push(entry.path))
    if (output.truncated && output.next !== undefined)
      content.push(`[Output truncated. Continue reading with offset: ${output.next}]`)
    return content.join("\n")
  }

  const start = output.type === "text-page" ? output.offset : 1
  // Pages already join selected lines; a trailing newline represents a selected blank line.
  const text = output.type === "file" ? output.content.replace(/\n$/, "") : output.content
  const lines = output.content === "" ? [] : text.split("\n")
  const content = [
    lines.length === 0 ? `Read file ${path}, 0 lines` : `Read file ${path}, lines ${start}-${start + lines.length - 1}`,
  ]
  lines.forEach((line, index) => content.push(`${start + index}: ${line}`))
  if (output.type === "text-page" && output.truncated && output.next !== undefined)
    content.push(`[Output truncated. Continue reading with offset: ${output.next}]`)
  return content.join("\n")
}

function paginateText(
  canonicalPath: string,
  rawText: string,
  mime: string,
  offset: number | undefined,
  limit: number | undefined,
) {
  const normalized = rawText.replace(/\r\n/g, "\n")
  const allLines = normalized === "" ? [] : normalized.replace(/\n$/, "").split("\n")
  const startLine = Math.max(1, offset ?? 1)
  if (allLines.length > 0 && startLine > allLines.length) {
    return Effect.fail(new ReadToolFileSystem.OffsetOutOfRangeError({ offset: startLine, lines: allLines.length }))
  }
  const maxLines = Math.min(limit ?? 2000, 2000)
  const selected = allLines
    .slice(startLine - 1, startLine - 1 + maxLines)
    .map((line) => (line.length > 2000 ? `${line.slice(0, 2000)}... (line truncated to 2000 chars)` : line))
  const truncated = startLine - 1 + maxLines < allLines.length
  const page = new ReadToolFileSystem.TextPage({
    type: "text-page",
    content: selected.join("\n"),
    mime,
    offset: PositiveInt.make(startLine),
    truncated,
    ...(truncated ? { next: PositiveInt.make(startLine + maxLines) } : {}),
  })
  return Effect.succeed({ output: page, path: canonicalPath })
}
