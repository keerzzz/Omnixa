import { expect, test } from "bun:test"
import type { ExecutionSourceCatalogEntry } from "@omnixa/client"
import { renderLocal } from "./fixture/local"

const claudeEntry: ExecutionSourceCatalogEntry = {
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
  sdkVersion: "0.3.220",
}

const disabledCodexEntry: ExecutionSourceCatalogEntry = {
  ...claudeEntry,
  id: "codex",
  contributionID: "builtin:codex",
  localID: "codex",
  name: "Codex",
  enabled: false,
  availability: { status: "disabled", reason: "Disabled by operator" },
  models: [{ id: "gpt-5.2-codex", name: "GPT-5.2 Codex", isDefault: true }],
}

test("TUI reads shared execution-source catalog, selects external source, and surfaces disabled reasons", async () => {
  await using setup = await renderLocal({
    executionSources: [claudeEntry, disabledCodexEntry],
  })

  await setup.data.location.executionSource.sync(setup.location.ref)

  expect(setup.local.executionSource.list().map((entry) => entry.id)).toEqual(["claude-code", "codex"])

  setup.local.executionSource.select({
    source: "claude-code",
    contributionID: "builtin:claude-code",
    model: "claude-sonnet-4-6",
  })
  expect(setup.local.executionSource.current()?.source).toBe("claude-code")
  expect(setup.local.executionSource.unavailableReason()).toBeUndefined()

  setup.local.executionSource.select({
    source: "codex",
    contributionID: "builtin:codex",
    model: "gpt-5.2-codex",
  })
  expect(setup.local.executionSource.unavailableReason()).toContain("disabled")
})
