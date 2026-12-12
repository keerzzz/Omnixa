export * as ConfigSandbox from "./sandbox.js"

import { Schema } from "effect"
import { optional } from "../schema.js"

export const Mode = Schema.Literals(["off", "workspace-write", "read-only"]).annotate({
  identifier: "ConfigSandbox.Mode",
  description: "OS execution sandbox isolation mode",
})
export type Mode = typeof Mode.Type

export const NetworkMode = Schema.Literals(["none", "allowlist", "unrestricted"]).annotate({
  identifier: "ConfigSandbox.NetworkMode",
  description: "Outbound network isolation policy for sandboxed and governed execution",
})
export type NetworkMode = typeof NetworkMode.Type

export const EnvInherit = Schema.Literals(["filtered", "minimal", "all"]).annotate({
  identifier: "ConfigSandbox.EnvInherit",
  description: "Environment variable inheritance policy for sandboxed child processes",
})
export type EnvInherit = typeof EnvInherit.Type

export const Filesystem = Schema.Struct({
  denyRead: Schema.String.pipe(Schema.Array, optional).annotate({
    description: "Paths or glob patterns denied for reading. Takes precedence over allowRead.",
  }),
  allowRead: Schema.String.pipe(Schema.Array, optional).annotate({
    description: "Additional paths allowed for reading outside the workspace when not denied by denyRead.",
  }),
  allowWrite: Schema.String.pipe(Schema.Array, optional).annotate({
    description: "Additional paths allowed for writing outside the workspace in workspace-write mode.",
  }),
  denyWrite: Schema.String.pipe(Schema.Array, optional).annotate({
    description: "Paths or glob patterns denied for writing. Takes precedence over allowWrite.",
  }),
}).annotate({ identifier: "ConfigSandbox.Filesystem" })
export type Filesystem = typeof Filesystem.Type

export const Network = Schema.Struct({
  mode: NetworkMode.pipe(optional),
  allowedDomains: Schema.String.pipe(Schema.Array, optional).annotate({
    description: "Allowed hostnames or wildcard patterns (for example *.example.com) in allowlist mode.",
  }),
  deniedDomains: Schema.String.pipe(Schema.Array, optional).annotate({
    description: "Explicitly denied hostnames or wildcard patterns. Always takes precedence over allowedDomains.",
  }),
  strictAllowlist: Schema.Boolean.pipe(optional).annotate({
    description: "When true, domains not in allowedDomains are denied immediately instead of prompting for approval.",
  }),
}).annotate({ identifier: "ConfigSandbox.Network" })
export type Network = typeof Network.Type

export const Env = Schema.Struct({
  inherit: EnvInherit.pipe(optional),
  allowNames: Schema.String.pipe(Schema.Array, optional).annotate({
    description: "Additional environment variable names explicitly allowed in filtered or minimal mode.",
  }),
  denyPatterns: Schema.String.pipe(Schema.Array, optional).annotate({
    description: "Wildcard patterns for environment variable names stripped from sandboxed processes.",
  }),
}).annotate({ identifier: "ConfigSandbox.Env" })
export type Env = typeof Env.Type

export class Info extends Schema.Class<Info>("ConfigSandbox.Info")({
  mode: Mode.pipe(optional),
  bwrapPath: Schema.String.pipe(optional).annotate({
    description: "Explicit path to the Linux bubblewrap (bwrap) binary. Honored only from trusted config sources.",
  }),
  allowHostFallback: Schema.Boolean.pipe(optional).annotate({
    description:
      "When true and permitted by organization policy, missing OS sandbox capability may prompt for explicit sandbox.bypass approval instead of hard failing. Defaults to false.",
  }),
  filesystem: Filesystem.pipe(optional),
  network: Network.pipe(optional),
  env: Env.pipe(optional),
}) {}
