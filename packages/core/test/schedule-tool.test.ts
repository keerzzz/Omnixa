import { describe, expect, test } from "bun:test"
import { Schema } from "effect"
import { Schedule } from "@omnixa/schema/schedule"
import { ScheduleTool } from "../src/tool/plugin/schedule"

describe("ScheduleTool.Input normalization and JSON Schema", () => {
  test("does not expose raw Composition.Snapshot trees in LLM JSON Schema", () => {
    const doc = Schema.toJsonSchemaDocument(ScheduleTool.Input, { onExcessProperty: "error" })
    const serialized = JSON.stringify(doc)
    expect(serialized).not.toContain("expectedPlanDigest")
    expect(serialized).not.toContain('"composition"')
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
