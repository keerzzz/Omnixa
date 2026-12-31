import type { Definition } from "../../gui-extensions/src/sdk"

// Vite scans glob imports as JavaScript before Solid compiles JSX.
export const definitions = import.meta.glob<Definition>(
  ["../../gui-extensions/src/*/index.ts", "!../../gui-extensions/src/sdk/index.ts"],
  { eager: true, import: "default" },
)
export const styles = import.meta.glob<string>("../../gui-extensions/src/*/*.css", {
  eager: true,
  query: "?inline",
  import: "default",
})
