export * as ToolSummary from "./tool-summary"

import { DateTime, Schema } from "effect"
import { SessionDiagnostics } from "@omnixa/schema/session-diagnostics"
import { SessionMessage } from "./message"

const DEFAULT_MAX_ENTRIES = 40
const DEFAULT_MAX_FILES = 20
const DEFAULT_MAX_COMMANDS = 20
const DEFAULT_MAX_TOOLS = 20

export class Entry extends Schema.Class<Entry>("ToolSummary.Entry")({
  tool: Schema.String,
  file: Schema.String.pipe(Schema.optional),
  count: Schema.Int,
  duration: Schema.Int.pipe(Schema.optional),
  status: Schema.String,
  kind: Schema.Literals(["read", "write", "edit", "patch", "directory", "command", "tool"]).pipe(Schema.optional),
  command: Schema.String.pipe(Schema.optional),
  directory: Schema.String.pipe(Schema.optional),
  includesWait: Schema.Boolean.pipe(Schema.optional),
}) {}

export class Summary extends Schema.Class<Summary>("ToolSummary.Summary")({
  agent: Schema.String,
  engine: Schema.String,
  tools: Schema.Array(Entry),
  totalDuration: Schema.Int,
  totalTokens: Schema.Int.pipe(Schema.optional),
  totalCalls: Schema.Int.pipe(Schema.optional),
  truncated: Schema.Boolean.pipe(Schema.optional),
  activity: SessionDiagnostics.ActivitySummary.pipe(Schema.optional),
}) {}

function toMillis(value: DateTime.DateTime | number): number {
  if (typeof value === "number") return value
  return DateTime.toEpochMillis(value)
}

function getDuration(tool: {
  readonly time: {
    readonly created: DateTime.DateTime | number
    readonly ran?: DateTime.DateTime | number
    readonly completed?: DateTime.DateTime | number
  }
}): { readonly ms: number; readonly includesWait: boolean } | undefined {
  if (tool.time.completed === undefined) return undefined
  const end = toMillis(tool.time.completed)
  if (tool.time.ran !== undefined) {
    const start = toMillis(tool.time.ran)
    if (end >= start) return { ms: end - start, includesWait: false }
  }
  const created = toMillis(tool.time.created)
  if (end >= created) return { ms: end - created, includesWait: true }
  return undefined
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const SAFE_CMD_TOKEN = /^[a-zA-Z0-9._-]+$/
const ENV_ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/
const ENV_OPERAND_ASSIGN = /^[^/\s=][^=\s]*=/
const SHELL_SEPARATORS = new Set(["|", "&", ";", "<", ">", "(", ")", "\n", "\r"])
const WRAPPER_COMMANDS = new Set(["env", "command", "nohup"])

/**
 * Quote-aware tokenization of the leading simple-command prefix (stops at the first unquoted shell separator).
 * Returns `undefined` when quoting or expansion syntax is ambiguous so callers fall back to `"shell"`.
 */
function tokenizeLeadingCommand(raw: string): Array<{ readonly text: string; readonly quoted: boolean }> | undefined {
  const tokens: Array<{ readonly text: string; readonly quoted: boolean }> = []
  let current = ""
  let hasToken = false
  let quoted = false
  let quote: "'" | '"' | undefined

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]
    if (ch === undefined) break
    if (quote !== undefined) {
      if (quote === '"' && ch === "\\") {
        const next = raw[i + 1]
        if (next === undefined) return undefined
        current += next
        i += 1
        continue
      }
      if (ch === quote) {
        quote = undefined
        continue
      }
      current += ch
      continue
    }

    if (SHELL_SEPARATORS.has(ch)) break
    if (ch === "$" || ch === "`") return undefined

    if (ch === " " || ch === "\t") {
      if (hasToken) {
        tokens.push({ text: current, quoted })
        current = ""
        hasToken = false
        quoted = false
      }
      continue
    }

    if (ch === "'" || ch === '"') {
      quote = ch
      hasToken = true
      quoted = true
      continue
    }

    if (ch === "\\") {
      const next = raw[i + 1]
      if (next === undefined) return undefined
      current += next
      hasToken = true
      i += 1
      continue
    }

    current += ch
    hasToken = true
  }

  // Unterminated quote -> ambiguous command prefix; never guess from partial values.
  if (quote !== undefined) return undefined
  if (hasToken) tokens.push({ text: current, quoted })
  return tokens
}

/**
 * Extracts only a safe display command label (leading executable basename) without argv,
 * environment variables, raw command strings, pipelines, or secrets.
 */
export function extractSafeCommandName(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return "shell"
  const tokens = tokenizeLeadingCommand(trimmed)
  if (!tokens || tokens.length === 0) return "shell"

  let index = 0
  let afterEnv = false
  while (index < tokens.length) {
    const tok = tokens[index]
    if (!tok) break
    if (ENV_ASSIGN.test(tok.text) || (afterEnv && ENV_OPERAND_ASSIGN.test(tok.text))) {
      index += 1
      continue
    }
    if (!tok.quoted && WRAPPER_COMMANDS.has(tok.text)) {
      afterEnv = tok.text === "env"
      index += 1
      // Wrapper options (e.g. `env -i` / `env -u VAR` / `command -v`) may consume operands; do not guess.
      const next = tokens[index]
      if (next && next.text.startsWith("-")) return "shell"
      continue
    }
    break
  }

  const candidate = tokens[index]
  if (!candidate || candidate.text.startsWith("-") || candidate.text.includes("=")) return "shell"
  const base = candidate.text.split("/").at(-1)?.split("\\").at(-1) ?? ""
  if (!base || !SAFE_CMD_TOKEN.test(base) || base.length > 40) return "shell"
  return base
}

type ToolActivity = {
  readonly kind: "read" | "write" | "edit" | "patch" | "directory" | "command" | "tool"
  readonly files: ReadonlyArray<{ readonly path: string; readonly op: SessionDiagnostics.ActivityFileOperation }>
  readonly command?: string
  readonly directory?: string
}

function firstTextContent(tool: SessionMessage.AssistantTool): string | undefined {
  if (tool.state.status !== "completed" && tool.state.status !== "error") return undefined
  const first = tool.state.content?.[0]
  return first?.type === "text" ? first.text : undefined
}

function classifyTool(tool: SessionMessage.AssistantTool): ToolActivity {
  const input = isRecord(tool.state.input) ? tool.state.input : undefined
  const metadata = "metadata" in tool.state && isRecord(tool.state.metadata) ? tool.state.metadata : undefined
  const name = tool.name.toLowerCase()

  if (name === "read") {
    const path = typeof input?.["path"] === "string" ? input["path"] : undefined
    const text = firstTextContent(tool)
    const isDir = metadata?.["type"] === "directory" || (text !== undefined && text.startsWith("Read directory "))
    return {
      kind: isDir ? "directory" : "read",
      files: path ? [{ path, op: isDir ? "directory" : "read" }] : [],
      ...(isDir && path ? { directory: path } : {}),
    }
  }

  if (name === "edit") {
    const files: Array<{ readonly path: string; readonly op: SessionDiagnostics.ActivityFileOperation }> = []
    if (Array.isArray(metadata?.["files"])) {
      for (const item of metadata["files"]) {
        if (isRecord(item) && typeof item["path"] === "string") files.push({ path: item["path"], op: "edit" })
        else if (isRecord(item) && typeof item["file"] === "string") files.push({ path: item["file"], op: "edit" })
      }
    }
    if (files.length === 0 && typeof input?.["path"] === "string") {
      files.push({ path: input["path"], op: "edit" })
    }
    return { kind: "edit", files }
  }

  if (name === "write") {
    const path =
      typeof metadata?.["resource"] === "string"
        ? metadata["resource"]
        : typeof input?.["path"] === "string"
          ? input["path"]
          : undefined
    return { kind: "write", files: path ? [{ path, op: "write" }] : [] }
  }

  if (name === "patch") {
    // Never inspect or leak raw `patchText` body; only trust structured result metadata / applied summary header.
    const seenPaths = new Set<string>()
    const files: Array<{ readonly path: string; readonly op: SessionDiagnostics.ActivityFileOperation }> = []
    const addPath = (value: string) => {
      if (!value || seenPaths.has(value)) return
      seenPaths.add(value)
      files.push({ path: value, op: "patch" })
    }
    if (Array.isArray(metadata?.["applied"])) {
      for (const item of metadata["applied"]) {
        if (isRecord(item) && typeof item["resource"] === "string") addPath(item["resource"])
      }
    }
    if (Array.isArray(metadata?.["files"])) {
      for (const item of metadata["files"]) {
        if (isRecord(item) && typeof item["file"] === "string") addPath(item["file"])
      }
    }
    // Fallback for historical patch rows whose metadata omitted `applied` (captures move source + destination).
    const text = firstTextContent(tool)
    if (text?.startsWith("Success. Updated the following files:\n")) {
      for (const line of text.split("\n").slice(1)) {
        const match = /^[AMD]\s+(.+)$/.exec(line.trim())
        if (match?.[1]) addPath(match[1])
      }
    }
    return { kind: "patch", files }
  }

  if (name === "shell" || name === "bash") {
    const workdir = typeof input?.["workdir"] === "string" && input["workdir"].trim() ? input["workdir"] : undefined
    const command = typeof input?.["command"] === "string" ? extractSafeCommandName(input["command"]) : "shell"
    return {
      kind: "command",
      files: workdir ? [{ path: workdir, op: "directory" }] : [],
      command,
      ...(workdir ? { directory: workdir } : {}),
    }
  }

  const path = typeof input?.["path"] === "string" ? input["path"] : undefined
  const workdir = typeof input?.["workdir"] === "string" ? input["workdir"] : undefined
  return {
    kind: path ? "tool" : workdir ? "directory" : "tool",
    files: workdir ? [{ path: workdir, op: "directory" }] : [],
    ...(workdir ? { directory: workdir } : {}),
  }
}

function resolveToolActivityStatus(tool: SessionMessage.AssistantTool): SessionDiagnostics.ActivityStatus {
  const status = tool.state.status
  if (status === "error") return "failed"
  if (status !== "completed") return "attempted"
  const name = tool.name.toLowerCase()
  if (name === "shell" || name === "bash") {
    const metadata = isRecord(tool.state.metadata) ? tool.state.metadata : undefined
    if (metadata?.["status"] === "running") return "attempted"
    if (metadata?.["timeout"] === true) return "failed"
    if (typeof metadata?.["signal"] === "string" && metadata["signal"].length > 0) return "failed"
    if (typeof metadata?.["exit"] === "number" && metadata["exit"] !== 0) return "failed"
  }
  return "completed"
}

const mergeStatus = (
  left: SessionDiagnostics.ActivityStatus,
  right: SessionDiagnostics.ActivityStatus,
): SessionDiagnostics.ActivityStatus => {
  if (left === "failed" || right === "failed") return "failed"
  if (left === "completed" || right === "completed") return "completed"
  return "attempted"
}

const mapLegacyStatus = (tool: SessionMessage.AssistantTool): string => {
  const resolved = resolveToolActivityStatus(tool)
  if (resolved === "failed") return "failed"
  if (resolved === "completed") return "completed"
  return "running"
}

export interface ActivityAccumulator {
  readonly add: (msg: SessionMessage.Info) => void
  readonly hasData: () => boolean
  readonly finish: () => SessionDiagnostics.ActivitySummary
}

/**
 * Stateful streaming accumulator for recorded tool/file/command activity.
 * Feeds messages batch-by-batch without retaining full SessionMessage arrays in memory.
 */
export function createActivityAccumulator(options?: {
  readonly maxFiles?: number
  readonly maxCommands?: number
  readonly maxTools?: number
}): ActivityAccumulator {
  const maxFiles = options?.maxFiles ?? DEFAULT_MAX_FILES
  const maxCommands = options?.maxCommands ?? DEFAULT_MAX_COMMANDS
  const maxTools = options?.maxTools ?? DEFAULT_MAX_TOOLS

  const seenCallKeys = new Set<string>()
  const fileMap = new Map<
    string,
    { ops: Set<SessionDiagnostics.ActivityFileOperation>; status: SessionDiagnostics.ActivityStatus; count: number }
  >()
  const commandMap = new Map<
    string,
    { status: SessionDiagnostics.ActivityStatus; count: number; durationMs: number; includesWait: boolean }
  >()
  const toolMap = new Map<
    string,
    { count: number; completed: number; failed: number; running: number; durationMs: number; includesWait: boolean }
  >()

  let seenOwnAssistant = false
  let totalCalls = 0
  let completedCalls = 0
  let failedCalls = 0
  let runningCalls = 0
  let totalDurationMs = 0
  let durationIncludesWait = false

  const add = (msg: SessionMessage.Info) => {
    if (msg.type !== "assistant" || msg.origin?.kind === "historical") return
    seenOwnAssistant = true
    for (const part of msg.content) {
      if (part.type !== "tool") continue
      const callKey = `${msg.id}\0${part.id}`
      if (seenCallKeys.has(callKey)) continue
      seenCallKeys.add(callKey)

      totalCalls += 1
      const status = resolveToolActivityStatus(part)
      if (status === "completed") completedCalls += 1
      else if (status === "failed") failedCalls += 1
      else runningCalls += 1

      const dur = getDuration(part)
      if (dur) {
        totalDurationMs += dur.ms
        if (dur.includesWait) durationIncludesWait = true
      }

      const existingTool = toolMap.get(part.name) ?? {
        count: 0,
        completed: 0,
        failed: 0,
        running: 0,
        durationMs: 0,
        includesWait: false,
      }
      existingTool.count += 1
      if (status === "completed") existingTool.completed += 1
      else if (status === "failed") existingTool.failed += 1
      else existingTool.running += 1
      if (dur) {
        existingTool.durationMs += dur.ms
        if (dur.includesWait) existingTool.includesWait = true
      }
      toolMap.set(part.name, existingTool)

      const classified = classifyTool(part)
      for (const file of classified.files) {
        const entry = fileMap.get(file.path) ?? { ops: new Set(), status, count: 0 }
        entry.ops.add(file.op)
        entry.status = mergeStatus(entry.status, status)
        entry.count += 1
        fileMap.set(file.path, entry)
      }

      if (classified.command) {
        const entry = commandMap.get(classified.command) ?? { status, count: 0, durationMs: 0, includesWait: false }
        entry.status = mergeStatus(entry.status, status)
        entry.count += 1
        if (dur) {
          entry.durationMs += dur.ms
          if (dur.includesWait) entry.includesWait = true
        }
        commandMap.set(classified.command, entry)
      }
    }
  }

  const finish = () => {
    const allFiles = Array.from(
      fileMap.entries(),
      ([path, item]) =>
        new SessionDiagnostics.ActivityFile({
          path,
          operations: Array.from(item.ops),
          status: item.status,
          count: item.count,
        }),
    ).toSorted((a, b) => b.count - a.count || a.path.localeCompare(b.path))

    const allCommands = Array.from(
      commandMap.entries(),
      ([label, item]) =>
        new SessionDiagnostics.ActivityCommand({
          label,
          status: item.status,
          count: item.count,
          ...(item.durationMs > 0 ? { durationMs: item.durationMs } : {}),
          ...(item.includesWait ? { includesWait: true } : {}),
        }),
    ).toSorted((a, b) => b.count - a.count || a.label.localeCompare(b.label))

    const allTools = Array.from(
      toolMap.entries(),
      ([tool, item]) =>
        new SessionDiagnostics.ActivityTool({
          tool,
          count: item.count,
          completed: item.completed,
          failed: item.failed,
          running: item.running,
          ...(item.durationMs > 0 ? { durationMs: item.durationMs } : {}),
          ...(item.includesWait ? { includesWait: true } : {}),
        }),
    ).toSorted((a, b) => b.count - a.count || a.tool.localeCompare(b.tool))

    return new SessionDiagnostics.ActivitySummary({
      totalCalls,
      completedCalls,
      failedCalls,
      runningCalls,
      totalDurationMs,
      ...(durationIncludesWait ? { durationIncludesWait: true } : {}),
      files: allFiles.slice(0, maxFiles),
      ...(allFiles.length > maxFiles ? { filesTruncated: true } : {}),
      commands: allCommands.slice(0, maxCommands),
      ...(allCommands.length > maxCommands ? { commandsTruncated: true } : {}),
      tools: allTools.slice(0, maxTools),
      ...(allTools.length > maxTools ? { toolsTruncated: true } : {}),
    })
  }

  return { add, hasData: () => seenOwnAssistant, finish }
}

/**
 * Aggregates recorded tool/file/command activity across messages with deduplication by `(assistantMessageID, toolCallID)`.
 * Never leaks raw shell argv, environment variables, patch bodies, or tool output.
 */
export function summarizeActivity(
  messages: readonly SessionMessage.Info[],
  options?: { readonly maxFiles?: number; readonly maxCommands?: number; readonly maxTools?: number },
): SessionDiagnostics.ActivitySummary {
  const accumulator = createActivityAccumulator(options)
  for (const msg of messages) accumulator.add(msg)
  return accumulator.finish()
}

export interface SessionAggregator {
  readonly add: (msg: SessionMessage.Info) => void
  readonly finish: () => Summary[]
}

/**
 * Streaming per-agent session tool aggregator; feeds decoded rows per SQL batch without retaining raw messages.
 */
export function createSessionAggregator(options?: {
  readonly engine?: string
  readonly maxEntries?: number
}): SessionAggregator {
  const engine = options?.engine ?? "subagent"
  const maxEntries = options?.maxEntries ?? DEFAULT_MAX_ENTRIES
  const byAgent = new Map<
    string,
    {
      seen: Set<string>
      groups: Map<
        string,
        {
          tool: string
          file?: string
          command?: string
          directory?: string
          kind: Entry["kind"]
          count: number
          duration: number
          includesWait: boolean
          status: string
        }
      >
      totalCalls: number
      totalDuration: number
      activity: ActivityAccumulator
    }
  >()

  const add = (msg: SessionMessage.Info) => {
    if (msg.type !== "assistant" || msg.origin?.kind === "historical") return
    const state = byAgent.get(msg.agent) ?? {
      seen: new Set<string>(),
      groups: new Map(),
      totalCalls: 0,
      totalDuration: 0,
      activity: createActivityAccumulator(),
    }
    byAgent.set(msg.agent, state)
    state.activity.add(msg)

    for (const part of msg.content) {
      if (part.type !== "tool") continue
      const callKey = `${msg.id}\0${part.id}`
      if (state.seen.has(callKey)) continue
      state.seen.add(callKey)

      state.totalCalls += 1
      const classified = classifyTool(part)
      const file = classified.files.find((f) => f.op !== "directory")?.path
      const directory = classified.directory ?? classified.files.find((f) => f.op === "directory")?.path
      const command = classified.command
      const key = `${part.name}|${classified.kind}|${file ?? ""}|${command ?? ""}|${directory ?? ""}`
      const dur = getDuration(part)
      if (dur) state.totalDuration += dur.ms
      const status = mapLegacyStatus(part)

      const existing = state.groups.get(key)
      if (existing) {
        existing.count += 1
        existing.duration += dur?.ms ?? 0
        if (dur?.includesWait) existing.includesWait = true
        if (status === "failed") existing.status = "failed"
        else if (status === "completed" && existing.status !== "failed") existing.status = "completed"
      } else {
        state.groups.set(key, {
          tool: part.name,
          file,
          command,
          directory,
          kind: classified.kind,
          count: 1,
          duration: dur?.ms ?? 0,
          includesWait: dur?.includesWait ?? false,
          status,
        })
      }
    }
  }

  const finish = () =>
    Array.from(byAgent.entries(), ([agent, state]) => {
      const allEntries = Array.from(state.groups.values())
        .toSorted((a, b) => b.count - a.count || a.tool.localeCompare(b.tool))
        .map((g) =>
          Entry.make({
            tool: g.tool,
            ...(g.file === undefined ? {} : { file: g.file }),
            count: g.count,
            ...(g.duration > 0 ? { duration: g.duration } : {}),
            status: g.status,
            ...(g.kind === undefined ? {} : { kind: g.kind }),
            ...(g.command === undefined ? {} : { command: g.command }),
            ...(g.directory === undefined ? {} : { directory: g.directory }),
            ...(g.includesWait ? { includesWait: true } : {}),
          }),
        )

      const truncated = allEntries.length > maxEntries
      return Summary.make({
        agent,
        engine,
        tools: allEntries.slice(0, maxEntries),
        totalDuration: state.totalDuration,
        totalCalls: state.totalCalls,
        ...(truncated ? { truncated: true } : {}),
        activity: state.activity.finish(),
      })
    })

  return { add, finish }
}

/**
 * Aggregates tool calls by actual `(agent, engine)` into bounded summaries suitable for network transport.
 */
export function aggregateForSession(
  messages: readonly SessionMessage.Info[],
  options?: { readonly engine?: string; readonly maxEntries?: number },
): Summary[] {
  const aggregator = createSessionAggregator(options)
  for (const msg of messages) aggregator.add(msg)
  return aggregator.finish()
}

/**
 * Extract per-assistant tool summaries from session messages (retained for direct pure callers).
 */
export function fromMessages(messages: SessionMessage.Info[]): Summary[] {
  const assistantMessages = messages.filter((m): m is SessionMessage.Assistant => m.type === "assistant")
  if (assistantMessages.length === 0) return []

  return assistantMessages.map((msg) => {
    const tools = msg.content.filter((c): c is SessionMessage.AssistantTool => c.type === "tool")
    if (tools.length === 0) {
      return Summary.make({
        agent: msg.agent,
        engine: "subagent",
        tools: [],
        totalDuration: 0,
      })
    }

    const groups = new Map<
      string,
      {
        tool: string
        file?: string
        command?: string
        directory?: string
        kind: Entry["kind"]
        count: number
        duration: number
        includesWait: boolean
        status: string
      }
    >()
    for (const tool of tools) {
      const classified = classifyTool(tool)
      const file = classified.files.find((f) => f.op !== "directory")?.path
      const directory = classified.directory ?? classified.files.find((f) => f.op === "directory")?.path
      const key = `${tool.name}|${file ?? ""}|${classified.command ?? ""}|${directory ?? ""}`
      const existing = groups.get(key)
      const dur = getDuration(tool)
      const status = mapLegacyStatus(tool)

      if (existing) {
        existing.count += 1
        existing.duration += dur?.ms ?? 0
        if (dur?.includesWait) existing.includesWait = true
        if (status === "failed") existing.status = "failed"
        else if (status === "completed" && existing.status !== "failed") existing.status = "completed"
      } else {
        groups.set(key, {
          tool: tool.name,
          file,
          command: classified.command,
          directory,
          kind: classified.kind,
          count: 1,
          duration: dur?.ms ?? 0,
          includesWait: dur?.includesWait ?? false,
          status,
        })
      }
    }

    const entries = Array.from(groups.values()).map((g) =>
      Entry.make({
        tool: g.tool,
        ...(g.file === undefined ? {} : { file: g.file }),
        count: g.count,
        ...(g.duration > 0 ? { duration: g.duration } : {}),
        status: g.status,
        ...(g.kind === undefined ? {} : { kind: g.kind }),
        ...(g.command === undefined ? {} : { command: g.command }),
        ...(g.directory === undefined ? {} : { directory: g.directory }),
        ...(g.includesWait ? { includesWait: true } : {}),
      }),
    )

    const totalDuration = entries.reduce((acc, e) => acc + (e.duration ?? 0), 0)

    return Summary.make({
      agent: msg.agent,
      engine: "subagent",
      tools: entries,
      totalDuration,
    })
  })
}
