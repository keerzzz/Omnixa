import { describe, expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { createData } from "../src/solid/data"
import type { ExecutionSourceCatalogEntry, OmnixaClient } from "../src/promise"

const sampleCatalog: ExecutionSourceCatalogEntry[] = [
  {
    id: "builtin",
    contributionID: "builtin:builtin",
    pluginID: "builtin",
    localID: "builtin",
    name: "Omnixa Built-in",
    description: "Built-in runner",
    kind: "builtin",
    enabled: true,
    verifiedProducer: true,
    activationRevision: "rev-1",
    availability: { status: "ready" },
    capabilities: {
      persistentSession: "supported",
      resume: "supported",
      nativeInject: "supported",
      inlineHandoff: "supported",
      historyRead: "supported",
      historyPagination: "supported",
      attachments: { inlineBytes: "supported", serverPath: "supported", remoteUpload: "supported" },
      permissions: {
        command: "omnixa_intercept",
        fileWrite: "omnixa_intercept",
        permissionsApproval: "omnixa_intercept",
        userInput: "native",
        mcpElicitation: "native",
        dynamicTool: "native",
      },
      cancel: "supported",
      steer: "supported",
      readResult: "supported",
      nativeFork: "supported",
      nativeDelete: "supported",
      usage: "supported",
    },
    instances: [{ id: "builtin", label: "Built-in", connection: { mode: "native_default" }, available: true }],
    models: [],
  },
  {
    id: "codex",
    contributionID: "builtin:codex",
    pluginID: "builtin",
    localID: "codex",
    name: "Codex",
    description: "Codex app-server",
    kind: "external",
    enabled: true,
    verifiedProducer: true,
    activationRevision: "rev-1",
    availability: { status: "ready" },
    capabilities: {
      persistentSession: "supported",
      resume: "supported",
      nativeInject: "supported",
      inlineHandoff: "supported",
      historyRead: "supported",
      historyPagination: "supported",
      attachments: { inlineBytes: "supported", serverPath: "supported", remoteUpload: "unsupported" },
      permissions: {
        command: "omnixa_intercept",
        fileWrite: "omnixa_intercept",
        permissionsApproval: "omnixa_intercept",
        userInput: "omnixa_intercept",
        mcpElicitation: "omnixa_intercept",
        dynamicTool: "omnixa_intercept",
      },
      cancel: "supported",
      steer: "unsupported",
      readResult: "supported",
      nativeFork: "unsupported",
      nativeDelete: "unsupported",
      usage: "supported",
    },
    instances: [{ id: "native", label: "Native CLI", connection: { mode: "native_default" }, available: true }],
    models: [{ id: "gpt-5.2-codex", name: "GPT-5.2 Codex", isDefault: true }],
    cliVersion: "0.162.1",
  },
]

describe("Client solid data execution-source catalog & stale response isolation (A16, A27)", () => {
  test("syncs executionSource catalog, toggles enabled state, and discards stale responses after client swap", async () => {
    let resolveSlowToggle:
      | ((value: { location: { directory: string }; data: ExecutionSourceCatalogEntry[] }) => void)
      | undefined
    const clientA = {
      "server.executionSource": {
        list: async () => ({ location: { directory: "/repo/a" }, data: sampleCatalog }),
        setEnabled: async ({ sourceID, enabled }: { sourceID: string; enabled: boolean }) =>
          new Promise<{ location: { directory: string }; data: ExecutionSourceCatalogEntry[] }>((resolve) => {
            resolveSlowToggle = resolve
            void sourceID
            void enabled
          }),
      },
    } as unknown as OmnixaClient

    const clientB = {
      "server.executionSource": {
        list: async () => ({ location: { directory: "/repo/b" }, data: [sampleCatalog[0]!] }),
      },
    } as unknown as OmnixaClient

    let activeClient = clientA

    const result = await createRoot(async (dispose) => {
      try {
        const data = createData({
          api: () => activeClient,
          directory: "/repo/a",
          event: {
            on: () => () => {},
            listen: () => () => {},
          },
        })

        await data.location.executionSource.sync({ directory: "/repo/a" })
        expect(data.location.executionSource.list({ directory: "/repo/a" })?.map((e) => e.id)).toEqual([
          "builtin",
          "codex",
        ])

        // Start a slow setEnabled on clientA, then swap to clientB before clientA responds
        const slowPromise = data.location.executionSource.setEnabled("codex", false, { directory: "/repo/a" })
        activeClient = clientB

        resolveSlowToggle?.({
          location: { directory: "/repo/a" },
          data: sampleCatalog.map((entry) =>
            entry.id === "codex"
              ? { ...entry, enabled: false, availability: { status: "disabled" as const, reason: "Disabled" } }
              : entry,
          ),
        })
        await slowPromise

        // Stale response from clientA MUST NOT overwrite the store after active client changed!
        expect(
          data.location.executionSource.list({ directory: "/repo/a" })?.find((e) => e.id === "codex")?.enabled,
        ).toBe(true)
        return true
      } finally {
        dispose()
      }
    })

    expect(result).toBe(true)
  })
})
