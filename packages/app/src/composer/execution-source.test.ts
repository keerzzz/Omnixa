import { describe, expect, mock, test } from "bun:test"
import { fileURLToPath } from "node:url"
import type { ExecutionSourceCatalogEntry, ExecutionSourceSelection } from "@omnixa/client/promise"
import type { ModelSelection } from "@/providers/models/selection"
import {
  canAcceptCustomExecutionSourceModel,
  describeExecutionSourceUnavailable,
  executionSourceSupportedEfforts,
  executionSourceUnsupportedEffort,
  formatExecutionSourceTriggerLabel,
  resolveActiveExecutionSourceConnection,
  sameExecutionSource,
  validateCustomExecutionSourceModel,
  type ExecutionSourceControl,
} from "@/providers/models/execution-source-helpers"
import type { ActiveComposerAdapter, ComposerControls, ComposerSession } from "./adapter"
import { createMemoryComposerState } from "./state"
import { createComposerSubmit, ExecutionSourceProtectionError } from "./submit"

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
    expect(
      sameExecutionSource(
        { source: "codex", model: "gpt-5", options: { effort: "high" } },
        { source: "codex", model: "gpt-5", options: { effort: "low" } },
      ),
    ).toBe(false)
    expect(sameExecutionSource({ source: "codex", model: "gpt-5" }, { source: "claude-code", model: "sonnet" })).toBe(
      false,
    )
  })

  test("submits options.effort atomically, clones selection to freeze queued drafts, and validates custom model IDs", async () => {
    const state = createMemoryComposerState()
    state.set([{ type: "text", content: "Run with max effort", start: 0, end: 19 }], 19)

    const prompted: Array<Parameters<ComposerSession["data"]["session"]["prompt"]>[0]> = []
    const liveSelection: ExecutionSourceSelection = {
      source: "claude-code",
      contributionID: "builtin:claude-code",
      connection: { mode: "native_default" },
      model: "claude-opus-4-6",
      options: { effort: "max" },
    }

    const session: ComposerSession = {
      id: "ses_ext_eff",
      directory: "/repo",
      api: {
        command: async () => {
          throw new Error("unused")
        },
        shell: async () => {
          throw new Error("unused")
        },
        switchAgent: async () => {
          throw new Error("unused")
        },
        switchModel: async () => {
          throw new Error("external prompt must never call built-in switchModel")
        },
        revert: {
          commit: async () => {
            throw new Error("unused")
          },
        },
      },
      data: {
        location: { command: { list: () => [] } },
        session: {
          prompt: async (input) => {
            prompted.push(input)
            return {
              id: input.id ?? "msg_ext_eff",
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
      executionSource: makeExternalControl(liveSelection),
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
          throw new Error("unexpected missingSelection")
        },
        unqueueable() {},
        failed(_kind, error) {
          throw error instanceof Error ? error : new Error(String(error))
        },
      },
      comments: { capture: () => [], clear() {}, restore() {} },
    })

    await submit.submit(new Event("submit"))
    // Mutating liveSelection after submission must not mutate the submitted snapshot
    if (liveSelection.options) liveSelection.options.effort = "low"
    await Promise.resolve()

    expect(prompted).toHaveLength(1)
    expect(prompted[0]?.executionSource?.options).toEqual({ effort: "max" })

    // Custom model validation & eligibility
    expect(validateCustomExecutionSourceModel("  my-custom-model  ")).toEqual({ ok: true, value: "my-custom-model" })
    expect(validateCustomExecutionSourceModel("   ").ok).toBe(false)
    expect(validateCustomExecutionSourceModel("bad\nmodel").ok).toBe(false)

    const readyClaude = makeCatalogEntry({
      models: [{ id: "claude-opus-4-6", name: "Claude Opus 4.6", supportedEfforts: ["low", "medium", "high", "max"] }],
    })
    expect(canAcceptCustomExecutionSourceModel(readyClaude, { mode: "native_default" })).toBe(true)
    expect(
      canAcceptCustomExecutionSourceModel(makeCatalogEntry({ id: "unknown-third-party", verifiedProducer: false }), {
        mode: "native_default",
      }),
    ).toBe(false)

    // Supported & unsupported saved efforts
    expect(executionSourceSupportedEfforts({ source: "claude-code", model: "claude-opus-4-6" }, readyClaude)).toEqual([
      "low",
      "medium",
      "high",
      "max",
    ])
    expect(
      executionSourceUnsupportedEffort(
        { source: "claude-code", model: "claude-opus-4-6", options: { effort: "ultra" } },
        readyClaude,
      ),
    ).toBe("ultra")
    expect(formatExecutionSourceTriggerLabel({ source: "claude-code", model: "claude-opus-4-6" }, readyClaude)).toBe(
      "Claude · Claude Opus 4.6",
    )

    // Connection instance resolution preserves explicit second profile and refuses unavailable fallback
    const multiInstanceClaude = makeCatalogEntry({
      instances: [
        { id: "native-default", label: "Default", connection: { mode: "native_default" }, available: true },
        {
          id: "work-profile",
          label: "Work",
          connection: { mode: "native_default", instanceID: "work-profile", configProfile: "work" },
          available: true,
        },
        {
          id: "broken-profile",
          label: "Broken",
          connection: { mode: "native_default", instanceID: "broken-profile", configProfile: "broken" },
          available: false,
          unavailableReason: "Work profile offline",
        },
      ],
    })
    expect(
      resolveActiveExecutionSourceConnection(
        multiInstanceClaude,
        { mode: "native_default", instanceID: "work-profile", configProfile: "work" },
        undefined,
      ),
    ).toEqual({
      ok: true,
      connection: { mode: "native_default", instanceID: "work-profile", configProfile: "work" },
    })
    expect(
      resolveActiveExecutionSourceConnection(
        multiInstanceClaude,
        { mode: "native_default", instanceID: "broken-profile", configProfile: "broken" },
        undefined,
      ),
    ).toEqual({
      ok: false,
      reason: "Work profile offline",
    })
    expect(
      resolveActiveExecutionSourceConnection(multiInstanceClaude, undefined, {
        source: "claude-code",
        connection: { mode: "native_default", instanceID: "broken-profile", configProfile: "broken" },
      }),
    ).toEqual({
      ok: false,
      reason: "Work profile offline",
    })
  })

  test("protection verification failure blocks model prompts while allowing direct Shell commands", async () => {
    const state = createMemoryComposerState()
    const prompted: Array<Parameters<ComposerSession["data"]["session"]["prompt"]>[0]> = []
    const shellCommands: Array<{ sessionID: string; command: string }> = []
    const failures: Array<{ kind: string; error: unknown }> = []
    let unqueueableCount = 0
    let mode: "normal" | "shell" = "normal"
    let delivery: "steer" | "queue" = "steer"

    const selectedSource: ExecutionSourceSelection = {
      source: "claude-code",
      contributionID: "builtin:claude-code",
      connection: { mode: "native_default" },
      model: "claude-opus-4-6",
    }

    const session: ComposerSession = {
      id: "ses_ext_shell",
      directory: "/repo",
      api: {
        command: async () => {
          throw new Error("unused command")
        },
        shell: async (input) => {
          shellCommands.push({ sessionID: input.sessionID, command: input.command })
        },
        switchAgent: async () => {
          throw new Error("unused switchAgent")
        },
        switchModel: async () => {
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
              id: input.id ?? "msg_ext_shell",
              sessionID: input.sessionID,
              time: { created: Date.now() },
              type: "user",
              delivery: input.delivery ?? "steer",
              payload: { text: input.text },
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
      executionSource: {
        ...makeExternalControl(selectedSource),
        protectionStatus: () => "error",
        sendBlockReason: () => "error",
      },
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
      mode: () => mode,
      delivery: () => delivery,
      commands: () => [],
      editor: () => undefined,
      queueScroll() {},
      addToHistory() {},
      removeFromHistory() {},
      resetHistory() {},
      setMode(next) {
        mode = next
      },
      closePopover() {},
      notify: {
        missingSelection() {
          throw new Error("unexpected missingSelection")
        },
        unqueueable() {
          unqueueableCount += 1
        },
        failed(kind, error) {
          failures.push({ kind, error })
        },
      },
      comments: { capture: () => [], clear() {}, restore() {} },
    })

    // 1) Normal model prompt is blocked by ExecutionSourceProtectionError
    mode = "normal"
    delivery = "steer"
    state.set([{ type: "text", content: "Model prompt under 503", start: 0, end: 22 }], 22)
    await submit.submit(new Event("submit"))
    expect(prompted).toHaveLength(0)
    expect(shellCommands).toHaveLength(0)
    expect(failures).toHaveLength(1)
    expect(failures[0]?.kind).toBe("prompt")
    expect(failures[0]?.error).toBeInstanceOf(ExecutionSourceProtectionError)

    // 2) Direct Shell command is NOT blocked by model execution-source protection failure
    mode = "shell"
    delivery = "steer"
    state.set([{ type: "text", content: "git status", start: 0, end: 10 }], 10)
    await submit.submit(new Event("submit"))
    await Promise.resolve()
    expect(shellCommands).toEqual([{ sessionID: "ses_ext_shell", command: "git status" }])
    expect(prompted).toHaveLength(0)
    expect(failures).toHaveLength(1)

    // 3) Queued Shell command still preserves shell's own unqueueable rule
    mode = "shell"
    delivery = "queue"
    state.set([{ type: "text", content: "pwd", start: 0, end: 3 }], 3)
    await submit.submit(new Event("submit"))
    expect(unqueueableCount).toBe(1)
    expect(shellCommands).toHaveLength(1)
  })
})

const browserTest = process.env.OMNIXA_EXECUTION_SOURCE_BROWSER_TEST === "1"

if (!browserTest) {
  test("createExecutionSourceSelection reconnect protection verification", async () => {
    const child = Bun.spawn(
      [
        process.execPath,
        "test",
        "--conditions=browser",
        "--only-failures",
        "--preload",
        "./happydom.ts",
        "./src/composer/execution-source.test.ts",
      ],
      {
        cwd: fileURLToPath(new URL("../../", import.meta.url)),
        env: { ...process.env, OMNIXA_EXECUTION_SOURCE_BROWSER_TEST: "1" },
        stdout: "pipe",
        stderr: "pipe",
      },
    )

    const [status, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ])

    process.stdout.write(stdout)
    process.stderr.write(stderr)
    expect(status, stdout + stderr).toBe(0)
  }, 30_000)
}

if (browserTest) await runBrowserSelectionTests()

async function runBrowserSelectionTests() {
  const { createEffect, createRoot, createSignal } = await import("solid-js")
  const { createStore } = await import("solid-js/store")
  const { ServerScope } = await import("@/runtime/server/scope")

  const [connStatus, setConnStatus] = createSignal<"connected" | "disconnected">("disconnected")
  const [sessions, setSessions] = createStore<
    Record<
      string,
      {
        id: string
        mode?: string
        controller?: { kind: string }
        executionSource?: ExecutionSourceSelection
        requiresAdoptionConfirmation?: boolean
      }
    >
  >({})

  let syncCalls = 0
  let invalidateCalls = 0
  let syncMode: "ok_unprotected" | "fail_503" = "ok_unprotected"
  const stableApi = { id: "same-client-instance" }
  const entry = makeCatalogEntry()

  mock.module("@/runtime/server/current", () => ({
    useData: () => ({
      session: {
        get: (id: string) => sessions[id],
        invalidate: () => {
          invalidateCalls += 1
        },
        sync: async (id: string) => {
          syncCalls += 1
          if (syncMode === "fail_503") throw new Error("503 Service Unavailable")
          setSessions(id, "requiresAdoptionConfirmation", false)
        },
      },
      location: {
        executionSource: {
          list: () => [entry],
          sync: async () => undefined,
          invalidate() {},
        },
      },
      executionSource: {
        preferences: {
          get: () => ({ showInComposer: true }),
          sync: async () => undefined,
          invalidate() {},
        },
      },
    }),
  }))
  mock.module("@/runtime/server/client", () => ({
    useServerSDK: () => ({
      api: stableApi,
      scope: ServerScope.local,
      connection: { status: connStatus },
    }),
  }))
  mock.module("@/workspaces/location", () => ({
    useWorkspaceLocation: () => () => ({ directory: "/repo", ref: { directory: "/repo" } }),
  }))
  mock.module("@/session/content-context", () => ({
    useSessionParams: () => ({ id: "ses_reconnect_1" }),
  }))
  mock.module("@/runtime/platform/platform", () => ({
    usePlatform: () => ({
      platform: "web",
      openExternal() {},
      restart: async () => {},
      notify: async () => {},
    }),
  }))

  const { createExecutionSourceSelection } = await import("@/providers/models/execution-source")

  test("offline mount and offline retry do not wedge protection check; reconnecting same client runs one sync and unblocks", async () => {
    const storageKey = "omnixa.global.dat:execution-source.selection.v1"
    localStorage.setItem(
      storageKey,
      JSON.stringify({
        targets: {
          "/repo\nsession:ses_reconnect_1": {
            source: "claude-code",
            contributionID: "builtin:claude-code",
            connection: { mode: "native_default" },
            model: "claude-opus-4-6",
          },
        },
      }),
    )

    setConnStatus("disconnected")
    setSessions("ses_reconnect_1", { id: "ses_reconnect_1", mode: "coding" })
    syncCalls = 0
    invalidateCalls = 0
    syncMode = "ok_unprotected"

    const storageReady = Promise.withResolvers<void>()
    const errorObserved = Promise.withResolvers<void>()
    const dispose = createRoot((stop) => {
      const control = createExecutionSourceSelection()
      createEffect(() => {
        if (control.ready()) storageReady.resolve()
        if (control.protectionStatus?.() === "error") errorObserved.resolve()
      })
      return { stop, control }
    })

    try {
      await storageReady.promise

      // Offline mount: 0 sync calls, Claude selection preserved, blocked in checking state
      expect(syncCalls).toBe(0)
      expect(dispose.control.selection()).toMatchObject({ source: "claude-code", model: "claude-opus-4-6" })
      expect(dispose.control.protectionStatus?.()).toBe("checking")
      expect(dispose.control.sendBlockReason?.()).toBe("checking")

      // Clicking Retry while still offline does not start a request and does not wedge reconnect
      await dispose.control.retryProtectionCheck?.()
      expect(syncCalls).toBe(0)
      expect(dispose.control.protectionStatus?.()).toBe("checking")

      // Same client instance reconnects -> triggers exactly 1 lightweight session sync and unblocks
      setConnStatus("connected")
      expect(syncCalls).toBe(1)
      expect(invalidateCalls).toBe(1)
      expect(dispose.control.protectionStatus?.()).toBe("unprotected")
      expect(dispose.control.sendBlockReason?.()).toBeUndefined()
      expect(dispose.control.selection()).toMatchObject({ source: "claude-code", model: "claude-opus-4-6" })

      // Verify online 503 error -> disconnect -> same-client reconnect recovers automatically
      syncMode = "fail_503"
      setSessions("ses_reconnect_1", "requiresAdoptionConfirmation", undefined)
      await errorObserved.promise
      expect(dispose.control.protectionStatus?.()).toBe("error")
      expect(dispose.control.sendBlockReason?.()).toBe("error")
      expect(dispose.control.selection()).toMatchObject({ source: "claude-code", model: "claude-opus-4-6" })

      const callsAfterError = syncCalls
      setConnStatus("disconnected")
      expect(syncCalls).toBe(callsAfterError)

      syncMode = "ok_unprotected"
      setConnStatus("connected")
      expect(syncCalls).toBe(callsAfterError + 1)
      expect(dispose.control.protectionStatus?.()).toBe("unprotected")
      expect(dispose.control.sendBlockReason?.()).toBeUndefined()
      expect(dispose.control.selection()).toMatchObject({ source: "claude-code", model: "claude-opus-4-6" })
    } finally {
      dispose.stop()
      localStorage.removeItem(storageKey)
    }
  })
}
