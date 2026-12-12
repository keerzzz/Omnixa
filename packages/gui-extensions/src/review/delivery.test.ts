import { describe, expect, test } from "bun:test"
import type {
  SessionMessageAssistant,
  SessionMessageAssistantTool,
  SessionMessageToolStateCompleted,
} from "@omnixa/client/promise"
import { candidateDiffKeys, summarizeEditedFiles, toDiffKey } from "./delivery"

type TestToolSpec = {
  name: string
  status?: "completed" | "running" | "error"
  input?: SessionMessageToolStateCompleted["input"]
  metadata?: SessionMessageToolStateCompleted["metadata"]
}

function toToolPart(tool: TestToolSpec, index: number): SessionMessageAssistantTool {
  const input = tool.input ?? {}

  if (tool.status === "running") {
    return {
      id: `prt_${index}`,
      type: "tool",
      name: tool.name,
      state: { status: "running", input, metadata: tool.metadata ?? {} },
      time: { created: 1, ran: 1 },
    }
  }

  if (tool.status === "error") {
    return {
      id: `prt_${index}`,
      type: "tool",
      name: tool.name,
      state: {
        status: "error",
        input,
        error: { type: "unknown", message: "failed" },
        metadata: tool.metadata,
      },
      time: { created: 1, completed: 2 },
    }
  }

  return {
    id: `prt_${index}`,
    type: "tool",
    name: tool.name,
    state: {
      status: "completed",
      input,
      content: [{ type: "text", text: "ok" }],
      metadata: tool.metadata,
    },
    time: { created: 1, completed: 2 },
  }
}

function assistantWithTools(tools: readonly TestToolSpec[]): SessionMessageAssistant {
  return {
    id: "msg_a1",
    type: "assistant",
    agent: "build",
    model: { providerID: "test", id: "test" },
    time: { created: 1, completed: 2 },
    content: tools.map(toToolPart),
  }
}

describe("summarizeEditedFiles", () => {
  test("returns hasEdits=false when there are no completed edit tools", () => {
    const messages = [
      assistantWithTools([
        { name: "read", input: { path: "README.md" } },
        { name: "edit", status: "error", input: { path: "src/a.ts" } },
        { name: "write", status: "running", input: { path: "src/b.ts" } },
      ]),
    ]

    expect(summarizeEditedFiles(messages, "/repo")).toEqual({ hasEdits: false, files: [] })
  })

  test("canonicalizes dot segments, strips workspace prefix, and deduplicates aliases of the same file", () => {
    const messages = [
      assistantWithTools([
        { name: "write", input: { path: "src/target.ts" } },
        { name: "write", input: { path: "src/../src/target.ts" } },
        { name: "edit", input: { path: "/repo/./src/target.ts" } },
        { name: "write", input: { filePath: "src/app/index.ts" } },
      ]),
    ]

    expect(summarizeEditedFiles(messages, "/repo")).toEqual({
      hasEdits: true,
      files: [
        { path: "src/target.ts", name: "target.ts", dir: "src/" },
        { path: "src/app/index.ts", name: "index.ts", dir: "src/app/" },
      ],
    })
  })

  test("extracts multiple files from apply_patch metadata or raw patchText", () => {
    const fromMeta = assistantWithTools([
      {
        name: "apply_patch",
        metadata: {
          files: [{ relativePath: "packages/core/a.ts" }, { filePath: "/repo/packages/core/b.ts" }],
        },
      },
    ])

    expect(summarizeEditedFiles([fromMeta], "/repo")).toEqual({
      hasEdits: true,
      files: [
        { path: "packages/core/a.ts", name: "a.ts", dir: "packages/core/" },
        { path: "packages/core/b.ts", name: "b.ts", dir: "packages/core/" },
      ],
    })

    const fromPatchText = assistantWithTools([
      {
        name: "apply_patch",
        input: {
          patchText: "*** Begin Patch\n*** Update File: docs/guide.md\n@@\n*** Add File: src/new.ts\n*** End Patch",
        },
      },
    ])

    expect(summarizeEditedFiles([fromPatchText], "/repo")).toEqual({
      hasEdits: true,
      files: [
        { path: "docs/guide.md", name: "guide.md", dir: "docs/" },
        { path: "src/new.ts", name: "new.ts", dir: "src/" },
      ],
    })
  })

  test("falls back cleanly when a completed edit tool has no path field", () => {
    const messages = [assistantWithTools([{ name: "patch", input: {} }])]
    expect(summarizeEditedFiles(messages, "/repo")).toEqual({ hasEdits: true, files: [] })
  })
})

describe("toDiffKey", () => {
  test("maps subfolder session paths to repository worktree keys without guessing by basename", () => {
    expect(
      toDiffKey("src/target.ts", {
        sessionDirectory: "/changes/review/packages/app",
        diffRoot: "/changes/review",
      }),
    ).toBe("packages/app/src/target.ts")
    expect(
      toDiffKey("src/../src/target.ts", {
        sessionDirectory: "/changes/review/packages/app",
        diffRoot: "/changes/review",
      }),
    ).toBe("packages/app/src/target.ts")
    expect(
      toDiffKey("src/target.ts", {
        sessionDirectory: "/changes/review",
        diffRoot: "/changes/review",
      }),
    ).toBe("src/target.ts")
  })
})

describe("candidateDiffKeys", () => {
  test("produces exact root-relative keys for main repo subfolders and nested worktrees", () => {
    expect(
      candidateDiffKeys("src/target.ts", {
        sessionDirectory: "/changes/review/packages/app",
        diffRoots: ["/changes/review/packages/app", "/changes/review"],
      }),
    ).toEqual(["src/target.ts", "packages/app/src/target.ts"])

    expect(
      candidateDiffKeys("src/target.ts", {
        sessionDirectory: "/worktrees/feat/packages/app",
        diffRoots: ["/changes/review", "/worktrees/feat"],
      }),
    ).toEqual(["packages/app/src/target.ts", "src/target.ts"])

    expect(
      candidateDiffKeys("src/target.ts", {
        sessionDirectory: "/changes/review/.worktrees/feat/packages/app",
        diffRoots: ["/changes/review", "/changes/review/.worktrees/feat"],
      }),
    ).toEqual(["packages/app/src/target.ts", ".worktrees/feat/packages/app/src/target.ts", "src/target.ts"])
  })
})
