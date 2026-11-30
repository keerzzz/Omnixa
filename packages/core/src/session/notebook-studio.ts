import { Notebook } from "@omnixa/schema/notebook"
import { PositiveInt } from "@omnixa/schema/schema"
import { Option, Schema } from "effect"

const text = Schema.Trim.check(Schema.isNonEmpty())
const cardOutput = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.NonEmptyArray(Schema.Struct({ front: text, back: text, passage: PositiveInt }))),
)
const scriptOutput = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.NonEmptyArray(Schema.Struct({ speaker: Notebook.ScriptLine.fields.speaker, text, passage: PositiveInt })),
  ),
)
const savedCards = Schema.decodeUnknownOption(Schema.fromJsonString(Notebook.Flashcards))
const savedScript = Schema.decodeUnknownOption(Schema.fromJsonString(Notebook.AudioScript))

type Body = { content: string; cards?: Notebook.Flashcards; scriptLines?: Notebook.AudioScript }

// Model passage numbers address the actual request, not paragraph ordinals or database IDs.
function anchor<T extends { readonly passage: number }>(
  items: Option.Option<readonly T[]>,
  refs: readonly Notebook.SelectedSegmentRef[],
) {
  if (Option.isNone(items) || items.value.some((item) => item.passage > refs.length)) return undefined
  return items.value.map(({ passage, ...item }) => ({ ...item, segmentID: refs[passage - 1].segmentID }))
}

export function bindStudioOutput(
  format: "flashcards" | "audio_script",
  output: string,
  refs: readonly Notebook.SelectedSegmentRef[],
): Body | undefined {
  if (format === "flashcards") {
    const cards = anchor(cardOutput(output), refs)
    return cards && cardBody(cards)
  }
  const lines = anchor(scriptOutput(output), refs)
  return lines && scriptBody(lines)
}

export function artifactBody(row: { format: Notebook.StudioFormat; content: string }): Body {
  if (row.format === "flashcards") {
    const cards = savedCards(row.content)
    if (Option.isSome(cards)) return cardBody(cards.value)
  }
  if (row.format === "audio_script") {
    const lines = savedScript(row.content)
    if (Option.isSome(lines)) return scriptBody(lines.value)
  }
  return { content: row.content }
}

function cardBody(cards: Notebook.Flashcards) {
  return { cards, content: cards.map((card) => `${card.front}\n\n${card.back}`).join("\n\n---\n\n") }
}

function scriptBody(scriptLines: Notebook.AudioScript) {
  return { scriptLines, content: scriptLines.map((line) => `Speaker ${line.speaker}: ${line.text}`).join("\n\n") }
}

/** A separately promoted note may have been edited. Only the same rendered body establishes lineage. */
export function artifactLineSource(
  row: { format: Notebook.StudioFormat; content: string; citations: readonly Notebook.SelectedSegmentRef[] },
  body: string,
  line: number,
) {
  const saved = artifactBody(row)
  if (saved.content !== body) return undefined
  const blocks =
    saved.cards?.map((card) => ({ id: card.segmentID, text: cardBody([card]).content })) ??
    saved.scriptLines?.map((item) => ({ id: item.segmentID, text: scriptBody([item]).content }))
  // An artifact-wide selection, even a single passage, is not a saved line anchor.
  if (!blocks) return undefined
  let index = line - 1
  for (const block of blocks) {
    const size = block.text.split("\n").length
    if (index < size) return row.citations.find((ref) => ref.segmentID === block.id)
    index -= size + (saved.cards ? 3 : 1)
    if (index < 0) return undefined
  }
  return undefined
}
