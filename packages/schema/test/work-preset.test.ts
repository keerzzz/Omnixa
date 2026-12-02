import { describe, expect, test } from "bun:test"
import { Schema } from "effect"
import { WorkPreset } from "../src/work-preset.js"

const validPreset = {
  id: "storyboard-video",
  revision: "a1".repeat(32),
  title: "视频分镜脚本",
  category: "video-creation",
  description: "把视频创意拆解为可拍摄的分镜脚本",
  guided: true,
  guidance: "你是资深分镜师，请帮用户把视频创意拆解为可拍摄的分镜脚本。",
  questions: [
    { key: "topic", prompt: "视频主题是什么？", required: true },
    { key: "style", prompt: "希望什么风格？", required: false, options: ["写实", "动画", "纪录片"] },
  ],
  outputType: "mixed",
  artifact: { title: "分镜脚本", filename: "storyboard.md" },
}

describe("WorkPreset.Preset", () => {
  test("validates a valid preset", () => {
    const s = Schema.decodeUnknownSync(WorkPreset.Preset)(validPreset)
    expect(s.id).toBe("storyboard-video")
    expect(s.revision).toBe(Schema.decodeSync(WorkPreset.Revision)("a1".repeat(32)))
    expect(s.category).toBe("video-creation")
    expect(s.questions.length).toBe(2)
    expect(s.artifact.filename).toBe("storyboard.md")
  })

  test("rejects unknown category", () => {
    expect(() => Schema.decodeUnknownSync(WorkPreset.Preset)({ ...validPreset, category: "bogus" })).toThrow()
  })

  test("rejects unknown outputType", () => {
    expect(() => Schema.decodeUnknownSync(WorkPreset.Preset)({ ...validPreset, outputType: "exe" })).toThrow()
  })

  test("rejects a non-digest revision", () => {
    expect(() => Schema.decodeUnknownSync(WorkPreset.Preset)({ ...validPreset, revision: "not-a-revision" })).toThrow()
  })

  test("rejects missing required field", () => {
    const { id: _id, ...rest } = validPreset
    expect(() => Schema.decodeUnknownSync(WorkPreset.Preset)(rest)).toThrow()
  })

  test("rejects non-boolean guided", () => {
    expect(() => Schema.decodeUnknownSync(WorkPreset.Preset)({ ...validPreset, guided: "yes" })).toThrow()
  })

  test("rejects question with non-string prompt", () => {
    expect(() =>
      Schema.decodeUnknownSync(WorkPreset.Preset)({
        ...validPreset,
        questions: [{ key: "topic", prompt: 42, required: true }],
      }),
    ).toThrow()
  })

  test("rejects artifact without filename", () => {
    const { filename: _filename, ...artifact } = validPreset.artifact
    expect(() => Schema.decodeUnknownSync(WorkPreset.Preset)({ ...validPreset, artifact })).toThrow()
  })
})

describe("WorkContract.Snapshot", () => {
  test("accepts a versioned preset snapshot with its output contract", async () => {
    const { WorkContract } = await import("../src/work-contract.js")
    const decoded = Schema.decodeUnknownSync(WorkContract.Snapshot)({
      source: "preset",
      contractVersion: 1,
      presetID: "storyboard-video",
      revision: "a1".repeat(32),
      output: {
        outputType: "mixed",
        artifact: { title: "分镜脚本", filename: "storyboard.md" },
      },
    })
    expect(decoded.source).toBe("preset")
    expect(decoded.contractVersion).toBe(1)
  })
})

describe("W1 Work workspace schemas", () => {
  test("WorkPreset rejects linkedAssets outside the 6 Composition.AssetRef kinds", () => {
    expect(() =>
      Schema.decodeUnknownSync(WorkPreset.Preset)({
        ...validPreset,
        linkedAssets: [{ kind: "plugin", relativePath: "foo.ts", revision: "a1".repeat(32) }],
      }),
    ).toThrow()
    expect(() =>
      Schema.decodeUnknownSync(WorkPreset.Preset)({
        ...validPreset,
        linkedAssets: [{ kind: "custom-profile", relativePath: "foo.md", revision: "a1".repeat(32) }],
      }),
    ).toThrow()
    const valid = Schema.decodeUnknownSync(WorkPreset.Preset)({
      ...validPreset,
      recommendedAgent: "meta",
      requireReview: true,
      origin: "project",
      relativePath: "custom.md",
      pinned: true,
      enabled: false,
      linkedAssets: [{ kind: "prompt", relativePath: "p.md", revision: "a1".repeat(32) }],
    })
    expect(valid.recommendedAgent).toBe("meta")
    expect(valid.requireReview).toBe(true)
    expect(valid.origin).toBe("project")
    expect(valid.linkedAssets).toHaveLength(1)
  })

  test("WorkPreset ListResult, ApplyInput, RemoveInput, PreferenceInput decode cleanly", () => {
    const apply = Schema.decodeUnknownSync(WorkPreset.ApplyInput)({
      scope: "location",
      candidate: {
        id: "my-preset",
        title: "My Preset",
        category: "it-development",
        description: "Desc",
        guided: false,
        guidance: "Write a clean doc.",
        questions: [],
        outputType: "markdown",
        artifact: { title: "Doc", filename: "doc.md" },
      },
      overwrite: false,
    })
    expect(apply.candidate.id).toBe("my-preset")

    const remove = Schema.decodeUnknownSync(WorkPreset.RemoveInput)({
      scope: "project",
      relativePath: "my-preset.md",
      baseRevision: "b2".repeat(32),
    })
    expect(remove.scope).toBe("project")

    const pref = Schema.decodeUnknownSync(WorkPreset.PreferenceInput)({
      id: "my-preset",
      scope: "global",
      pinned: true,
      enabled: false,
    })
    expect(pref.pinned).toBe(true)

    const list = Schema.decodeUnknownSync(WorkPreset.ListResult)({
      presets: [validPreset],
      invalid: [
        {
          scope: "location",
          relativePath: "bad.md",
          errorTag: "bad_frontmatter",
          message: "Missing title",
        },
      ],
    })
    expect(list.presets).toHaveLength(1)
    expect(list.invalid).toHaveLength(1)
  })

  test("WorkArtifact and WorkReview schemas validate W1 contracts", async () => {
    const { WorkArtifact } = await import("../src/work-artifact.js")
    const { WorkReview } = await import("../src/work-review.js")
    const { WorkContract } = await import("../src/work-contract.js")
    const { PromptInput } = await import("../src/prompt-input.js")
    const { Session } = await import("../src/session.js")

    const applyInput = Schema.decodeUnknownSync(WorkArtifact.ApplyInput)({
      messageID: "msg_123",
      expectedContentDigest: "c3".repeat(32),
      title: "PRD",
      relativePath: "PRD.md",
      overwrite: true,
      expectedFileDigest: "d4".repeat(32),
      expectedReviewRevision: "c3".repeat(32),
      clientIntentID: "intent-1",
    })
    expect(applyInput.clientIntentID).toBe("intent-1")

    const transition = Schema.decodeUnknownSync(WorkReview.TransitionInput)({
      action: "approve",
      messageID: "msg_123",
      expectedCandidateDigest: "c3".repeat(32),
    })
    expect(transition.action).toBe("approve")

    const adoption = Schema.decodeUnknownSync(WorkContract.AdoptionInput)({
      source: "workflow",
      workflow: { kind: "workflow", relativePath: "wf.yaml", revision: "e5".repeat(32) },
    })
    expect(adoption.source).toBe("workflow")

    const frozen = Schema.decodeUnknownSync(WorkContract.FrozenSnapshot)({
      contract: {
        source: "ad-hoc",
        contractVersion: 1,
        recommendedAgent: "work-orchestrator",
        requireReview: false,
        linkedAssets: [],
      },
      prompts: [],
      skills: [],
      commands: [],
      mcps: [],
    })
    expect(frozen.contract.source).toBe("ad-hoc")

    const prompt = Schema.decodeUnknownSync(PromptInput.Prompt)({
      text: "Run workflow",
      workWorkflow: {
        kind: "run",
        workflow: { kind: "workflow", relativePath: "wf.yaml", revision: "e5".repeat(32) },
      },
    })
    expect(prompt.workWorkflow?.kind).toBe("run")

    const info = Schema.decodeUnknownSync(Session.Info)({
      id: "ses_1",
      projectID: "global",
      mode: "work",
      cost: 0,
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      time: { created: 0, updated: 0 },
      location: { directory: "/tmp" },
      workSummary: {
        deliveryState: "review_pending",
        candidateMessageID: "msg_123",
        candidateDigest: "c3".repeat(32),
        requireReview: true,
      },
    })
    expect(info.workSummary?.deliveryState).toBe("review_pending")
  })
})
