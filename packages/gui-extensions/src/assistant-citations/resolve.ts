import { SessionAnswerSource } from "@omnixa/schema/session-answer-source"
import type { SessionMessageInfo } from "@omnixa/client/promise"

/** Local display candidates only. The Server checks the originating native read and the exact completed input again. */
export function quotedReads(
  messages: readonly SessionMessageInfo[],
  userID: string,
  answerID: string,
  contentIndex: number,
  text: string,
) {
  const end = messages.findIndex((m) => m.id === answerID && m.type === "assistant")
  const answer = messages[end]
  if (answer?.type !== "assistant") return []
  const part = answer.content[contentIndex]
  if (part?.type !== "text" || part.text !== text || !text.trim()) return []
  let start = end - 1
  while (start >= 0 && messages[start].type !== "user" && messages[start].type !== "synthetic") start--
  if (messages[start]?.id !== userID || messages[start].type !== "user") return []
  const matches = messages.slice(start + 1, end).flatMap((message) =>
    message.type === "assistant" && message.origin?.kind === "step"
      ? message.content.flatMap((tool) => {
          if (
            tool.type !== "tool" ||
            tool.name !== "kb_read" ||
            tool.state.status !== "completed" ||
            tool.state.metadata?.answerSource !== true ||
            typeof tool.state.input.id !== "string" ||
            typeof tool.state.input.line !== "number" ||
            tool.state.content.length !== 1
          )
            return []
          const part = tool.state.content[0]
          if (part.type !== "text") return []
          const offset = SessionAnswerSource.quoteIndex(text, part.text)
          return offset < 0
            ? []
            : [
                {
                  readMessageID: message.id,
                  callID: tool.id,
                  quote: part.text.trim(),
                  noteID: tool.state.input.id,
                  line: tool.state.input.line,
                  offset,
                },
              ]
        })
      : [],
  )
  const unique = new Map<string, (typeof matches)[number] | null>()
  for (const read of matches) {
    const previous = unique.get(read.quote)
    if (previous === undefined) unique.set(read.quote, read)
    if (previous && (previous.noteID !== read.noteID || previous.line !== read.line)) unique.set(read.quote, null)
  }
  return [...unique.values()].filter((read) => read !== null).sort((a, b) => a.offset - b.offset)
}
