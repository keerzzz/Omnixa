import { describe, expect, test } from "bun:test"
import type { ExecutionSourceCatalogEntry, ExecutionSourceSelection } from "@omnixa/client/promise"
import type { ModelSelection } from "@/providers/models/selection"
import {
  describeExecutionSourceUnavailable,
  sameExecutionSource,
  type ExecutionSourceControl,
} from "@/providers/models/execution-source-helpers"
import type { ActiveComposerAdapter, ComposerControls, ComposerSession } from "./adapter"
import { createMemoryComposerState } from "./state"
import { createComposerSubmit } from "./submit"

const emptyModelSelection = {
  ready: Object.assign(() => true, { promise: undefined }),
  current: () => undefined,
  key: () => undefined,
  groups: () => [],
  recent: () => [],
  list: () => [],
  cycle() {},
  set() {},
  visible: () => true,
  setVisibility() {},
  variant: {
    configured: () => undefined,
    selected: () => undefined,
    current: () => undefined,
    list: () => [],
    set() {},
    cycle() {},
  },
} satisfies ModelSelection

function makeCatalogEntry(overrides: Partial<ExecutionSourceCatalogEntry> = {}): ExecutionSourceCatalogEntry {
  return {
    id: "claude-code",
    contributionID: "builtin:claude-code",
    pluginID: "builtin",
    localID: "claude-code",
    name: "Claude Code",
    description: "Claude Code SDK execution source",
    kind: "external",
    enabled: true,
    verifiedProducer: true,
    activationRevision: "rev-1",
    availability: { status: "ready" },
    capabilities: {
      persistentSession: "supported",
      resume: "supported",
      nativeInject: "unsupported",
      inlineHandoff: "supported",
      historyRead: "supported",
      historyPagination: "unverified",
      attachments: { inlineBytes: "supported", serverPath: "supported", remoteUpload: "unsupported" },
      permissions: {
        command: "omnixa_intercept",
        fileWrite: "omnixa_intercept",
        permissionsApproval: "omnixa_intercept",
        userInput: "unsupported",
        mcpElicitation: "unsupported",
        dynamicTool: "unsupported",
      },
      cancel: "supported",
      steer: "unsupported",
      readResult: "supported",
      nativeFork: "unsupported",
      nativeDelete: "unsupported",
      usage: "supported",
    },
    instances: [{ id: "native-default", label: "Native CLI", connection: { mode: "native_default" }, available: true }],
    models: [{ id: "claude-sonnet-4-6", name: "Claude Sonnet 4.6", isDefault: true }],
    ...overrides,
  }
}

function makeExternalControl(selection: ExecutionSourceSelection | undefined): ExecutionSourceControl {
  const entry = makeCatalogEntry()

  return {
    catalog: () => [entry],
    selection: () => selection,
    entry: () => (selection?.source === "claude-code" ? entry : undefined),
    unavailableReason: () =>
      describeExecutionSourceUnavailable(selection, selection?.source === "claude-code" ? entry : undefined),
    ready: () => true,
    loading: () => false,
    select() {},
    setModel() {},
    setConnection() {},
  }
}

describe("Composer execution source submission and availability", () => {
  test("admits external executionSource atomically in session.prompt without built-in switchModel", async () => {
    const state = createMemoryComposerState()
    state.set([{ type: "text", content: "Inspect repository with Claude Code", start: 0, end: 35 }], 35)

    const prompted: Array<Parameters<ComposerSession["data"]["session"]["prompt"]>[0]> = []
    let switchModelCalls = 0
    const selectedSource: ExecutionSourceSelection = {
      source: "claude-code",
      contributionID: "builtin:claude-code",
      connection: { mode: "native_default" },
      model: "claude-sonnet-4-6",
    }

    const session: ComposerSession = {
      id: "ses_ext_1",
      directory: "/repo",
      api: {
        command: async () => {
          throw new Error("unused command")
        },
        shell: async () => {
          throw new Error("unused shell")
        },
        switchAgent: async () => {
          throw new Error("unused switchAgent")
        },
        switchModel: async () => {
          switchModelCalls += 1
          throw new Error("unused switchModel")
        },
        revert: {
          commit: async () => {
            throw new Error("unused revert.commit")
          },
        },
      },
      data: {
        location: { command: { list: () => [] } },
        session: {
          prompt: async (input) => {
            prompted.push(input)
            return {
              id: input.id ?? "msg_ext_1",
              sessionID: input.sessionID,
              time: { created: Date.now() },
              type: "user",
              delivery: input.delivery ?? "steer",
              payload: {
                text: input.text,
                ...(input.executionSource ? { executionSource: input.executionSource } : {}),
              },
            }
          },
          setStatus() {},
        },
      },
      current: () => ({ agent: "build" }),
      admitted: () => false,
    }

    const controls: ComposerControls = {
      agents: {
        available: [{ name: "build", mode: "primary" }],
        options: ["build"],
        current: "build",
        visible: true,
        select() {},
      },
      model: { selection: emptyModelSelection, paid: false, loading: false },
      executionSource: makeExternalControl(selectedSource),
    }

    const adapter: ActiveComposerAdapter = {
      kind: "active-session",
      state,
      ready: () => true,
      controls: () => controls,
      working: () => false,
      session: () => session,
      interrupt: async () => undefined,
      submitted() {},
      setEditor() {},
    }

    const submit = createComposerSubmit({
      adapter,
      mode: () => "normal",
      commands: () => [],
      editor: () => undefined,
      queueScroll() {},
      addToHistory() {},
      removeFromHistory() {},
      resetHistory() {},
      setMode() {},
      closePopover() {},
      notify: {
        missingSelection() {
          throw new Error("Should not reject external selection when built-in model is unset")
        },
        unqueueable() {},
        failed(_kind, error) {
          throw error instanceof Error ? error : new Error(String(error))
        },
      },
      comments: { capture: () => [], clear() {}, restore() {} },
    })

    await submit.submit(new Event("submit"))
    await Promise.resolve()

    expect(switchModelCalls).toBe(0)
    expect(prompted).toHaveLength(1)
    expect(prompted[0]?.executionSource).toEqual(selectedSource)
  })

  test("reports exact unavailable reasons for missing, disabled, and protocol-incompatible sources", () => {
    const selection: ExecutionSourceSelection = { source: "codex", model: "gpt-5" }
    expect(describeExecutionSourceUnavailable(selection, undefined)).toContain("not installed")

    const disabledEntry = makeCatalogEntry({
      id: "codex",
      name: "Codex",
      enabled: false,
      availability: { status: "disabled", reason: "Disabled in settings" },
    })
    expect(describeExecutionSourceUnavailable(selection, disabledEntry)).toContain("disabled")

    const incompatibleEntry = makeCatalogEntry({
      id: "codex",
      name: "Codex",
      enabled: true,
      availability: { status: "protocol_incompatible", reason: "Requires Codex 0.162.1" },
    })
    expect(describeExecutionSourceUnavailable(selection, incompatibleEntry)).toBe("Requires Codex 0.162.1")

    expect(sameExecutionSource({ source: "codex", model: "gpt-5" }, { source: "codex", model: "gpt-5" })).toBe(true)
    expect(sameExecutionSource({ source: "codex", model: "gpt-5" }, { source: "claude-code", model: "sonnet" })).toBe(
      false,
    )
  })
})
