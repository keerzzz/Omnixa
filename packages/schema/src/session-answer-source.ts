export * as SessionAnswerSource from "./session-answer-source.js"
import { Schema } from "effect"
import { PositiveInt } from "./schema.js"

export const Kind = Schema.Literals(["kb", "notebook"]).annotate({ identifier: "Session.AnswerSource.Kind" })
export type Kind = typeof Kind.Type
/** A list response contains no material. Passage text is returned only for the requested owner. */
export const View = Schema.Union([
  Schema.Struct({ status: Schema.Literal("listed"), kinds: Schema.Array(Kind) }),
  Schema.Struct({ status: Schema.Literal("available"), title: Schema.String, line: PositiveInt, text: Schema.String }),
  Schema.Struct({ status: Schema.Literals(["unavailable", "deleted", "changed"]) }),
]).annotate({ identifier: "Session.AnswerSource.View" })
export type View = typeof View.Type

/** First UTF-16 position of the literal quoted line, or -1. Incidental substrings have no source. */
export function quoteIndex(answer: string, passage: string) {
  const quote = passage.trim()
  if (!quote || passage.includes("\n") || !answer.includes(quote)) return -1
  let offset = 0
  for (const line of answer.split("\n")) {
    const content = line.trim()
    if (content === quote || (content.startsWith(">") && content.slice(1).trimStart() === quote)) {
      return offset + line.lastIndexOf(quote)
    }
    const positions = ['""', "''", "“”", "‘’", "「」", "『』"]
      .map((pair) => line.indexOf(pair[0] + quote + pair[1]))
      .filter((at) => at >= 0)
    if (positions.length) return offset + Math.min(...positions) + 1
    offset += line.length + 1
  }
  return -1
}
