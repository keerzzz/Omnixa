import { expect, spyOn, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import { SandboxOS } from "@omnixa/core/sandbox/os"
import { SandboxPolicy } from "@omnixa/core/sandbox/policy"
import { tmpdir } from "./fixture/tmpdir"

test("bwrap masks nested files when distinct 64-bit directory inodes round to the same number", async () => {
  await using tmp = await tmpdir()
  const nested = path.join(tmp.path, "nested")
  const secret = path.join(nested, "private.txt")
  await fs.promises.mkdir(nested)
  await Bun.write(secret, "SYNTHETIC_SECRET")

  // Real directories rarely expose large inodes locally; model the NTFS identity at the stat boundary.
  const inodes = new Map([
    [tmp.path, 9_007_199_254_740_992n],
    [nested, 9_007_199_254_740_993n],
  ])
  const original = fs.statSync
  const filesystem: { statSync: (...args: Parameters<typeof fs.statSync>) => ReturnType<typeof fs.statSync> } = fs
  const stat = spyOn(filesystem, "statSync").mockImplementation((target, options) => {
    const result = original(target, options)
    const inode = inodes.get(String(target))
    if (!result || inode === undefined) return result
    return Object.assign(result, { ino: options?.bigint ? inode : Number(inode) })
  })

  try {
    const wrapped = SandboxOS.wrapCommand({
      backend: { available: true, kind: "bwrap", binary: "/usr/bin/bwrap" },
      policy: {
        ...SandboxPolicy.resolve([]),
        mode: "workspace-write",
        filesystem: { denyRead: ["**/private.txt"], allowRead: [], allowWrite: [], denyWrite: [] },
      },
      command: "/bin/sh",
      args: ["-c", "echo ok"],
      cwd: tmp.path,
      env: {},
      workspaceRoots: [tmp.path],
      home: path.join(tmp.path, "home"),
    })

    expect(
      wrapped.args.some(
        (arg, i) => arg === "--ro-bind" && wrapped.args[i + 1] === "/dev/null" && wrapped.args[i + 2] === secret,
      ),
    ).toBe(true)
  } finally {
    stat.mockRestore()
  }
})
