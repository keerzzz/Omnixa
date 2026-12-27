export * as LocalPackage from "./local-package.js"

import { Schema } from "effect"
import { Location } from "./location.js"
import { optional } from "./schema.js"

const text = (max: number) => Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(max))
const identity = { id: text(128), version: text(128), digest: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)) }
const commitOid = Schema.String.check(Schema.isPattern(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/))
export const Verb = Schema.Literals(["install", "enable", "disable", "switch", "restore", "remove"])
export type Verb = typeof Verb.Type
export const Management = Schema.Struct({ rpc: text(256), page: optional(text(256)) })
export type Management = typeof Management.Type
/** Recorded installation provenance kept separate from distributable archive bytes and machine-local paths. */
export const Origin = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("archive") }),
  Schema.Struct({ kind: Schema.Literal("directory"), builtFromSource: Schema.Boolean }),
  Schema.Struct({
    kind: Schema.Literal("git"),
    repository: text(4_096),
    ref: text(1_024),
    commit: commitOid,
    objectFormat: optional(Schema.Literals(["sha1", "sha256"])),
    builtFromSource: Schema.Boolean,
  }),
])
export type Origin = typeof Origin.Type
export const Release = Schema.Struct({
  ...identity,
  name: text(256),
  capabilities: Schema.Array(text(256)),
  management: optional(Management),
  origin: optional(Origin),
})
export type Release = typeof Release.Type
export const Selection = Schema.Struct({
  selected: Release,
  candidate: optional(Release),
  recovery: optional(Release),
  enabled: Schema.Boolean,
})
export type Selection = typeof Selection.Type
export const CommandPhase = Schema.Literals(["backend", "window"])
export type CommandPhase = typeof CommandPhase.Type
export const Command = Schema.Struct({
  ...identity,
  action: Verb,
  operation: text(64),
  window: Schema.Int,
  port: Schema.Int,
  confirmed: Schema.Int,
  location: Location.PublicInfo,
  before: Schema.NullOr(Selection),
  origin: optional(Origin),
  phase: optional(CommandPhase),
  error: optional(text(4096)),
})
export type Command = typeof Command.Type
export const Request = Schema.Struct({
  directory: text(16384),
  instance: text(64),
  command: optional(Command),
  source: optional(text(139810136)),
})
export type Request = typeof Request.Type
export const BindingRequest = Schema.Struct({
  directory: text(16384),
  instance: text(64),
})
export type BindingRequest = typeof BindingRequest.Type
export const ServerPackageState = Schema.Struct({
  id: text(128),
  serverID: text(256),
  digest: identity.digest,
  activationGeneration: optional(text(128)),
  registrationID: optional(text(128)),
  managementRpc: optional(text(256)),
  methods: optional(Schema.Array(text(128))),
  status: Schema.Literals(["active", "failed", "policy_blocked"]),
  error: optional(text(4096)),
})
export type ServerPackageState = typeof ServerPackageState.Type
export const Inventory = Schema.Struct({
  instance: text(64),
  location: Location.PublicInfo,
  packages: Schema.Array(Selection),
  active: optional(Schema.Array(identity.digest)),
  serverPackages: optional(Schema.Array(ServerPackageState)),
})
export type Inventory = typeof Inventory.Type
export const Connection = Schema.Struct({
  server: text(16384),
  instance: text(64),
  directories: Schema.Array(text(16384)),
  lifecycle: optional(Schema.Boolean),
  inactiveDirectories: optional(Schema.Array(text(16384))),
  storageImportDigests: optional(Schema.Array(identity.digest)),
  approvedDigest: optional(identity.digest),
  approvedDigests: optional(Schema.Array(identity.digest)),
})
export type Connection = typeof Connection.Type
/** Requests a native target/approval confirmation; the main process owns target discovery and authority. */
export const TargetAction = Schema.Union([
  Schema.Struct({ action: Schema.Literal("register") }),
  Schema.Struct({ action: Schema.Literal("withdraw"), directory: text(16384) }),
  Schema.Struct({ action: Schema.Literal("revoke"), directory: text(16384), id: identity.id, digest: identity.digest }),
]).annotate({ identifier: "LocalPackage.TargetAction" })
export type TargetAction = typeof TargetAction.Type
export const DirectorySnapshot = Schema.Struct({
  directory: text(16384),
  sourceDigest: identity.digest,
})
export type DirectorySnapshot = typeof DirectorySnapshot.Type
export const Action = Schema.Union([
  Schema.Struct({ action: Schema.Literal("list") }),
  Schema.Struct({
    ...identity,
    action: Verb,
    source: optional(Schema.Uint8Array),
    sourceDirectory: optional(DirectorySnapshot),
    origin: optional(Origin),
    replaceWindow: optional(Schema.Boolean),
  }),
])
export type Action = typeof Action.Type
export const Target = Schema.Struct({ server: text(16384), instance: text(64), directory: text(16384) })
export type Target = typeof Target.Type
export const WindowConflict = Schema.Struct({
  id: text(128),
  currentVersion: text(128),
  currentDigest: identity.digest,
  targetVersion: text(128),
  targetDigest: identity.digest,
})
export type WindowConflict = typeof WindowConflict.Type
export const Status = Schema.Struct({
  ...Inventory.fields,
  desktop: Schema.Array(Selection),
  pending: Schema.Array(Command),
  mounted: optional(Schema.Array(identity.digest)),
  windowConflicts: optional(Schema.Array(WindowConflict)),
})
export type Status = typeof Status.Type

// An executable receipt is private to the confirming desktop window. Never part of a Server inventory.
export const Window = Schema.Struct({
  ...identity,
  location: Location.PublicInfo,
  source: text(104857600),
  profile: optional(text(1024)),
  style: optional(text(2097152)),
  imports: optional(Schema.Array(text(256))),
  capabilities: optional(Schema.Array(text(256))),
  serverID: optional(text(256)),
  management: optional(Management),
  activationGeneration: optional(text(128)),
  operation: optional(text(64)),
  attempt: optional(text(64)),
  replaceWindow: optional(Schema.Boolean),
})
export type Window = typeof Window.Type
export const Receipt = Schema.Struct({ ...Status.fields, entry: optional(Window) })
export type Receipt = typeof Receipt.Type
