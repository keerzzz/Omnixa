import type { SessionMessageInfo } from "@omnixa/client/promise"
import { Composition } from "@omnixa/schema/composition"
import { CustomProfile } from "@omnixa/schema/custom-profile"
import { CustomProfileProposal } from "@omnixa/schema/custom-profile-proposal"
import { McpScope } from "@omnixa/schema/mcp-scope"
import { AbsolutePath } from "@omnixa/schema/schema"
import { Schema } from "effect"
import { T0 } from "./app"
import { CustomCompositionFixture } from "./custom-composition"

export const revision = "a".repeat(64)

export function info(
  root: Composition.BuiltinRoot["id"] = "build",
  input: {
    name?: string
    description?: string
    relativePath?: string
    revision?: string
    profile?: Partial<CustomProfile.Profile>
  } = {},
) {
  const preview = CustomCompositionFixture.plan(root)

  return Schema.decodeUnknownSync(Schema.toCodecJson(CustomProfile.Info))({
    kind: "custom-profile",
    name: input.name ?? "Saved build 中文",
    description: input.description ?? "Saved profile description",
    relativePath: input.relativePath ?? "saved-build.yaml",
    revision: input.revision ?? revision,
    profile: {
      kind: "custom-profile",
      root: preview.input.source === "temporary" ? preview.input.root : undefined,
      agents: [],
      bindings: {},
      presentation: "native",
      requestedCapabilities: [],
      mcpBindings: [],
      ...input.profile,
      name: input.name ?? "Saved build 中文",
      description: input.description ?? "Saved profile description",
    },
  })
}

export function sessionWithSavedProfile() {
  const directory = AbsolutePath.make("/custom/snapshot-profile")
  const sessionID = "ses_custom_snapshot"

  const profile = info("plan", {
    name: "Docs team",
    relativePath: "team/review.yaml",
    revision: CustomCompositionFixture.revision,
    profile: {
      requestedCapabilities: ["review"],
      mcpBindings: [
        new McpScope.McpServerBinding({
          serverName: "docs",
          ref: { relativePath: "docs.yaml", revision: Composition.Revision.make(revision) },
          transport: "stdio",
          command: ["node", "docs.mjs"],
        }),
      ],
    },
  })

  const snapshot = new Composition.SnapshotV2({
    version: 2,
    sessionID,
    digest: Composition.Digest.make(revision),
    profilePath: profile.relativePath,
    profileRevision: Composition.Revision.make(profile.revision),
    createdAt: T0,
    data: new Composition.SnapshotDataV2({
      sourceLocation: { directory },
      root: profile.profile.root,
      agents: [],
      instructions: [],
      prompts: [],
      skills: [],
      tools: new Composition.SnapshotToolInfo({
        fingerprints: [],
        catalogDigest: Composition.Digest.make(revision),
        catalog: [],
      }),
      mcp: new Composition.SnapshotMcpInfo({
        bindings: [
          new Composition.SnapshotMcpBinding({
            serverName: "docs",
            ref: new Composition.McpRef({
              kind: "mcp",
              relativePath: "docs.yaml",
              revision: Composition.Revision.make(revision),
            }),
            transportFingerprint: CustomCompositionFixture.digest,
          }),
        ],
        tools: [],
      }),
    }),
  })

  return { directory, sessionID, profile, snapshot }
}

export function infoAnswer(value: CustomProfile.Info) {
  return { status: 200, body: Schema.encodeSync(Schema.toCodecJson(CustomProfile.Info))(value) }
}

export function listAnswer(profiles: CustomProfile.Info[]) {
  return {
    status: 200,
    body: {
      assets: profiles.map((profile) =>
        Schema.encodeSync(Schema.toCodecJson(CustomProfile.Summary))(
          new CustomProfile.Summary({
            kind: profile.kind,
            name: profile.name,
            description: profile.description,
            relativePath: profile.relativePath,
            revision: profile.revision,
          }),
        ),
      ),
      invalid: [],
    },
  }
}

export function plan(profile: CustomProfile.Info, input: Parameters<typeof CustomCompositionFixture.plan>[1] = {}) {
  const root = profile.profile.root

  if (root?.source !== "builtin" || !root.revision) throw new Error("Profile fixture requires a captured builtin root")

  return new Composition.Plan({
    ...CustomCompositionFixture.plan(root.id, { revision: root.revision, ...input }),
    input: new Composition.ProfileInput({
      source: "profile",
      profilePath: profile.relativePath,
      profileRevision: Composition.Revision.make(profile.revision),
    }),
  })
}

export function proposal(
  profile: CustomProfile.Info,
  dependencies: readonly CustomProfileProposal.Dependency[] = [],
  pending = false,
) {
  return Schema.decodeUnknownSync(CustomProfileProposal.Json)({
    name: profile.name,
    description: profile.description,
    relativePath: profile.relativePath,
    goal: "Review a release with the approved reusable setup",
    inputs: ["The current release diff"],
    deliverables: ["A review report"],
    acceptance: ["The reviewed setup is read back before adoption"],
    draft: {
      root: profile.profile.root,
      agents: profile.profile.agents,
      bindings: {},
      presentation: profile.profile.presentation,
      requestedCapabilities: profile.profile.requestedCapabilities,
      mcpBindings: profile.profile.mcpBindings,
    },
    dependencies: dependencies.map((dependency) => Schema.encodeSync(CustomProfileProposal.Dependency)(dependency)),
    pendingDependencies: pending ? dependencies.map((dependency) => ({ dependency, reason: "not_saved" })) : [],
    diagnostics: [],
    status: pending ? "pending" : "ready",
    ...(pending
      ? {}
      : {
          candidate: {
            name: profile.name,
            description: profile.description,
            relativePath: profile.relativePath,
            profile: Schema.encodeSync(Schema.toCodecJson(CustomProfile.Profile))(profile.profile),
          },
          plan: Schema.encodeSync(Schema.toCodecJson(Composition.Plan))(plan(profile)),
          proposed: {
            relativePath: profile.relativePath,
            exists: false,
            revision: null,
            nameConflict: false,
            pathConflict: false,
          },
        }),
  })
}

export function history(value: CustomProfileProposal.Output, label = "release"): SessionMessageInfo[] {
  const userID = "msg_profile_" + label + "_user"
  return [
    { id: userID, type: "user", text: "Prepare a reusable release review setup", time: { created: 1 } },
    {
      id: "msg_profile_" + label + "_assistant",
      type: "assistant",
      agent: "build",
      model: { providerID: "omnixa", id: "claude-opus-4-6", variant: "max" },
      metadata: { parentID: userID },
      time: { created: 2, completed: 3 },
      content: [
        {
          type: "tool",
          id: "call_profile_" + label,
          name: "propose_custom_profile",
          time: { created: 2, completed: 3 },
          state: {
            status: "completed",
            input: {},
            metadata: Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.MutableJson))(
              Schema.encodeSync(CustomProfileProposal.Json)(value),
            ),
            content: [{ type: "text", text: "Setup proposal ready" }],
          },
        },
      ],
    },
  ]
}

export function startAnswer(
  input: Composition.StartInput,
  directory: string,
  value: Composition.Plan,
  profile: CustomProfile.Info,
  projectID = "proj_custom_composition",
) {
  const root = profile.profile.root

  if (root?.source !== "builtin" || !root.revision) throw new Error("Profile fixture requires a captured builtin root")

  const answer = CustomCompositionFixture.startAnswer(
    input,
    directory,
    CustomCompositionFixture.plan(root.id, { revision: root.revision, digest: value.digest }),
    projectID,
  )

  const response = Schema.decodeUnknownSync(Schema.toCodecJson(Composition.StartResponse))(answer.body)

  if (response.snapshot.version !== 2) throw new Error("Profile fixture requires a V2 snapshot")

  return {
    status: 200,
    body: Schema.encodeSync(Schema.toCodecJson(Composition.StartResponse))(
      new Composition.StartResponse({
        ...response,
        snapshot: new Composition.SnapshotV2({
          ...response.snapshot,
          profilePath: profile.relativePath,
          profileRevision: Composition.Revision.make(profile.revision),
        }),
      }),
    ),
  }
}

export * as CustomProfileFixture from "./custom-profile"
