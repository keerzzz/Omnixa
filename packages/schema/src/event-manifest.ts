export * as EventManifest from "./event-manifest.js"

import { Schema } from "effect"
import { SessionGoal } from "./session-goal.js"
import { Schedule } from "./schedule.js"
import { Agent } from "./agent.js"
import { Command } from "./command.js"
import { Config } from "./config.js"
import { Credential } from "./credential.js"
import { Durable } from "./durable-event-manifest.js"
import { Event } from "./event.js"
import { FileSystem } from "./filesystem.js"
import { FileSystemV1 } from "./filesystem-v1.js"
import { Form } from "./form.js"
import { InstallationEvent } from "./installation-event.js"
import { Integration } from "./integration.js"
import { LegacyEventV1 } from "./legacy-event.js"
import { LspEvent } from "./lsp-event.js"
import { LocationEvent } from "./location-event.js"
import { McpEvent } from "./mcp-event.js"
import { Model } from "./model.js"
import { ModelsDev } from "./models-dev.js"
import { Permission } from "./permission.js"
import { PersistentPty } from "./persistent-pty.js"
import { Plugin } from "./plugin.js"
import { Project } from "./project.js"
import { Provider } from "./provider.js"
import { ProviderDiscovery } from "./provider-discovery.js"
import { Worktree } from "./worktree.js"
import { Pty } from "./pty.js"
import { Reference } from "./reference.js"
import { ServerEvent } from "./server-event.js"
import { Shell } from "./shell.js"
import { Skill } from "./skill.js"
import { SessionCompactionEvent } from "./session-compaction-event.js"
import { SessionEvent } from "./session-event.js"
import { SessionStatusEvent } from "./session-status-event.js"
import { SessionTaskEvent } from "./session-task-event.js"
import { TuiEvent } from "./tui-event.js"
import { VcsEvent } from "./vcs-event.js"
import { WorkspaceEvent } from "./workspace-event.js"
import { WorktreeEvent } from "./worktree-event.js"
import { WorkflowEvent } from "./workflow-event.js"
import { DelegationEvent } from "./delegation-event.js"
import { ExecutionSourceEvent } from "./execution-source.js"
import { WebSearch } from "./websearch.js"

const coreDefinitions = Event.inventory(...SessionEvent.Definitions)
export type CoreDefinitions = typeof coreDefinitions

const foundationDefinitions: FoundationDefinitions = Event.inventory(
  ...LocationEvent.Definitions,
  ...ModelsDev.Event.Definitions,
  ...Credential.Event.Definitions,
  ...Integration.Event.Definitions,
  ...Provider.Event.Definitions,
  ...ProviderDiscovery.Event.Definitions,
  ...Model.Event.Definitions,
  ...Agent.Event.Definitions,
  ...coreDefinitions,
)
export type FoundationDefinitions = readonly [
  ...typeof LocationEvent.Definitions,
  ...typeof ModelsDev.Event.Definitions,
  ...typeof Credential.Event.Definitions,
  ...typeof Integration.Event.Definitions,
  ...typeof Provider.Event.Definitions,
  ...typeof ProviderDiscovery.Event.Definitions,
  ...typeof Model.Event.Definitions,
  ...typeof Agent.Event.Definitions,
  ...CoreDefinitions,
]

const featureDefinitions: FeatureDefinitions = Event.inventory(
  ...SessionGoal.Events.Definitions,
  ...Schedule.Definitions,
  ...FileSystem.Event.Definitions,
  ...Reference.Event.Definitions,
  ...Permission.Event.Definitions,
  ...Plugin.Event.Definitions,
  ...Project.Event.Definitions,
  ...Worktree.Event.Definitions,
  ...Command.Event.Definitions,
  ...Config.Event.Definitions,
  ...Skill.Event.Definitions,
  ...Pty.Event.Definitions,
  ...PersistentPty.Event.Definitions,
  ...Shell.Event.Definitions,
  ...Form.Event.Definitions,
  ...WorkflowEvent.Definitions,
  ...DelegationEvent.Definitions,
  ...SessionTaskEvent.Definitions,
  ...ExecutionSourceEvent.Definitions,
  ...WebSearch.Event.Definitions,
)
export type FeatureDefinitions = readonly [
  ...typeof SessionGoal.Events.Definitions,
  ...typeof Schedule.Definitions,
  ...typeof FileSystem.Event.Definitions,
  ...typeof Reference.Event.Definitions,
  ...typeof Permission.Event.Definitions,
  ...typeof Plugin.Event.Definitions,
  ...typeof Project.Event.Definitions,
  ...typeof Worktree.Event.Definitions,
  ...typeof Command.Event.Definitions,
  ...typeof Config.Event.Definitions,
  ...typeof Skill.Event.Definitions,
  ...typeof Pty.Event.Definitions,
  ...typeof PersistentPty.Event.Definitions,
  ...typeof Shell.Event.Definitions,
  ...typeof Form.Event.Definitions,
  ...typeof WorkflowEvent.Definitions,
  ...typeof DelegationEvent.Definitions,
  ...typeof SessionTaskEvent.Definitions,
  ...typeof ExecutionSourceEvent.Definitions,
  ...typeof WebSearch.Event.Definitions,
]

export type ServerDefinitionsType = readonly [
  ...FoundationDefinitions,
  ...FeatureDefinitions,
  ...typeof SessionStatusEvent.Definitions,
  ...typeof TuiEvent.Definitions,
  ...typeof InstallationEvent.Definitions,
  ...typeof VcsEvent.Definitions,
  typeof McpEvent.StatusChanged,
  typeof McpEvent.ResourcesChanged,
]

export const ServerDefinitions: ServerDefinitionsType = Event.inventory(
  ...foundationDefinitions,
  ...featureDefinitions,
  // Current events the TUI consumes from the public stream.
  ...SessionStatusEvent.Definitions,
  ...TuiEvent.Definitions,
  ...InstallationEvent.Definitions,
  ...VcsEvent.Definitions,
  McpEvent.StatusChanged,
  McpEvent.ResourcesChanged,
)
export const Server = Event.latest(ServerDefinitions)
export type ServerEvent = Schema.Schema.Type<(typeof ServerDefinitions)[number]>
export const isServer = (event: { readonly type: string }): event is ServerEvent => Server.has(event.type)

export type DefinitionsType = readonly [
  ...FoundationDefinitions,
  ...typeof InstallationEvent.Definitions,
  ...FeatureDefinitions,
  ...typeof LspEvent.Definitions,
  ...typeof TuiEvent.Definitions,
  ...typeof McpEvent.Definitions,
  ...typeof LegacyEventV1.Definitions,
  ...typeof FileSystemV1.Event.Definitions,
  ...typeof SessionStatusEvent.Definitions,
  ...typeof SessionCompactionEvent.Definitions,
  ...typeof VcsEvent.Definitions,
  ...typeof WorkspaceEvent.Definitions,
  ...typeof WorktreeEvent.Definitions,
  ...typeof ServerEvent.Definitions,
]

export const Definitions: DefinitionsType = Event.inventory(
  ...foundationDefinitions,
  ...InstallationEvent.Definitions,
  ...featureDefinitions,
  ...LspEvent.Definitions,
  ...TuiEvent.Definitions,
  ...McpEvent.Definitions,
  ...LegacyEventV1.Definitions,
  ...FileSystemV1.Event.Definitions,
  ...SessionStatusEvent.Definitions,
  ...SessionCompactionEvent.Definitions,
  ...VcsEvent.Definitions,
  ...WorkspaceEvent.Definitions,
  ...WorktreeEvent.Definitions,
  ...ServerEvent.Definitions,
)
export const Latest = Event.latest(Definitions)
export { Durable }
