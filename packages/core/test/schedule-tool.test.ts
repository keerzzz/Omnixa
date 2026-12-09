import { describe, expect, test } from "bun:test"
import { Schema } from "effect"
import { Schedule } from "@omnixa/schema/schedule"
import { ScheduleTool } from "../src/tool/plugin/schedule"

describe("ScheduleTool.Input normalization and JSON Schema", () => {
  test("does not expose raw Composition.Snapshot trees in LLM JSON Schema", () => {
    const doc = Schema.toJsonSchemaDocument(ScheduleTool.Input, { onExcessProperty: "error" })
    const serialized = JSON.stringify(doc)
    expect(serialized).toContain("expectedPlanDigest")
    expect(serialized).toContain('"acceptance"')
    expect(serialized).toContain('"verifier"')
    expect(serialized).not.toContain('"manifestHash"')
    expect(serialized).not.toContain('"outputDigest"')
    expect(serialized).toContain('"composition"')
    expect(serialized).not.toContain("Composition.Snapshot")
    expect(serialized).not.toContain("SnapshotData")
    expect(serialized).not.toContain('"capture"')
    expect(Buffer.byteLength(serialized)).toBeLessThan(64 * 1024)
  })

  test("preserves mechanical acceptance through create and edit tool inputs and public JSON codecs", () => {
    const executionPolicy = {
      delivery: "queue",
      missed: "catch_up",
      acceptance: [
        { kind: "command", claim: "Run the exact check", command: "bun check.ts", cwd: "." },
        {
          kind: "verifier",
          claim: "Check the changed package",
          files: ["packages/sample/input.ts"],
          packages: [{ directory: "packages/sample", script: "tsgo --noEmit" }],
        },
      ],
    }
    const create = Schema.decodeUnknownSync(ScheduleTool.Input)({
      action: "create",
      kind: "prompt",
      content: "Check saved work",
      dueAt: "1796386394195",
      timezone: "UTC",
      target: { policy: "existing", sessionID: "ses_schedule_target" },
      executionPolicy,
    })
    const edit = Schema.decodeUnknownSync(ScheduleTool.Input)({
      action: "edit",
      scheduleID: "sch_schedule_acceptance",
      expectedRevision: "2",
      executionPolicy,
    })
    expect(create).toMatchObject({ executionPolicy })
    expect(edit).toMatchObject({ executionPolicy, expectedRevision: 2 })
    const codec = Schema.toCodecJson(ScheduleTool.Input)
    expect(Schema.decodeUnknownSync(codec)(Schema.encodeSync(codec)(create))).toEqual(create)
    expect(Schema.decodeUnknownSync(codec)(Schema.encodeSync(codec)(edit))).toEqual(edit)
    const policy = Schema.decodeUnknownSync(Schedule.ExecutionPolicy)(executionPolicy)
    const canonical = Schema.toCodecJson(Schedule.ExecutionPolicy)
    expect(Schema.decodeUnknownSync(canonical)(Schema.encodeSync(canonical)(policy))).toEqual(policy)
  })

  test("rejects empty or incomplete acceptance rather than admitting an unbounded verifier claim", () => {
    const create = {
      action: "create",
      kind: "prompt",
      content: "Check saved work",
      dueAt: 1796386394195,
      timezone: "UTC",
      target: { policy: "existing", sessionID: "ses_schedule_target" },
    }
    for (const acceptance of [
      [],
      [{ kind: "command", claim: "Exact command", command: "bun check.ts" }],
      [{ kind: "verifier", claim: "No files", files: [], packages: [{ directory: "." }] }],
      [{ kind: "verifier", claim: "No package", files: ["input.ts"], packages: [] }],
    ]) {
      expect(() =>
        Schema.decodeUnknownSync(ScheduleTool.Input)({
          ...create,
          executionPolicy: { delivery: "queue", missed: "catch_up", acceptance },
        }),
      ).toThrow()
    }
  })

  test("normalizes stringified integer dueAt and stringified boolean recurrence.enabled from LLM calls", () => {
    const decoded = Schema.decodeUnknownSync(ScheduleTool.Input)({
      action: "create",
      kind: "reminder",
      content: "⏰ 闹钟：2 分钟后你有事要处理",
      dueAt: "1796386394195",
      timezone: "Asia/Shanghai",
      executionPolicy: {
        delivery: "queue",
        missed: "catch_up",
      },
      recurrence: {
        cron: "0 0 1 1 *",
        enabled: "false",
      },
    })

    expect(decoded).toEqual({
      action: "create",
      kind: "reminder",
      content: "⏰ 闹钟：2 分钟后你有事要处理",
      dueAt: 1796386394195,
      timezone: "Asia/Shanghai",
      executionPolicy: {
        delivery: "queue",
        missed: "catch_up",
      },
      recurrence: {
        cron: "0 0 1 1 *",
        enabled: false,
      },
    })
  })

  test("coerces stringified expectedRevision on mutations and rejects malformed integers or booleans", () => {
    const pause = Schema.decodeUnknownSync(ScheduleTool.Input)({
      action: "pause",
      scheduleID: "sch_01JTESTSCHEDULE0000001",
      expectedRevision: "3",
    })
    expect(pause).toEqual({
      action: "pause",
      scheduleID: Schedule.ID.make("sch_01JTESTSCHEDULE0000001"),
      expectedRevision: 3,
    })

    expect(() =>
      Schema.decodeUnknownSync(ScheduleTool.Input)({
        action: "create",
        kind: "reminder",
        content: "Bad dueAt",
        dueAt: "in-2-minutes",
        timezone: "UTC",
      }),
    ).toThrow()

    expect(() =>
      Schema.decodeUnknownSync(ScheduleTool.Input)({
        action: "create",
        kind: "reminder",
        content: "Zero dueAt",
        dueAt: "0",
        timezone: "UTC",
      }),
    ).toThrow()
  })
})
