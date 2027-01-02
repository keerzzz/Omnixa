import type { Definition } from "../../gui-extensions/src/sdk"

// Vite scans glob imports as JavaScript before Solid compiles JSX.
const definitions = import.meta.glob<Definition>(
  ["../../gui-extensions/src/*/index.ts", "!../../gui-extensions/src/sdk/index.ts"],
  { import: "default" },
)
const styles = import.meta.glob<string>("../../gui-extensions/src/*/*.css", {
  query: "?inline",
  import: "default",
})

// Storybook runs loaders before its synchronous decorators. Avoid loading other extensions for each new iframe.
export async function loadExtensionStory(file: unknown) {
  if (typeof file !== "string") return undefined

  const id = file.match(/gui-extensions\/src\/([^/]+)\//)?.[1]
  const load = id && definitions[`../../gui-extensions/src/${id}/index.ts`]

  if (!load) return undefined
  const definition = await load()
  const sheets = await Promise.all(
    Object.entries(styles)
      .filter(([file]) => file.startsWith(`../../gui-extensions/src/${definition.id}/`))
      .map(([, read]) => read()),
  )

  return { definition, sheets }
}
