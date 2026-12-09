import { createMemo, createResource, onCleanup } from "solid-js"
import { uniqueCommandPaletteEntries, type CommandPaletteEntry } from "./palette"

export function createCommandPaletteSearch(props: {
  query: () => string
  items: (query: string) => CommandPaletteEntry[]
  sources: ((query: string, signal: AbortSignal) => Promise<CommandPaletteEntry[]>)[]
}) {
  const query = createMemo(() => props.query().trim())
  const local = createMemo(() => props.items(query()))

  const sources = props.sources.map((load) => {
    let abort: AbortController | undefined
    onCleanup(() => abort?.abort())

    const [result, { refetch }] = createResource(
      query,
      async (query) => {
        abort?.abort()
        const current = new AbortController()
        abort = current

        return load(query, current.signal).then(
          (items) => ({ query, items, failed: false }),
          () => ({ query, items: [], failed: !current.signal.aborted }),
        )
      },
      // Remote searches must not suspend the dialog's local results on first render.
      { initialValue: { query: "", items: [] as CommandPaletteEntry[], failed: false } },
    )

    return { result, refetch }
  })

  return {
    items: createMemo(() =>
      uniqueCommandPaletteEntries([
        ...local(),
        ...sources.flatMap((source) => {
          // Never keep results for an older query selectable while the next one loads.
          const result = source.result.latest

          return result.query === query() ? result.items : []
        }),
      ]),
    ),
    loading: () => sources.some((source) => source.result.loading),
    failed: () => sources.some((source) => source.result.latest.query === query() && source.result.latest.failed),
    retry: () => sources.forEach((source) => void source.refetch()),
  }
}
