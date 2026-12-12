import type { JsonValue, SessionMessageAssistant, SessionMessageToolStateCompleted } from "@omnixa/client/promise"
import { Predicate } from "effect"
import type { MountedSession } from "../sdk"

const PATCH_FILE_RE = /^\*\*\*\s+(?:Add File|Update File|Delete File|Move to):\s*(.+?)\s*$/gm

function isEditTool(name: string) {
  return name === "edit" || name === "write" || name === "patch" || name === "apply_patch"
}

type EditedFileSummary = {
  readonly path: string
  readonly name: string
  readonly dir: string
}

type EditedDeliverySummary = {
  readonly hasEdits: boolean
  readonly files: readonly EditedFileSummary[]
}

function normalizeSlashes(value: string) {
  return value.replaceAll("\\", "/")
}

function isAbsolutePosixOrWindows(value: string) {
  return value.startsWith("/") || /^[A-Za-z]:\//.test(value)
}

function normalizePath(raw: string) {
  const normalized = normalizeSlashes(raw).trim()

  if (!normalized) return ""
  const drive = /^[A-Za-z]:/.exec(normalized)?.[0] ?? ""
  const rest = drive ? normalized.slice(drive.length) : normalized
  const absolute = rest.startsWith("/")
  const segments: string[] = []

  for (const segment of rest.split("/")) {
    if (!segment || segment === ".") continue

    if (segment === "..") {
      if (segments.length > 0 && segments[segments.length - 1] !== "..") {
        segments.pop()
      } else if (!absolute) {
        segments.push("..")
      }

      continue
    }

    segments.push(segment)
  }

  const joined = segments.join("/")

  if (drive) return `${drive}/${joined}`

  if (absolute) return `/${joined}`

  return joined
}

function relativeToRoot(target: string, root: string) {
  const normRoot = normalizePath(root)
  const normTarget = normalizePath(target)

  if (!normRoot || !normTarget) return undefined

  if (normTarget === normRoot) return ""
  const prefix = normRoot.endsWith("/") ? normRoot : `${normRoot}/`

  if (normTarget.startsWith(prefix)) return normTarget.slice(prefix.length)

  return undefined
}

function canonicalLocationPath(rawPath: string, directory?: string) {
  const normalized = normalizeSlashes(rawPath).trim()

  if (!normalized) return ""

  if (!directory) return normalizePath(normalized)
  const normDir = normalizePath(directory)

  const resolved = isAbsolutePosixOrWindows(normalized)
    ? normalizePath(normalized)
    : normalizePath(`${normDir}/${normalized}`)

  const inside = relativeToRoot(resolved, normDir)

  if (inside !== undefined) return inside

  return resolved
}

/** A rendered response and the Location switches after it are in the same cached history suffix. */
export function deliveryPlacement(session: MountedSession, assistantMessageID: string | undefined) {
  const data = session.server.data
  const messages = data.session.message.list(session.id)
  const step = messages.findIndex((message) => message.id === assistantMessageID)

  if (step < 0) return undefined

  const next = messages.find((message, index) => index > step && message.type === "location-switched")
  const moved = next?.type === "location-switched"

  const previous =
    moved && !next.previous
      ? messages.findLast((message, index) => index < step && message.type === "location-switched")
      : undefined

  const placement = moved
    ? (next.previous ?? (previous?.type === "location-switched" ? previous : undefined))
    : data.session.get(session.id)

  // If no recorded placement survived a legacy move, do not interpret its paths at the destination.
  if (moved && !placement) return undefined

  const directory = placement?.location.directory ?? session.directory
  const projectID = placement?.projectID
  const currentProject = session.project
  const mountedProject = !moved || currentProject?.id === projectID ? currentProject : undefined
  const recordedProject = projectID ? data.project.get(projectID) : undefined
  const project = mountedProject ?? recordedProject
  const subpath = placement?.subpath
  const normalized = normalizePath(directory)
  const suffix = subpath && `/${normalizePath(subpath)}`

  // Session.subpath is recorded relative to the actual worktree, including linked worktrees.
  const exactRoot =
    subpath === "" || subpath === "."
      ? normalized
      : suffix && normalized.endsWith(suffix)
        ? normalized.slice(0, -suffix.length) || "/"
        : undefined

  const roots = [
    ...(mountedProject?.worktrees.flatMap((entry) => (entry.strategy ? [entry.directory] : [])) ?? []),
    ...(project?.sandboxes ?? []),
    mountedProject?.worktree,
    recordedProject?.canonical,
  ]

  return { directory, moved, snapshots: project ? project.vcs === "git" : moved, exactRoot, roots }
}

/**
 * Compute exact repository/worktree-relative diff keys for `relativePath` across known ancestor roots.
 * Deepest roots come first so nested Git worktrees take precedence over their parent repo, while still
 * allowing the canonical project root to match when a subfolder was listed as a workspace directory.
 */
export function candidateDiffKeys(
  relativePath: string,
  options: {
    readonly sessionDirectory?: string
    readonly diffRoots: readonly (string | undefined)[]
  },
): string[] {
  const canonical = canonicalLocationPath(relativePath, options.sessionDirectory)

  if (!canonical) return []

  const sessionDirectory = options.sessionDirectory

  if (!sessionDirectory) return [canonical]

  const matchingRoots: string[] = []
  const seenRoots = new Set<string>()

  for (const root of options.diffRoots) {
    if (!root) continue

    if (relativeToRoot(sessionDirectory, root) === undefined) continue
    const normalized = normalizePath(root)

    if (!normalized || seenRoots.has(normalized)) continue
    seenRoots.add(normalized)
    matchingRoots.push(normalized)
  }

  matchingRoots.sort((a, b) => b.length - a.length)

  const keys: string[] = []
  const seenKeys = new Set<string>()

  const push = (value: string) => {
    if (!value || seenKeys.has(value)) return
    seenKeys.add(value)
    keys.push(value)
  }

  for (const diffRoot of matchingRoots) {
    push(toDiffKey(relativePath, { sessionDirectory, diffRoot }))
  }

  push(canonical)

  return keys
}

/**
 * Map a location-relative display path to the diff key root used by the active VCS source
 * (for example, `src/target.ts` in `packages/app` -> `packages/app/src/target.ts` under repo root).
 */
export function toDiffKey(
  relativePath: string,
  options: { readonly sessionDirectory?: string; readonly diffRoot?: string },
) {
  const canonical = canonicalLocationPath(relativePath, options.sessionDirectory)

  if (!canonical || !options.sessionDirectory || !options.diffRoot) return canonical
  const subdir = relativeToRoot(options.sessionDirectory, options.diffRoot)

  if (isAbsolutePosixOrWindows(canonical)) {
    return relativeToRoot(canonical, options.diffRoot) ?? canonical
  }

  if (!subdir) return canonical

  return normalizePath(`${subdir}/${canonical}`)
}

function toSummary(relativePath: string): EditedFileSummary {
  const slash = relativePath.lastIndexOf("/")

  if (slash < 0) return { path: relativePath, name: relativePath, dir: "" }

  return {
    path: relativePath,
    name: relativePath.slice(slash + 1),
    dir: relativePath.slice(0, slash + 1),
  }
}

function extractPathsFromEntry(entry: JsonValue) {
  if (Predicate.isString(entry)) return [entry]

  if (!Predicate.isObject(entry) || Array.isArray(entry)) return []

  const candidates = [entry.relativePath, entry.movePath, entry.filePath, entry.file, entry.path]
  const path = candidates.find((value) => Predicate.isString(value) && value.trim().length > 0)

  return Predicate.isString(path) ? [path] : []
}

function extractToolPaths(state: SessionMessageToolStateCompleted): string[] {
  const files = state.metadata?.files
  const paths = Array.isArray(files) ? files.flatMap(extractPathsFromEntry) : []

  if (paths.length) return paths

  for (const key of ["path", "filePath", "file_path", "target"]) {
    const value = state.input[key]

    if (Predicate.isString(value) && value.trim().length > 0) return [value]
  }

  const patch = state.input.patchText

  return Predicate.isString(patch) ? Array.from(patch.matchAll(PATCH_FILE_RE)).flatMap((match) => match[1] || []) : []
}

export function summarizeEditedFiles(
  messages: readonly SessionMessageAssistant[],
  directory?: string,
): EditedDeliverySummary {
  let hasEdits = false
  const seen = new Set<string>()
  const files: EditedFileSummary[] = []

  for (const message of messages) {
    for (const part of message.content) {
      if (part.type !== "tool" || !isEditTool(part.name) || part.state.status !== "completed") continue
      hasEdits = true
      const rawPaths = extractToolPaths(part.state)

      for (const rawPath of rawPaths) {
        const cleaned = canonicalLocationPath(rawPath, directory)

        if (!cleaned || seen.has(cleaned)) continue
        seen.add(cleaned)
        files.push(toSummary(cleaned))
      }
    }
  }

  return { hasEdits, files }
}
