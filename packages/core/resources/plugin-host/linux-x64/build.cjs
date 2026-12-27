const { execFileSync } = require("node:child_process")
const { createHash } = require("node:crypto")
const {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} = require("node:fs")
const path = require("node:path")

// Packaging-only tool: all inputs must be reviewed host resources, never an extension-supplied runtime.
const [output, bun, bootstrap] = process.argv.slice(2)
if (
  process.platform !== "linux" ||
  process.arch !== "x64" ||
  ![output, bun, bootstrap].every((file) => file && path.isAbsolute(file))
)
  throw new Error("usage: node build.cjs ABS_OUTPUT ABS_TRUSTED_BUN ABS_BUNDLED_BOOTSTRAP")
if (existsSync(output)) throw new Error("outputExists")
const root = path.join(output, "image")
mkdirSync(path.join(root, "runtime"), { recursive: true, mode: 0o700 })
for (const directory of ["lib/x86_64-linux-gnu", "lib64", "install", "home", "tmp", "proc", "dev"])
  mkdirSync(path.join(root, directory), { recursive: true, mode: 0o700 })
const source = path.join(__dirname, "sandbox.c")
const environment = { PATH: "/usr/bin:/bin", LC_ALL: "C" }
const common = [
  "-O2",
  "-Wall",
  "-Wextra",
  "-Werror",
  "-D_FORTIFY_SOURCE=2",
  "-fstack-protector-strong",
  "-Wl,-z,relro,-z,now",
]
execFileSync("/usr/bin/cc", [...common, "-fPIE", "-pie", source, "-o", path.join(output, "launcher")], {
  env: environment,
  stdio: "inherit",
})
execFileSync(
  "/usr/bin/cc",
  [...common, "-fPIC", "-shared", "-DOMNIXA_SEAL_LIBRARY", source, "-o", path.join(root, "runtime/seal.so")],
  { env: environment, stdio: "inherit" },
)
copyFileSync(bun, path.join(root, "runtime/bun"))
copyFileSync(bootstrap, path.join(root, "runtime/bootstrap.mjs"))
// An explicit minimal glibc image, matching the first Linux x64 carrier. Missing dependencies fail at startup.
for (const library of ["libc.so.6", "libpthread.so.0", "libdl.so.2", "libm.so.6"])
  copyFileSync(realpathSync(`/lib/x86_64-linux-gnu/${library}`), path.join(root, "lib/x86_64-linux-gnu", library))
copyFileSync(realpathSync("/lib64/ld-linux-x86-64.so.2"), path.join(root, "lib64/ld-linux-x86-64.so.2"))
for (const device of ["null", "zero", "random", "urandom"])
  writeFileSync(path.join(root, "dev", device), "", { mode: 0o444 })
const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex")
const files = []
function freeze(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      freeze(file)
      continue
    }
    if (!lstatSync(file).isFile()) throw new Error("invalidResource")
    chmodSync(
      file,
      ["runtime/bun", "lib64/ld-linux-x86-64.so.2"].some((name) => file === path.join(root, name)) ? 0o555 : 0o444,
    )
    files.push({ path: path.relative(root, file).split(path.sep).join("/"), sha256: sha256(file) })
  }
  chmodSync(directory, 0o555)
}
freeze(root)
chmodSync(path.join(output, "launcher"), 0o555)
const program = (file) => ({ path: realpathSync(file), sha256: sha256(realpathSync(file)) })
writeFileSync(
  path.join(output, "resources.json"),
  JSON.stringify(
    {
      systemdRun: program("/usr/bin/systemd-run"),
      systemctl: program("/usr/bin/systemctl"),
      bubblewrap: program("/usr/bin/bwrap"),
      launcher: program(path.join(output, "launcher")),
      image: { directory: realpathSync(root), files },
    },
    null,
    2,
  ) + "\n",
  { mode: 0o400 },
)
