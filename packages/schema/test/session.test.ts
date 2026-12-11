import { describe, expect, test } from "bun:test"
import { Session } from "@omnixa/schema/v2/session"
import { DateTime, Schema } from "effect"
import { Agent } from "../src/agent.js"
import { Model } from "../src/model.js"
import { Project } from "../src/project.js"
import { Provider } from "../src/provider.js"
import { AbsolutePath } from "../src/schema.js"
import { SessionAttempt } from "../src/session-attempt.js"

describe("Session.Info JSON transport", () => {
  test("omits absent optional fields instead of serializing null", () => {
    const info = Session.Info.make({
      id: Session.ID.make("ses_transport_optional"),
      mode: "custom",
      presetCategoryId: undefined,
      slug: "transport-optional",
      version: "test",
      parentID: undefined,
      projectID: Project.ID.make("global"),
      agent: Agent.ID.make("meta"),
      model: undefined,
      cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      time: {
        created: DateTime.makeUnsafe(1_700_000_000_000),
        updated: DateTime.makeUnsafe(1_700_000_000_000),
        archived: undefined,
      },
      title: "Transport optional",
      location: { directory: AbsolutePath.make("/tmp/transport-optional"), workspaceID: undefined },
      subpath: undefined,
      attended: undefined,
      permissionTier: "propose",
      revert: undefined,
      summary: undefined,
    })

    const encoded = Schema.encodeUnknownSync(Schema.toCodecJson(Session.Info))(info)
    expect(encoded).toEqual({
      id: "ses_transport_optional",
      mode: "custom",
      slug: "transport-optional",
      version: "test",
      projectID: Project.ID.make("global"),
      agent: Agent.ID.make("meta"),
      cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      time: { created: 1_700_000_000_000, updated: 1_700_000_000_000 },
      title: "Transport optional",
      location: { directory: "/tmp/transport-optional" },
      permissionTier: "propose",
    })
  })
})

describe("SessionAttempt optional inputEstimate and window", () => {
  test("decodes historical records missing inputEstimate and window and omits undefined on encode", () => {
    const legacyStarted = Schema.decodeUnknownSync(Schema.toCodecJson(SessionAttempt.Started))({
      ordinal: 0,
      attemptID: "gatt_legacy",
      agent: "build",
      selection: { providerID: "anthropic", id: "claude-opus-4-6" },
      model: { providerID: "anthropic", id: "claude-opus-4-6" },
      apiModelID: "claude-opus-4-6",
      quote: { status: "unknown" },
      goalRefs: [],
      transition: "initial",
      started: 1000,
    })
    expect(legacyStarted.inputEstimate).toBeUndefined()
    const encodedStarted = Schema.encodeSync(SessionAttempt.Started)(legacyStarted)
    expect("inputEstimate" in encodedStarted).toBe(false)

    const legacyTerminal = Schema.decodeUnknownSync(Schema.toCodecJson(SessionAttempt.Terminal))({
      status: "completed",
      ended: 2000,
      outputStarted: true,
      usage: { input: 100, output: 30, reasoning: 10, cache: { read: 100, write: 10 } },
    })
    expect(legacyTerminal.window).toBeUndefined()
    const encodedTerminal = Schema.encodeSync(SessionAttempt.Terminal)(legacyTerminal)
    expect("window" in encodedTerminal).toBe(false)

    const withFields = new SessionAttempt.Started({
      ordinal: 0,
      attemptID: "gatt_new",
      agent: Agent.ID.make("build"),
      selection: { providerID: Provider.ID.make("anthropic"), id: Model.ID.make("claude-opus-4-6") },
      model: { providerID: Provider.ID.make("anthropic"), id: Model.ID.make("claude-opus-4-6") },
      apiModelID: "claude-opus-4-6",
      quote: { status: "unknown" },
      goalRefs: [],
      transition: "initial",
      inputEstimate: new SessionAttempt.InputEstimate({
        categories: [
          new SessionAttempt.InputCategoryEstimate({
            category: "messages",
            estimatedTokens: 42,
            itemCount: 1,
          }),
        ],
      }),
      started: 1000,
    })
    const roundTripped = Schema.decodeUnknownSync(Schema.toCodecJson(SessionAttempt.Started))(
      Schema.encodeSync(Schema.toCodecJson(SessionAttempt.Started))(withFields),
    )
    expect(roundTripped.inputEstimate?.categories[0]?.estimatedTokens).toBe(42)
  })
})
