import type { ExecutionSourceCatalogEntry } from "@omnixa/client/promise"

const baseCapabilities: ExecutionSourceCatalogEntry["capabilities"] = {
  persistentSession: "supported",
  resume: "supported",
  nativeInject: "unsupported",
  inlineHandoff: "supported",
  historyRead: "supported",
  historyPagination: "supported",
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
}

export function sampleExecutionSources(): ExecutionSourceCatalogEntry[] {
  return [
    {
      id: "builtin",
      contributionID: "builtin:omnixa",
      pluginID: "builtin",
      localID: "omnixa",
      name: "Omnixa Built-in",
      description: "Omnixa native SessionRunner",
      kind: "builtin",
      enabled: true,
      verifiedProducer: true,
      activationRevision: "builtin-v2",
      availability: { status: "ready" },
      capabilities: baseCapabilities,
      instances: [{ id: "builtin", label: "Omnixa Built-in", connection: { mode: "native_default" }, available: true }],
      models: [],
    },
    {
      id: "claude-code",
      contributionID: "builtin:claude-code",
      pluginID: "builtin",
      localID: "claude-code",
      name: "Claude Code",
      description: "Claude Agent SDK execution source",
      kind: "external",
      enabled: true,
      verifiedProducer: true,
      activationRevision: "rev-1",
      availability: { status: "ready" },
      capabilities: baseCapabilities,
      instances: [
        { id: "native-default", label: "Claude Native", connection: { mode: "native_default" }, available: true },
        {
          id: "work-profile",
          label: "Claude Work Profile",
          connection: { mode: "native_default", instanceID: "work-profile", configProfile: "work" },
          available: true,
        },
      ],
      models: [
        {
          id: "claude-opus-4-6",
          name: "Claude Opus 4.6",
          isDefault: true,
          supportedEfforts: ["low", "medium", "high", "max"],
        },
        {
          id: "claude-sonnet-4-6",
          name: "Claude Sonnet 4.6",
          supportedEfforts: ["low", "medium", "high"],
        },
      ],
    },
    {
      id: "codex",
      contributionID: "builtin:codex",
      pluginID: "builtin",
      localID: "codex",
      name: "Codex",
      description: "Codex CLI execution source",
      kind: "external",
      enabled: true,
      verifiedProducer: true,
      activationRevision: "rev-1",
      availability: { status: "ready" },
      capabilities: baseCapabilities,
      instances: [
        { id: "native-default", label: "Codex Native", connection: { mode: "native_default" }, available: true },
        {
          id: "codex-work",
          label: "Codex Work Profile",
          connection: { mode: "native_default", instanceID: "codex-work", configProfile: "work" },
          available: true,
        },
      ],
      models: [
        {
          id: "gpt-5.3-codex",
          name: "GPT-5.3 Codex",
          isDefault: true,
          supportedEfforts: ["low", "medium", "high"],
        },
      ],
    },
  ]
}
