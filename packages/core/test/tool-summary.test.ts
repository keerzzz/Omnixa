import { describe, expect, it } from "bun:test"
import { DateTime } from "effect"
import { Agent } from "@omnixa/core/agent"
import { Model } from "@omnixa/schema/model"
import { Provider } from "@omnixa/schema/provider"
import { ToolSummary } from "@omnixa/core/session/tool-summary"
import { SessionMessage } from "@omnixa/core/session/message"
import { assistantWithTools, makeToolCallPlain } from "./fixture/tool-summary"

describe("ToolSummary.fromMessages", () => {
  it("returns empty array for empty input", () => {
    expect(ToolSummary.fromMessages([])).toEqual([])
  })

  it("returns empty array when no assistant messages", () => {
    const messages = [
      {
        type: "user",
        id: "u1",
        text: "hello",
        files: [],
        time: { created: Date.now() },
      },
    ] as unknown as SessionMessage.Info[]
    expect(ToolSummary.fromMessages(messages)).toEqual([])
  })

  it("aggregates tools by name and file path", () => {
    const messages = [
      assistantWithTools("build", [
        makeToolCallPlain({ name: "read", input: { path: "src/auth.ts" } }),
        makeToolCallPlain({ name: "read", input: { path: "src/auth.ts" } }),
        makeToolCallPlain({ name: "edit", input: { path: "src/auth.ts" } }),
      ]),
    ]

    const result = ToolSummary.fromMessages(messages)
    expect(result).toHaveLength(1)
    expect(result[0].agent).toBe("build")
    expect(result[0].tools).toHaveLength(2)

    const readEntry = result[0].tools.find((t) => t.tool === "read")
    expect(readEntry).toBeDefined()
    expect(readEntry!.count).toBe(2)
    expect(readEntry!.file).toBe("src/auth.ts")

    const editEntry = result[0].tools.find((t) => t.tool === "edit")
    expect(editEntry).toBeDefined()
    expect(editEntry!.count).toBe(1)
    expect(editEntry!.file).toBe("src/auth.ts")
  })

  it("aggregates tools across multiple assistant messages", () => {
    const messages = [
      assistantWithTools("build", [makeToolCallPlain({ name: "read", input: { path: "src/a.ts" } })]),
      assistantWithTools("build", [makeToolCallPlain({ name: "read", input: { path: "src/b.ts" } })]),
    ]

    const result = ToolSummary.fromMessages(messages)
    expect(result).toHaveLength(2)
    expect(result[0].tools).toHaveLength(1)
    expect(result[1].tools).toHaveLength(1)
  })

  it("treats shell workdir as directory (not edited file) and emits safe command name without argv or env secrets", () => {
    const messages = [
      assistantWithTools("explore", [
        makeToolCallPlain({
          name: "shell",
          input: {
            command: "API_TOKEN=supersecret123 git status --porcelain -- /private/path",
            workdir: "packages/core",
          },
        }),
      ]),
    ]

    const activity = ToolSummary.summarizeActivity(messages)
    expect(activity.files.some((f) => f.path === "packages/core" && f.operations.includes("directory"))).toBe(true)
    expect(activity.files.some((f) => f.operations.includes("read") || f.operations.includes("write"))).toBe(false)
    expect(activity.commands).toHaveLength(1)
    expect(activity.commands[0]?.label).toBe("git")
    expect(JSON.stringify(activity)).not.toContain("supersecret123")
    expect(JSON.stringify(activity)).not.toContain("--porcelain")
  })

  it("deduplicates by (assistantMessageID, toolCallID), bounds output with truncation markers, and aggregates across steps", () => {
    const first = assistantWithTools("worker", [makeToolCallPlain({ name: "read", input: { path: "src/a.ts" } })])
    const second = assistantWithTools("worker", [makeToolCallPlain({ name: "edit", input: { path: "src/b.ts" } })])
    // Give both tool calls the exact same toolCallID across distinct assistant messages: must count BOTH!
    const p1 = first.content[0]
    const p2 = second.content[0]
    if (p1?.type !== "tool" || p2?.type !== "tool") throw new Error("expected tool parts")
    const m1: SessionMessage.Assistant = {
      ...first,
      id: SessionMessage.ID.make("msg_step_1"),
      content: [{ ...p1, id: "call_same" }],
    }
    const m2: SessionMessage.Assistant = {
      ...second,
      id: SessionMessage.ID.make("msg_step_2"),
      content: [{ ...p2, id: "call_same" }],
    }

    const aggregated = ToolSummary.aggregateForSession([m1, m2], { engine: "session", maxEntries: 1 })
    expect(aggregated).toHaveLength(1)
    expect(aggregated[0]?.agent).toBe("worker")
    expect(aggregated[0]?.engine).toBe("session")
    expect(aggregated[0]?.totalCalls).toBe(2)
    expect(aggregated[0]?.tools).toHaveLength(1)
    expect(aggregated[0]?.truncated).toBe(true)
  })

  it("sets status to failed for error tools", () => {
    const messages = [
      assistantWithTools("build", [makeToolCallPlain({ name: "edit", input: { path: "main.ts" }, status: "error" })]),
    ]

    const result = ToolSummary.fromMessages(messages)
    expect(result[0].tools[0].status).toBe("failed")
  })

  it("sets status to running for pending tool", () => {
    const messages = [
      assistantWithTools("build", [makeToolCallPlain({ name: "read", input: { path: "main.ts" }, status: "pending" })]),
    ]

    const result = ToolSummary.fromMessages(messages)
    expect(result[0].tools[0].status).toBe("running")
  })

  it("calculates duration preferring completed - ran and flags includesWait when ran is absent", () => {
    const now = Date.now()
    const withWait = [
      assistantWithTools("build", [
        makeToolCallPlain({ name: "read", input: { path: "main.ts" }, created: now, completed: now + 5000 }),
      ]),
    ]
    const waitResult = ToolSummary.fromMessages(withWait)
    expect(waitResult[0].tools[0].duration).toBe(5000)
    expect(waitResult[0].tools[0].includesWait).toBe(true)

    const withRan = [
      assistantWithTools("build", [
        makeToolCallPlain({
          name: "read",
          input: { path: "main.ts" },
          created: now,
          ran: now + 2000,
          completed: now + 5000,
        }),
      ]),
    ]
    const ranResult = ToolSummary.fromMessages(withRan)
    expect(ranResult[0].tools[0].duration).toBe(3000)
    expect(ranResult[0].tools[0].includesWait).toBeUndefined()
  })

  it("returns empty tools array when assistant has no tool calls", () => {
    const messages = [assistantWithTools("build", [])]
    const result = ToolSummary.fromMessages(messages)
    expect(result).toHaveLength(1)
    expect(result[0].tools).toEqual([])
    expect(result[0].totalDuration).toBe(0)
  })

  it("upgrades status correctly when mixing statuses", () => {
    const messages = [
      assistantWithTools("build", [
        makeToolCallPlain({ name: "read", input: { path: "main.ts" }, status: "completed" }),
        makeToolCallPlain({ name: "read", input: { path: "main.ts" }, status: "error" }),
      ]),
    ]

    const result = ToolSummary.fromMessages(messages)
    const entry = result[0].tools.find((t) => t.tool === "read")
    expect(entry!.status).toBe("failed")
  })

  it("calculates totalDuration across all entry durations", () => {
    const now = Date.now()
    const messages = [
      assistantWithTools("build", [
        makeToolCallPlain({ name: "read", input: { path: "a.ts" }, created: now, completed: now + 2000 }),
        makeToolCallPlain({ name: "edit", input: { path: "b.ts" }, created: now, completed: now + 3000 }),
      ]),
    ]

    const result = ToolSummary.fromMessages(messages)
    // read: 2000ms, edit: 3000ms
    expect(result[0].totalDuration).toBe(5000)
  })

  it("matches real producer metadata for read directory, background/failed shell, and patch move", () => {
    const now = Date.now()
    const messages: SessionMessage.Info[] = [
      SessionMessage.Assistant.make({
        id: SessionMessage.ID.make("msg_real_prod"),
        type: "assistant",
        agent: Agent.ID.make("explore"),
        model: { providerID: Provider.ID.make("test"), id: Model.ID.make("m") },
        content: [
          {
            type: "tool",
            id: "call_dir",
            name: "read",
            state: {
              status: "completed",
              input: { path: "packages/core" },
              content: [{ type: "text", text: "Read directory packages/core, entries 1-2\nsrc\ntest" }],
              metadata: { truncated: false },
            },
            time: { created: DateTime.makeUnsafe(now), completed: DateTime.makeUnsafe(now + 20) },
          },
          {
            type: "tool",
            id: "call_sh_bg",
            name: "shell",
            state: {
              status: "completed",
              input: { command: "bun run dev" },
              content: [{ type: "text", text: "Command moved to the background" }],
              metadata: { status: "running", truncated: false, shellID: "sh_1" },
            },
            time: { created: DateTime.makeUnsafe(now), completed: DateTime.makeUnsafe(now + 5) },
          },
          {
            type: "tool",
            id: "call_sh_fail",
            name: "shell",
            state: {
              status: "completed",
              input: { command: "SECRET=topsecret pytest tests/" },
              content: [{ type: "text", text: "failed" }],
              metadata: { status: "completed", truncated: false, exit: 1 },
            },
            time: { created: DateTime.makeUnsafe(now), completed: DateTime.makeUnsafe(now + 50) },
          },
          {
            type: "tool",
            id: "call_patch_move",
            name: "patch",
            state: {
              status: "completed",
              input: { patchText: "*** Begin Patch\n*** secret body" },
              content: [
                {
                  type: "text",
                  text: "Success. Updated the following files:\nM renamed/new.ts\nD old/source.ts",
                },
              ],
              metadata: {
                files: [{ file: "renamed/new.ts", status: "modified", additions: 1, deletions: 1, patch: "" }],
              },
            },
            time: { created: DateTime.makeUnsafe(now), completed: DateTime.makeUnsafe(now + 15) },
          },
        ],
        time: { created: DateTime.makeUnsafe(now), completed: DateTime.makeUnsafe(now + 100) },
      }),
    ]

    const activity = ToolSummary.summarizeActivity(messages)
    expect(activity.totalCalls).toBe(4)
    expect(activity.completedCalls).toBe(2)
    expect(activity.failedCalls).toBe(1)
    expect(activity.runningCalls).toBe(1)

    const dirFile = activity.files.find((f) => f.path === "packages/core")
    expect(dirFile?.operations).toContain("directory")

    const bgCmd = activity.commands.find((c) => c.label === "bun")
    expect(bgCmd?.status).toBe("attempted")

    const failCmd = activity.commands.find((c) => c.label === "pytest")
    expect(failCmd?.status).toBe("failed")
    expect(JSON.stringify(activity)).not.toContain("topsecret")
    expect(JSON.stringify(activity)).not.toContain("secret body")

    const patchPaths = activity.files.filter((f) => f.operations.includes("patch")).map((f) => f.path)
    expect(patchPaths).toContain("renamed/new.ts")
    expect(patchPaths).toContain("old/source.ts")
  })

  it("does not leak quoted environment variable values containing spaces as command labels", () => {
    expect(ToolSummary.extractSafeCommandName('TOKEN="prefix demo-token" printf probe-ok')).toBe("printf")
    expect(ToolSummary.extractSafeCommandName("FOO='a demo-token' env BAR=\"x y\" /usr/bin/bun test")).toBe("bun")
    expect(ToolSummary.extractSafeCommandName('TOKEN="unterminated demo-token printf ok')).toBe("shell")
    expect(ToolSummary.extractSafeCommandName('env -i TOKEN="a b" printf ok')).toBe("shell")
    expect(ToolSummary.extractSafeCommandName("env 'report.output=reports/daily' printf ready")).toBe("printf")
    expect(ToolSummary.extractSafeCommandName("env 'report.output=reports/daily'")).toBe("shell")
    expect(ToolSummary.extractSafeCommandName("'report.output=reports/daily' printf ready")).toBe("shell")
  })
})
