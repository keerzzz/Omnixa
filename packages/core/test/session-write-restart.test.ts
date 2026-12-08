import { expect, test } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { Composition } from "@omnixa/schema/composition"
import { Session } from "@omnixa/schema/session"
import { SessionMessage } from "@omnixa/schema/session-message"
import { SessionTask } from "@omnixa/schema/session-task"
import { Shell } from "@omnixa/schema/shell"
import { Schema } from "effect"
import { tmpdir } from "./fixture/tmpdir"

for (const boundary of ["before-write", "after-write", "after-settlement"]) {
  test(`restart reconciles the original file call at ${boundary} without replaying its write`, async () => {
    await using dir = await tmpdir()
    const file = path.join(dir.path, "project", "effect.txt")
    await fs.mkdir(path.dirname(file))
    await Bun.write(file, "before\n")
    await Bun.write(path.join(dir.path, "writes"), "")
    for (const phase of [boundary, "recover"]) {
      const child = Bun.spawn(
        [process.execPath, path.join(import.meta.dir, "fixture/write-restart.ts"), dir.path, phase],
        {
          env: {
            ...process.env,
            XDG_DATA_HOME: path.join(dir.path, "data"),
            XDG_STATE_HOME: path.join(dir.path, "state"),
          },
          stdout: "pipe",
          stderr: "pipe",
          signal: AbortSignal.timeout(30000),
        },
      )
      const [exit, out, err] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ])
      expect(exit, `${phase}: ${out}\n${err}`).toBe(phase === "recover" ? 0 : 73)
      expect(await Bun.file(file).text()).toBe(boundary === "before-write" ? "before\n" : "after\n")
      expect(await Bun.file(path.join(dir.path, "writes")).text()).toBe(boundary === "before-write" ? "" : "write\n")
    }
    const report = await Bun.file(path.join(dir.path, "report.json")).json()
    const settled = boundary === "after-settlement"
    expect(report.before).toEqual([
      expect.objectContaining({
        id: "file-call",
        state: expect.objectContaining({ status: settled ? "completed" : "running" }),
      }),
    ])
    expect(report.after).toHaveLength(1)
    expect(report.after[0]).toMatchObject({ id: "file-call", messageID: report.before[0].messageID })
    expect(report.claimed).toEqual([])
    expect(report.requests).toHaveLength(1)
    if (settled) {
      expect(report.after).toEqual(report.before)
      expect(JSON.stringify(report.requests)).toContain("Wrote file successfully")
      return
    }
    expect(report.after[0].state).toMatchObject({
      status: "error",
      error: { type: "aborted", message: expect.stringContaining("outcome is unknown") },
    })
    expect(JSON.stringify(report.requests)).toContain("outcome is unknown")
  }, 70000)
}

test("F3 actual process restart preserves passed and failed command acceptance, original sources and digest without rerunning", async () => {
  await using dir = await tmpdir()
  const project = path.join(dir.path, "project")
  await fs.mkdir(project)
  await Bun.write(path.join(project, "executions.txt"), "")
  await Bun.write(
    path.join(project, "check.mjs"),
    [
      'import { appendFile } from "node:fs/promises"',
      'const input = await Bun.file("acceptance-input.json").json()',
      'await appendFile("executions.txt", String(input.exit) + "\\n")',
      'console.log("Acceptance exit " + input.exit)',
      "process.exit(input.exit)",
    ].join("\n"),
  )
  for (const phase of ["operation-seed", "operation-recover"]) {
    const child = Bun.spawn(
      [process.execPath, path.join(import.meta.dir, "fixture/write-restart.ts"), dir.path, phase],
      {
        env: {
          ...process.env,
          // The receipt must retain code 7. PowerShell -Command maps a native nonzero code to 1.
          SHELL: process.platform === "win32" ? (process.env.ComSpec ?? "cmd.exe") : "/bin/sh",
          OMNIXA_CUSTOM_MODE: "true",
          XDG_DATA_HOME: path.join(dir.path, "data"),
          XDG_STATE_HOME: path.join(dir.path, "state"),
        },
        stdout: "pipe",
        stderr: "pipe",
        signal: AbortSignal.timeout(45_000),
      },
    )
    const [exit, out, err] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ])
    expect(exit, `${phase}: ${out}\n${err}`).toBe(phase === "operation-seed" ? 73 : 0)
    expect(await Bun.file(path.join(project, "executions.txt")).text()).toBe("0\n7\n")
    if (phase === "operation-seed") {
      // A changed file after the first process exits must not replace its persisted acceptance.
      await Bun.write(path.join(project, "check.mjs"), 'throw new Error("A settled operation was executed again")\n')
      await Bun.write(path.join(project, "acceptance-input.json"), JSON.stringify({ exit: 0 }))
    }
  }
  const decode = Schema.decodeUnknownSync(
    Schema.Struct({
      pid: Schema.Number,
      database: Schema.Array(Schema.Struct({ seq: Schema.Number, name: Schema.String, file: Schema.String })),
      snapshotDigest: Composition.Digest,
      before: Schema.Array(SessionTask.OperationInfo),
      operations: Schema.Array(SessionTask.OperationInfo),
      tasks: Schema.Array(SessionTask.Info),
      receipts: Schema.Array(
        Schema.Struct({
          inputID: SessionMessage.ID,
          source: Schema.Struct({ sessionID: Session.ID, messageID: SessionMessage.ID, id: Schema.String }),
          settled: Schema.Boolean,
          ambiguous: Schema.Boolean,
          executed: Schema.Boolean,
          commandResult: Shell.CommandResult,
        }),
      ),
      settlementEventIDs: Schema.Array(Schema.String),
      requests: Schema.Number,
      approvalCount: Schema.Number,
      executions: Schema.String,
    }),
  )
  const seeded = decode(await Bun.file(path.join(dir.path, "operation-seed.json")).json())
  const recovered = decode(await Bun.file(path.join(dir.path, "operation-recover.json")).json())
  expect(recovered.pid).not.toBe(seeded.pid)
  for (const report of [seeded, recovered]) {
    expect(report.database.find((database) => database.name === "main")?.file).toBe(path.join(dir.path, "recovery.db"))
    expect(report.operations).toHaveLength(2)
    expect(report.tasks).toHaveLength(2)
    expect(new Set(report.operations.map((operation) => operation.taskID)).size).toBe(2)
    expect(report.settlementEventIDs).toHaveLength(2)
    expect(report.executions).toBe("0\n7\n")
    expect(report.receipts.map((receipt) => receipt.commandResult.exit).toSorted()).toEqual([0, 7])
    expect(report.operations.map((operation) => operation.result?.verification?.status).toSorted()).toEqual([
      "failed",
      "passed",
    ])
    for (const operation of report.operations) {
      expect(operation.phase).toBe("settled")
      if (operation.taskID === undefined || operation.taskRevision === undefined || operation.result === undefined)
        throw new Error("A settled admitted operation must retain its Task identity and result")
      expect(operation.taskID).toMatch(/^tsk_/)
      expect(operation.sourceSettlement).toBe("settled")
      expect(report.tasks.find((task) => task.id === operation.taskID)).toMatchObject({
        sessionID: operation.sourceSessionID,
        status: "completed",
        revision: operation.taskRevision + 1,
        outputDigest: operation.result.text,
        operationRef: { sourceSessionID: operation.sourceSessionID, operationID: operation.operationID },
      })
      expect(operation.source.type).toBe("user_coordination")
      expect(operation.source).not.toHaveProperty("messageID")
      expect(operation.request.acceptance).toEqual([
        { kind: "command", claim: "The exact local check succeeds", command: "bun check.mjs", cwd: "." },
      ])
      expect(operation.result?.digest).toMatch(/^[a-f0-9]{64}$/)
      expect(operation.result?.verification?.compositionDigest).toBe(report.snapshotDigest)
      expect(operation.result?.sharedInputs).toEqual([operation.inputID])
      const receipt = report.receipts.find((receipt) => receipt.inputID === operation.inputID)
      expect(receipt).toMatchObject({
        settled: true,
        ambiguous: false,
        executed: false,
        commandResult: { command: "bun check.mjs", cwd: project },
      })
      expect(operation.result?.verification?.claims[0]?.source).toEqual(receipt?.source)
      expect(operation.result?.verification?.claims[0]?.exit).toBe(receipt?.commandResult.exit)
    }
  }
  expect(seeded.requests).toBeGreaterThan(0)
  expect(seeded.approvalCount).toBeGreaterThan(0)
  expect(recovered.approvalCount).toBe(0)
  expect(recovered.requests).toBe(0)
  expect(recovered.before).toEqual(seeded.operations)
  expect(recovered.operations).toEqual(seeded.operations)
  expect(recovered.tasks).toEqual(seeded.tasks)
  expect(recovered.receipts).toEqual(seeded.receipts)
  expect(recovered.snapshotDigest).toBe(seeded.snapshotDigest)
  expect(recovered.settlementEventIDs).toEqual(seeded.settlementEventIDs)
  console.info("CLOSURE_RESTART_EVIDENCE " + JSON.stringify({ seeded, recovered }))
}, 100_000)
