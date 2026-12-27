import { afterEach, beforeEach, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { IsolatedLinux } from "../../src/plugin/isolated-linux.js"

let directory: string
const unsupported = process.platform !== "linux" || process.arch !== "x64" || process.getuid?.() === 0

beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), "omnixa-isolated-linux-"))
})
afterEach(() => {
  function thaw(directory: string) {
    chmodSync(directory, 0o700)
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) thaw(path.join(directory, entry.name))
    }
  }
  thaw(directory)
  rmSync(directory, { recursive: true, force: true })
})

function tree(name: string, contents: Record<string, string>): IsolatedLinux.ReadonlyTree {
  const root = path.join(directory, name)
  mkdirSync(root)
  for (const [file, text] of Object.entries(contents)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), text, { mode: 0o444 })
  }
  function freeze(directory: string) {
    for (const entry of readdirSync(directory, { withFileTypes: true }))
      if (entry.isDirectory()) freeze(path.join(directory, entry.name))
    chmodSync(directory, 0o555)
  }
  freeze(root)
  return {
    directory: root,
    files: Object.entries(contents).map(([file, text]) => ({
      path: file,
      sha256: createHash("sha256").update(text).digest("hex"),
    })),
  }
}

function fixture(): IsolatedLinux.Input {
  const tool = path.join(directory, "trusted-planning-fixture")
  writeFileSync(tool, "planning-only resource; never executed", { mode: 0o555 })
  const program = { path: tool, sha256: createHash("sha256").update(readFileSync(tool)).digest("hex") }
  return {
    systemdRun: program,
    systemctl: program,
    bubblewrap: program,
    launcher: program,
    image: tree("image", {
      "runtime/bun": "trusted runtime",
      "runtime/bootstrap.mjs": "trusted bootstrap",
      "runtime/seal.so": "trusted seal",
    }),
    installation: tree("installation", { "server/index.js": "export default {}" }),
    entry: "server/index.js",
    assertCurrent: () => {},
  }
}

test.skipIf(unsupported)(
  "carrier plan binds exact read-only inputs and mandatory kernel/resource mechanisms",
  async () => {
    const input = fixture()
    const plan = await IsolatedLinux.prepareLinuxSandbox(input)
    expect(plan.unit).toMatch(/^omnixa-plugin-[a-f0-9-]+\.scope$/)
    expect(plan.environment).toEqual({
      PATH: "/usr/bin:/bin",
      XDG_RUNTIME_DIR: `/run/user/${process.getuid?.()}`,
      DBUS_SESSION_BUS_ADDRESS: `unix:path=/run/user/${process.getuid?.()}/bus`,
    })
    expect(plan.args[plan.args.indexOf("HOME") + 1]).toBe("/home")
    expect(plan.args[plan.args.indexOf("TMPDIR") + 1]).toBe("/tmp")
    expect(plan.args).toContain("MemoryMax=512M")
    expect(plan.args).toContain("MemorySwapMax=0")
    expect(plan.args).toContain("TasksMax=64")
    expect(plan.args).toContain("CPUQuota=100%")
    for (const flag of [
      "--unshare-user",
      "--unshare-pid",
      "--unshare-net",
      "--unshare-ipc",
      "--unshare-uts",
      "--unshare-cgroup",
      "--disable-userns",
      "--assert-userns-disabled",
      "--clearenv",
      "--seccomp",
    ])
      expect(plan.args).toContain(flag)
    expect(plan.args.slice(plan.args.indexOf("--ro-bind"), plan.args.indexOf("--ro-bind") + 6)).toEqual([
      "--ro-bind",
      input.image.directory,
      "/",
      "--ro-bind",
      input.installation.directory,
      "/install",
    ])
    expect(plan.args.slice(plan.args.indexOf("--size"), plan.args.indexOf("--size") + 4)).toEqual([
      "--size",
      "67108864",
      "--tmpfs",
      "/tmp",
    ])
    expect(plan.args.slice(-7)).toEqual([
      "3",
      "--",
      "/runtime/bun",
      "--no-env-file",
      "--no-macros",
      "/runtime/bootstrap.mjs",
      "/install/server/index.js",
    ])
    expect(plan.args).not.toContain("--bind")
    expect(plan.args).not.toContain("--dev")
    expect(plan.args).not.toContain("/bin/sh")
    expect(plan.args).not.toContain("--unshare-cgroup-try")
  },
)

test.skipIf(unsupported)("missing or replaced trusted resources refuse before any launcher executes", async () => {
  const input = fixture()
  await expect(
    IsolatedLinux.launch({ ...input, launcher: { ...input.launcher, path: path.join(directory, "missing") } }),
  ).rejects.toMatchObject({ message: "server_isolation_unavailable", reason: "resources" })
  await expect(
    IsolatedLinux.prepareLinuxSandbox({ ...input, bubblewrap: { ...input.bubblewrap, sha256: "0".repeat(64) } }),
  ).rejects.toMatchObject({ reason: "resources" })
  chmodSync(input.launcher.path, 0o577)
  await expect(IsolatedLinux.prepareLinuxSandbox(input)).rejects.toMatchObject({ reason: "resources" })
})

test.skipIf(unsupported)(
  "the carrier rejects writable trees, omitted files, extra files and symlink entries",
  async () => {
    const input = fixture()
    chmodSync(input.installation.directory, 0o755)
    await expect(IsolatedLinux.prepareLinuxSandbox(input)).rejects.toMatchObject({ reason: "resources" })
    chmodSync(input.installation.directory, 0o555)
    await expect(
      IsolatedLinux.prepareLinuxSandbox({ ...input, installation: { ...input.installation, files: [] } }),
    ).rejects.toMatchObject({ reason: "resources" })
    chmodSync(input.installation.directory, 0o755)
    writeFileSync(path.join(input.installation.directory, "extra"), "unlisted", { mode: 0o444 })
    chmodSync(input.installation.directory, 0o555)
    await expect(IsolatedLinux.prepareLinuxSandbox(input)).rejects.toMatchObject({ reason: "resources" })
    chmodSync(input.installation.directory, 0o755)
    rmSync(path.join(input.installation.directory, "extra"))
    symlinkSync("/etc/hostname", path.join(input.installation.directory, "escape"))
    chmodSync(input.installation.directory, 0o555)
    await expect(IsolatedLinux.prepareLinuxSandbox(input)).rejects.toMatchObject({ reason: "resources" })
  },
)

test.skipIf(unsupported)("entry and image declarations cannot expand the filesystem to host resources", async () => {
  const input = fixture()
  for (const entry of ["../host.js", "/etc/passwd", "server/../index.js", "server\\index.js", "server/missing.js"])
    await expect(IsolatedLinux.prepareLinuxSandbox({ ...input, entry })).rejects.toMatchObject({ reason: "resources" })
  await expect(
    IsolatedLinux.prepareLinuxSandbox({
      ...input,
      image: { ...input.image, files: [...input.image.files, input.image.files[0]] },
    }),
  ).rejects.toMatchObject({ reason: "resources" })
  await expect(
    IsolatedLinux.prepareLinuxSandbox({
      ...input,
      image: { ...input.image, files: input.image.files.filter((file) => file.path !== "runtime/seal.so") },
    }),
  ).rejects.toMatchObject({ reason: "resources" })
  const wrongImage = tree("wrong-image", {
    "runtime/bun": "runtime",
    "runtime/bootstrap.mjs": "bootstrap",
    "runtime/seal.so": "seal",
    "home/secret": "ambient host input",
  })
  await expect(IsolatedLinux.prepareLinuxSandbox({ ...input, image: wrongImage })).rejects.toMatchObject({
    reason: "resources",
  })
})

test.skipIf(unsupported)("owning authority is checked before preparation and after input verification", async () => {
  const input = fixture()
  await expect(
    IsolatedLinux.prepareLinuxSandbox({
      ...input,
      assertCurrent: () => {
        throw new Error("revoked")
      },
    }),
  ).rejects.toThrow("revoked")
  let calls = 0
  await expect(
    IsolatedLinux.prepareLinuxSandbox({
      ...input,
      assertCurrent: () => {
        if (++calls === 2) throw new Error("revokedAfterRead")
      },
    }),
  ).rejects.toThrow("revokedAfterRead")
  expect(calls).toBe(2)
})
