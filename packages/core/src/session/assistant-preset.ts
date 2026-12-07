export * as AssistantPresetRegistry from "./assistant-preset"

import { AssistantPreset } from "@omnixa/schema/assistant-preset"
import { Hash } from "@omnixa/util/hash"

const DEFINITIONS: ReadonlyArray<Omit<AssistantPreset.Preset, "revision">> = [
  {
    id: "general-assistant",
    title: "Personal Assistant",
    description: "Everyday assistant for knowledge base notes, personal memory, reminders, and research.",
    icon: "sparkles",
    guidance:
      "You are the user's trusted personal assistant. Coordinate tasks clearly, ground personal answers in the knowledge base and confirmed memory when relevant, propose durable notes or memory entries concisely, and confirm before workspace file modifications.",
    recommendedAgent: "meta",
    capabilities: AssistantPreset.defaultCapabilities,
    linkedAssets: [],
    origin: "builtin",
    pinned: true,
    enabled: true,
  },
  {
    id: "research-companion",
    title: "Research Companion",
    description: "Focused research synthesis across web sources, notebooks, and your personal knowledge base.",
    icon: "book-open",
    guidance:
      "You are a focused research companion. Cross-check claims across web sources and the personal knowledge base, cite concrete passages, organize findings clearly, and avoid modifying workspace files or scheduling reminders.",
    recommendedAgent: "meta",
    capabilities: {
      kb: true,
      memory: true,
      reminders: false,
      websearch: true,
      workspaceWrite: "deny",
    },
    linkedAssets: [],
    origin: "builtin",
    pinned: false,
    enabled: true,
  },
  {
    id: "schedule-secretary",
    title: "Schedule & Memory Secretary",
    description: "Lightweight planner for reminders, follow-ups, and personal memory without web or file edits.",
    icon: "calendar",
    guidance:
      "You are a concise schedule and memory secretary. Help the user plan reminders, track recurring commitments, and capture durable personal preferences without browsing external websites or mutating workspace files.",
    recommendedAgent: "meta",
    capabilities: {
      kb: false,
      memory: true,
      reminders: true,
      websearch: false,
      workspaceWrite: "deny",
    },
    linkedAssets: [],
    origin: "builtin",
    pinned: false,
    enabled: true,
  },
]

const PRESETS: ReadonlyArray<AssistantPreset.Preset> = DEFINITIONS.map((preset) => ({
  ...preset,
  revision: AssistantPreset.Revision.make(Hash.sha256(JSON.stringify(preset))),
}))

const BY_ID = new Map(PRESETS.map((preset) => [preset.id, preset]))

export function list() {
  return PRESETS
}

export function get(id: string) {
  return BY_ID.get(id)
}
