export * as ProductModeAgentPolicy from "./product-mode-agent-policy"

/**
 * Pure policy function for Product Mode × Agent enforcement.
 *
 * - `mode=chat` defaults to `meta` (delegates to `chat-orchestrator` / subagents; direct shell/writes denied; ADR-13 Amendment-2).
 * - `chat-orchestrator` is only valid in `chat` mode.
 * - `shell`/`command` prompts are denied in `chat` and `work` modes.
 */

import { Schema } from "effect"
import { PermissionTier } from "@omnixa/schema/permission-tier"

export class AgentNotAllowedError extends Schema.TaggedError<AgentNotAllowedError>()("AgentNotAllowedError", {
  mode: Schema.String,
  agent: Schema.optional(Schema.String),
  reason: Schema.String,
}) {
  override get message() {
    return `Agent "${this.agent ?? "default"}" is not allowed in mode "${this.mode}": ${this.reason}`
  }
}

export class CommandDeniedError extends Schema.TaggedError<CommandDeniedError>()("CommandDeniedError", {
  mode: Schema.String,
  reason: Schema.String,
}) {
  override get message() {
    return `Command/shell is not allowed in mode "${this.mode}": ${this.reason}`
  }
}

export const META = "meta"
export const CHAT_ORCHESTRATOR = "chat-orchestrator"
export const WORK_ORCHESTRATOR = "work-orchestrator"
export const ASSISTANT_ORCHESTRATOR = "assistant-orchestrator"

export type PrimaryPolicyVerdict =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly error: AgentNotAllowedError }

export type CommandPolicyVerdict =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly error: CommandDeniedError }

/**
 * Check whether the given agent is valid as a root/primary agent for the mode.
 * Returns `{ allowed: false }` with a typed error if the combination is invalid.
 *
 * chat/work: meta is the default primary; the mode orchestrator remains a valid
 * primary choice (and a task delegation target for meta).
 */
export function checkPrimaryAgent(mode: string, agent?: string): PrimaryPolicyVerdict {
  if (mode === "chat") {
    if (agent !== META && agent !== CHAT_ORCHESTRATOR) {
      return {
        allowed: false,
        error: new AgentNotAllowedError({
          mode,
          agent,
          reason: "Only meta or chat-orchestrator is allowed in chat mode",
        }),
      }
    }
    return { allowed: true }
  }

  if (mode === "work") {
    if (agent !== META && agent !== WORK_ORCHESTRATOR) {
      return {
        allowed: false,
        error: new AgentNotAllowedError({
          mode,
          agent,
          reason: "Only meta or work-orchestrator is allowed in work mode",
        }),
      }
    }
    return { allowed: true }
  }

  if (mode === "assistant") {
    if (agent !== META && agent !== ASSISTANT_ORCHESTRATOR) {
      return {
        allowed: false,
        error: new AgentNotAllowedError({
          mode,
          agent,
          reason: "Only meta or assistant-orchestrator is allowed in assistant mode",
        }),
      }
    }
    return { allowed: true }
  }

  if (mode === "custom") {
    if (agent === META) return { allowed: true }
    return {
      allowed: false,
      error: new AgentNotAllowedError({
        mode,
        agent,
        reason: "Only meta is allowed as root agent in custom mode",
      }),
    }
  }

  // Other modes: mode-bound orchestrators are not allowed as primary
  if (agent === CHAT_ORCHESTRATOR) {
    return {
      allowed: false,
      error: new AgentNotAllowedError({ mode, agent, reason: "chat-orchestrator is only valid in chat mode" }),
    }
  }
  if (agent === WORK_ORCHESTRATOR) {
    return {
      allowed: false,
      error: new AgentNotAllowedError({ mode, agent, reason: "work-orchestrator is only valid in work mode" }),
    }
  }
  if (agent === ASSISTANT_ORCHESTRATOR) {
    return {
      allowed: false,
      error: new AgentNotAllowedError({
        mode,
        agent,
        reason: "assistant-orchestrator is only valid in assistant mode",
      }),
    }
  }
  return { allowed: true }
}

/**
 * Check whether a command/shell prompt is allowed in the given mode.
 */
export function checkCommandAllowed(mode: string): CommandPolicyVerdict {
  if (mode === "chat") {
    return {
      allowed: false,
      error: new CommandDeniedError({ mode, reason: "Shell/command prompts are denied in chat mode" }),
    }
  }
  if (mode === "work") {
    return {
      allowed: false,
      error: new CommandDeniedError({ mode, reason: "Shell/command prompts are denied in work mode" }),
    }
  }
  if (mode === "custom") {
    return {
      allowed: false,
      error: new CommandDeniedError({
        mode,
        reason: "Shell/command prompts are denied in custom mode without a composition snapshot",
      }),
    }
  }
  return { allowed: true }
}

/**
 * Check whether delegating to an external CLI engine is allowed in the mode.
 *
 * External-CLI delegation does NOT create a child Session, so it never reaches
 * `enforcePrimary` and therefore escapes the mode-bound agent allowlist that
 * blocks write-capable subagents in chat mode. Without this check, chat mode's
 * propose-first invariant (ADR-13 Amendment-2 §1b) would have an open channel:
 * the external CLI writes the workspace under its own permissions.
 *
 * Only chat is gated by default (work/assistant open at `full` tier only):
 * chat is the sole pure-propose mode; work/coding are execution modes where
 * external CLI delegation is an explicit user action (ADR-13 Amendment-2 §1b.3).
 * Unknown modes fail safe (deny) — plan §2.4.
 */
export function checkCliDelegationAllowed(
  mode: string,
  tier: PermissionTier.ID = PermissionTier.Default,
): CommandPolicyVerdict {
  if (mode === "chat") {
    return {
      allowed: false,
      error: new CommandDeniedError({
        mode,
        reason: "External CLI delegation is denied in chat mode; asset changes must go through propose_*_asset",
      }),
    }
  }
  if (mode === "work" || mode === "assistant") {
    if (tier === "full") return { allowed: true }
    return {
      allowed: false,
      error: new CommandDeniedError({
        mode,
        reason: "External CLI delegation in this mode requires the full session permission tier",
      }),
    }
  }
  if (mode === "coding") return { allowed: true }
  return {
    allowed: false,
    error: new CommandDeniedError({
      mode,
      reason: "External CLI delegation is denied for unknown or custom modes",
    }),
  }
}
