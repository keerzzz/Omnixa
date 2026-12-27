import { sealPluginHost } from "./plugin-host-seal"

// All imports before the seal belong to the frozen trusted runtime image.
// No package module is evaluated until both the kernel gate and hello exchange have completed.
try {
  sealPluginHost()
  const entry = process.argv[2]
  if (
    !entry?.startsWith("/install/") ||
    entry.includes("\\") ||
    entry.includes("\0") ||
    entry
      .slice("/install/".length)
      .split("/")
      .some((part) => !part || part === "." || part === "..")
  )
    throw new Error("invalid_plugin_entry")
  const { IsolatedChild } = await import("./isolated-child")
  await IsolatedChild.run(entry)
  process.exit(0)
} catch {
  process.exit(78)
}
