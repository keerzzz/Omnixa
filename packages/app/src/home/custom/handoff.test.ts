import { describe, expect, test } from "bun:test"
import { CustomProfile } from "@omnixa/schema/custom-profile"
import { ServerConnection } from "@/runtime/server/registry"
import { ServerScope } from "@/runtime/server/scope"
import { initialComposeDraft } from "./draft"
import {
  clearStagedComposeDraft,
  peekPendingComposeHandoff,
  peekStagedComposeDraft,
  stageComposeDraft,
  stageComposeDraftFromProfile,
} from "./handoff"

const scope = ServerScope.fromServerKey(ServerConnection.Key.make("sidecar"))

const otherScope = ServerScope.fromServerKey(ServerConnection.Key.make("https://other.example"))

const directory = "/p2a/pilot"

const otherDirectory = "/p2a/other"

const profile = CustomProfile.Info.make({
  kind: "custom-profile",
  name: CustomProfile.Name.make("P2a code reviewer"),
  description: CustomProfile.Description.make("Read-only reviewer"),
  relativePath: ".omnixa/custom-profiles/p2a/reviewer.yaml",
  revision: CustomProfile.Revision.make("a".repeat(64)),
  profile: CustomProfile.decodeProfile({
    kind: "custom-profile",
    name: "P2a code reviewer",
    description: "Read-only reviewer",
    root: {
      kind: "agent",
      source: "asset",
      id: "p2a-code-reviewer",
      relativePath: "p2a-code-reviewer.md",
      revision: "b".repeat(64),
    },
    agents: [],
    bindings: {},
    presentation: "native",
    requestedCapabilities: [],
  }),
})

describe("Custom Profile handoff", () => {
  test("a generic asset draft replaces the prior Profile without inheriting its saved identity", () => {
    stageComposeDraftFromProfile(scope, directory, profile)
    const previous = peekStagedComposeDraft(scope, directory)

    const root = {
      source: "asset" as const,
      kind: "agent" as const,
      id: "release-root",
      relativePath: "release-root.md",
      revision: "c".repeat(64),
    }

    stageComposeDraft(scope, directory, { ...initialComposeDraft(), root })
    const current = peekStagedComposeDraft(scope, directory)
    expect(current?.draft.root).toEqual(root)
    expect(current?.profile).toBeUndefined()
    expect(peekStagedComposeDraft(otherScope, directory)).toBeUndefined()
    expect(peekStagedComposeDraft(scope, otherDirectory)).toBeUndefined()

    if (previous) clearStagedComposeDraft(previous.nonce)
    expect(peekStagedComposeDraft(scope, directory)?.nonce).toBe(current?.nonce)

    if (current) clearStagedComposeDraft(current.nonce)
  })

  test("stages the saved Profile for the exact server and Location", () => {
    stageComposeDraftFromProfile(scope, directory, profile)

    const staged = peekStagedComposeDraft(scope, directory)

    expect(staged?.profile).toEqual(profile)
    // The draft keeps the saved path and revision, so the Compose preview can resolve that Profile.
    expect(staged?.draft).toMatchObject({
      kind: "profile",
      profilePath: profile.relativePath,
      baseRevision: profile.revision,
    })
  })

  test("keeps the handoff bound to one server and one directory", () => {
    stageComposeDraftFromProfile(scope, directory, profile)

    expect(peekStagedComposeDraft(otherScope, directory)).toBeUndefined()
    expect(peekStagedComposeDraft(scope, otherDirectory)).toBeUndefined()
    // The pending handoff is readable for the matching scope only, so another window never adopts it.
    expect(peekPendingComposeHandoff(scope)?.directory).toBe(directory)
    expect(peekPendingComposeHandoff(otherScope)).toBeUndefined()
  })

  test("clears only the handoff it was asked to clear", () => {
    stageComposeDraftFromProfile(scope, directory, profile)
    const first = peekStagedComposeDraft(scope, directory)

    stageComposeDraftFromProfile(scope, directory, profile)
    const second = peekStagedComposeDraft(scope, directory)

    expect(second?.nonce).not.toBe(first?.nonce)

    if (first) clearStagedComposeDraft(first.nonce)
    // Clearing a superseded handoff leaves the newer one staged.
    expect(peekStagedComposeDraft(scope, directory)?.nonce).toBe(second?.nonce)

    if (second) clearStagedComposeDraft(second.nonce)
    expect(peekStagedComposeDraft(scope, directory)).toBeUndefined()
  })
})
