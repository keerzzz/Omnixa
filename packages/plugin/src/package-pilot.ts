import { realpathSync, statSync } from "node:fs"
import path from "node:path"

// A reviewed artifact is identified by its complete archive, never by a renderer-supplied id or flag.
const reviewedComposer = "5cbce949f8aa2eebf2e45a41836686519fa4cfc53ac3f5fbf4d4d3e3725f112f"
// Exact test-only closure fixture archive for the packaged pilot; revocable and not an ordinary-service
// or production admission.
const reviewedPilotFixture = "6f714e19a1b94caff9f4927070db8aa7cb6ea4543305850d2eb94e76833c4a6e"
const reviewedPilotDigests: ReadonlySet<string> = new Set([reviewedComposer, reviewedPilotFixture])

function parsePilotDigests(env: Readonly<Record<string, string | undefined>>) {
  const requested: string[] = []
  if (env.OMNIXA_PACKAGE_COMPOSER_SHA256 !== undefined) requested.push(env.OMNIXA_PACKAGE_COMPOSER_SHA256.trim())
  if (env.OMNIXA_PACKAGE_PILOT_SHA256 !== undefined) {
    const parts = env.OMNIXA_PACKAGE_PILOT_SHA256.split(",").map((part) => part.trim())
    if (parts.length === 0 || parts.some((part) => !part)) throw new Error("unreviewedPackage")
    requested.push(...parts)
  }
  if (requested.length === 0) return { approvedDigest: undefined, approvedDigests: undefined }
  const unique: string[] = []
  for (const digest of requested) {
    if (!reviewedPilotDigests.has(digest)) throw new Error("unreviewedPackage")
    if (!unique.includes(digest)) unique.push(digest)
  }
  return {
    approvedDigest: unique.length === 1 ? unique[0] : undefined,
    approvedDigests: unique as readonly string[],
  }
}

/** A standalone local pilot has no access to the ordinary service registry or user profile. */
export function packagePilot(env: Readonly<Record<string, string | undefined>>) {
  const root = env.OMNIXA_PACKAGE_PILOT
  if (root === undefined) return undefined
  const directory = (value: string) =>
    path.isAbsolute(value) && realpathSync(value) === value && statSync(value).isDirectory()
  if (!directory(root) || path.parse(root).root === root) throw new Error("invalidPilotRoot")
  const fixed = {
    HOME: "home",
    XDG_CONFIG_HOME: "config",
    XDG_DATA_HOME: "data",
    XDG_STATE_HOME: "state",
    XDG_CACHE_HOME: "cache",
    TMPDIR: "tmp",
  }
  if (
    Object.entries(fixed).some(
      ([name, child]) => env[name] !== path.join(root, child) || !directory(path.join(root, child)),
    )
  )
    throw new Error("unisolatedPilot")
  if (
    [
      "ELECTRON_RENDERER_URL",
      "OMNIXA_MODELS_PATH",
      "OMNIXA_MODELS_URL",
      "OMNIXA_DB",
      "OMNIXA_CONFIG",
      "OMNIXA_CONFIG_DIR",
      "OMNIXA_CONFIG_CONTENT",
      "OMNIXA_PTY_HANDOFF",
      "OMNIXA_PASSWORD",
      "OMNIXA_SERVER_PASSWORD",
      "OMNIXA_SIMULATE",
      "OMNIXA_DESKTOP_CLI_DEV",
      "OMNIXA_TEST_ONBOARDING",
    ].some((name) => env[name] !== undefined)
  )
    throw new Error("conflictingPilotSettings")
  const directories = [path.join(root, "projects/a"), path.join(root, "projects/b")]
  const desktop = path.join(root, "desktop")
  if (![desktop, path.join(root, "session"), ...directories].every(directory)) throw new Error("invalidPilotDirectory")
  const { approvedDigest, approvedDigests } = parsePilotDigests(env)
  return { root, desktop, directories, approvedDigest, approvedDigests }
}
