export * as KBTools from "./kb-tools.js"

import path from "path"
import type { Context } from "@omnixa/plugin/effect/plugin"
import { ToolFailure } from "@omnixa/ai"
import { Effect, Schema } from "effect"
import { KBNote } from "@omnixa/schema/kb-note"
import { Global } from "@omnixa/util/global"
import { Location } from "../location.js"
import { Permission } from "../permission.js"
import { KBService } from "../session/kb-service.js"
import { Tool } from "../tool.js"
import { PositiveInt, optional } from "@omnixa/schema/schema"
import { Database } from "../database/database"
import { recordAnswerRead } from "../session/answer-source"

/**
 * Knowledge base tools (Phase D): create/search/read/update/delete/
 * list_dangling. The `.md` file mirror lands in <config>/knowledge-base
 * (global scope) or <directory>/.omnixa/knowledge-base (project scope).
 */

const kbCreateName = "kb_create"
const kbSearchName = "kb_search"
const kbReadName = "kb_read"
const kbUpdateName = "kb_update"
const kbDeleteName = "kb_delete"
const kbListDanglingName = "kb_list_dangling"

const NoteInput = Schema.Struct({
  title: KBNote.Title,
  content: Schema.String,
  scope: KBNote.NoteScope,
  tags: Schema.optional(Schema.Array(Schema.String)),
  aliases: Schema.optional(Schema.Array(Schema.String)),
  format: Schema.optional(KBNote.NoteFormat),
})

export const Plugin = {
  id: "omnixa.tool.kb_tools",
  effect: Effect.fn("KBTools.Plugin")(function* (ctx: Context) {
    const db = (yield* Database.Service).db
    const kb = yield* KBService.Service
    const global = yield* Global.Service
    const location = yield* Location.Service
    const permission = yield* Permission.Service

    const scopeResource = (scope: KBNote.NoteScope) =>
      scope === "global"
        ? path.resolve(global.config, "knowledge-base")
        : path.resolve(location.directory, ".omnixa/knowledge-base")

    const cannotModify = (verb: "update" | "delete") => new ToolFailure({ message: `Unable to ${verb} requested note` })

    // Runtime permission gate (review BLOCKER #1): every tool self-asserts its
    // action so the configured agent ruleset (assistant whitelist / meta write
    // convergence) is enforced per invocation — matching question/webfetch.
    const assertTool = (action: string, resources: readonly string[], context: Tool.Context) =>
      permission
        .assert({
          action,
          resources: [...resources],
          sessionID: context.sessionID,
          agent: context.agent,
          source: { type: "tool" as const, messageID: context.messageID, id: context.id },
        })
        .pipe(Effect.mapError(() => new ToolFailure({ message: `Permission denied: ${action}` })))

    yield* ctx.tool
      .transform((editor) => {
        editor.add({
          name: kbCreateName,
          options: { codemode: false },
          description: `Create a knowledge base note. The note is stored in the knowledge base,
its [[wikilinks]] are indexed, and a matching .md file is written (Obsidian-compatible).
Call this only after the user confirmed the note title and content.

Input:
- title: unique title within the scope ([[links]] match by title)
- content: Markdown body, may contain [[wikilinks]]
- scope: "global" (user-level) or "project" (current project)
- tags (optional): hierarchical tag array (e.g. ["work", "work/project-a"])
- aliases (optional): alternate titles [[aliases]] can link to
- format (optional): note (default) | summary | faq | timeline`,
          input: NoteInput,
          output: Schema.Struct({
            id: Schema.String,
            title: Schema.String,
            scope: KBNote.NoteScope,
            danglingLinks: Schema.Array(Schema.String),
          }),
          execute: (input, context) =>
            assertTool(kbCreateName, [scopeResource(input.scope)], context).pipe(
              Effect.andThen(
                Effect.gen(function* () {
                  const created = yield* kb.create({
                    title: input.title,
                    content: input.content,
                    scope: input.scope,
                    tags: input.tags ?? [],
                    ...(input.aliases ? { aliases: input.aliases } : {}),
                    ...(input.format ? { format: input.format } : {}),
                    baseDir: input.scope === "global" ? global.config : location.directory,
                  })
                  const links = yield* kb.linksFrom(created.id)
                  const danglingLinks = links.filter((l) => l.dangling).map((l) => l.targetTitle)
                  return {
                    output: {
                      id: created.id,
                      title: created.title,
                      scope: created.scope,
                      danglingLinks,
                    },
                    content:
                      danglingLinks.length > 0
                        ? `Note "${created.title}" created. Dangling links: ${danglingLinks.join(", ")}.`
                        : `Note "${created.title}" created.`,
                  }
                }),
              ),
            ),
        })

        editor.add({
          name: kbSearchName,
          options: { codemode: false },
          description: `Search the knowledge base. FTS5 word search for Latin, exact substring
fallback for Chinese phrases.`,
          input: Schema.Struct({
            query: Schema.String,
            scope: Schema.optional(KBNote.NoteScope),
          }),
          output: Schema.Struct({
            results: Schema.Array(
              Schema.Struct({
                id: Schema.String,
                title: Schema.String,
                preview: Schema.String,
              }),
            ),
          }),
          execute: (input, context) =>
            assertTool(kbSearchName, [input.scope ? scopeResource(input.scope) : "*"], context).pipe(
              Effect.andThen(
                Effect.gen(function* () {
                  const notes = yield* kb.search(input.query, { scope: input.scope, limit: 8 })
                  const results = notes.map((note) => ({
                    id: note.id,
                    title: note.title,
                    preview: note.content.slice(0, 200),
                  }))
                  return {
                    output: { results },
                    content:
                      results.length === 0
                        ? "No matching notes in the knowledge base."
                        : results.map((r) => `- ${r.title} (${r.id}): ${r.preview}`).join("\n"),
                  }
                }),
              ),
            ),
        })

        editor.add({
          name: kbReadName,
          options: { codemode: false },
          description: `Read a knowledge base note by its id. Supply a one-based line to read just that line. For a sourced personal answer, put the returned line verbatim on its own line, in quotation marks, or in a Markdown block quote.`,
          input: Schema.Struct({ id: KBNote.NoteID, line: optional(PositiveInt) }),
          output: Schema.Struct({
            title: Schema.String,
            content: Schema.String,
            tags: Schema.Array(Schema.String),
            format: KBNote.NoteFormat,
          }),
          execute: (input, context) =>
            assertTool(kbReadName, ["*"], context).pipe(
              Effect.andThen(
                Effect.gen(function* () {
                  const note = yield* kb.get(input.id)
                  if (!note) return yield* Effect.fail(new ToolFailure({ message: `Note ${input.id} not found` }))
                  if (input.line !== undefined) {
                    const passage = note.content.split("\n")[input.line - 1]
                    if (!passage?.trim()) return yield* new ToolFailure({ message: "No passage at that line" })
                    const recorded = yield* recordAnswerRead(db, note, input.line, passage, context)
                    return {
                      output: { title: note.title, content: passage, tags: note.tags, format: note.format },
                      content: passage,
                      ...(recorded ? { metadata: { answerSource: true } } : {}),
                    }
                  }
                  return {
                    output: { title: note.title, content: note.content, tags: note.tags, format: note.format },
                    content: `# ${note.title}\n\n${note.content}\n\nTags: ${note.tags.join(", ") || "-"}`,
                  }
                }),
              ),
            ),
        })

        editor.add({
          name: kbUpdateName,
          options: { codemode: false },
          description: `Update a knowledge base note (content/title/tags/aliases). Links are re-indexed.`,
          input: Schema.Struct({
            id: KBNote.NoteID,
            title: Schema.optional(KBNote.Title),
            content: Schema.optional(Schema.String),
            tags: Schema.optional(Schema.Array(Schema.String)),
            aliases: Schema.optional(Schema.Array(Schema.String)),
          }),
          output: Schema.Struct({ id: Schema.String, updated: Schema.Boolean }),
          execute: (input, context) =>
            Effect.gen(function* () {
              const meta = yield* kb.getMeta(input.id)
              if (!meta) return yield* cannotModify("update")
              yield* permission
                .assert({
                  action: kbUpdateName,
                  resources: [scopeResource(meta.scope)],
                  sessionID: context.sessionID,
                  agent: context.agent,
                  source: { type: "tool" as const, messageID: context.messageID, id: context.id },
                })
                .pipe(Effect.mapError(() => cannotModify("update")))
              const updated = yield* kb
                .update({
                  id: input.id,
                  ...(input.title !== undefined ? { title: input.title } : {}),
                  ...(input.content !== undefined ? { content: input.content } : {}),
                  ...(input.tags !== undefined ? { tags: input.tags } : {}),
                  ...(input.aliases !== undefined ? { aliases: input.aliases } : {}),
                  baseDir: meta.scope === "global" ? global.config : location.directory,
                })
                .pipe(
                  Effect.mapError(
                    () =>
                      new ToolFailure({
                        message: "The Markdown file changed. Reload the knowledge base before editing.",
                      }),
                  ),
                )
              if (!updated) return yield* cannotModify("update")
              return {
                output: { id: input.id, updated: true },
                content: `Note ${input.id} updated.`,
              }
            }),
        })

        editor.add({
          name: kbDeleteName,
          options: { codemode: false },
          description: `Delete a knowledge base note. Its outgoing links are removed; incoming
links pointing at it become dangling.`,
          input: Schema.Struct({ id: KBNote.NoteID }),
          output: Schema.Struct({ id: Schema.String, deleted: Schema.Boolean }),
          execute: (input, context) =>
            Effect.gen(function* () {
              const meta = yield* kb.getMeta(input.id)
              if (!meta) return yield* cannotModify("delete")
              yield* permission
                .assert({
                  action: kbDeleteName,
                  resources: [scopeResource(meta.scope)],
                  sessionID: context.sessionID,
                  agent: context.agent,
                  source: { type: "tool" as const, messageID: context.messageID, id: context.id },
                })
                .pipe(Effect.mapError(() => cannotModify("delete")))
              yield* kb
                .remove({
                  id: meta.id,
                  baseDir: meta.scope === "global" ? global.config : location.directory,
                })
                .pipe(
                  Effect.mapError(
                    () =>
                      new ToolFailure({
                        message: "The Markdown file changed. Reload the knowledge base before deleting.",
                      }),
                  ),
                )
              return { output: { id: input.id, deleted: true }, content: `Note ${input.id} deleted.` }
            }),
        })

        editor.add({
          name: kbListDanglingName,
          options: { codemode: false },
          description: `List dangling wikilinks: [[titles]] that reference notes which do not exist yet.`,
          input: Schema.Struct({}),
          output: Schema.Struct({
            dangling: Schema.Array(Schema.Struct({ sourceTitle: Schema.String, targetTitle: Schema.String })),
          }),
          execute: (_input, context) =>
            assertTool(kbListDanglingName, ["*"], context).pipe(
              Effect.andThen(
                Effect.gen(function* () {
                  const dangling = yield* kb.listDangling()
                  const rows = dangling.map((d) => ({ sourceTitle: d.sourceTitle, targetTitle: d.targetTitle }))
                  return {
                    output: { dangling: rows },
                    content:
                      rows.length === 0
                        ? "No dangling links."
                        : rows.map((d) => `- ${d.sourceTitle} → [[${d.targetTitle}]]`).join("\n"),
                  }
                }),
              ),
            ),
        })
      })
      .pipe(Effect.orDie)
  }),
}
