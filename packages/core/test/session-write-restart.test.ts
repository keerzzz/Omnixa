import { expect, test } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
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
