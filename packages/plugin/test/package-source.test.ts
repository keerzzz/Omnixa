import assert from "node:assert/strict"
import { DatabaseSync } from "node:sqlite"
import { execFileSync } from "node:child_process"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { describe, it } from "node:test"
import { GuiExtension } from "@omnixa/schema/gui-extension"
import { inspectArchive } from "../src/package-archive.js"
import {
  buildDirectoryArchive,
  fetchGitArchive,
  isGitCommitOid,
  resolveGitReference,
  SourceError,
  verifyDirectorySnapshot,
} from "../src/package-source.js"
import { PackageStore } from "../src/package-store.js"

const hostVersion = "0.0.28"

async function tempDir(prefix: string) {
  return mkdtemp(path.join(tmpdir(), prefix))
}

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Synthetic Author",
      GIT_AUTHOR_EMAIL: "author@example.invalid",
      GIT_COMMITTER_NAME: "Synthetic Author",
      GIT_COMMITTER_EMAIL: "author@example.invalid",
    },
    encoding: "utf8",
  }).trim()
}

describe("package-source: directory, pure-source build, and Git sources", () => {
  it("builds a pure-source local directory without running package.json scripts or package.py", async () => {
    const dir = await tempDir("omnixa-src-dir-")
    const sentinel = path.join(dir, "EXECUTED_SCRIPT")
    try {
      await mkdir(path.join(dir, "src"), { recursive: true })
      await writeFile(
        path.join(dir, "package.json"),
        JSON.stringify({
          name: "pure-source-plugin",
          scripts: {
            preinstall: `touch ${sentinel}`,
            postinstall: `touch ${sentinel}`,
            build: `touch ${sentinel}`,
          },
        }),
      )
      await writeFile(path.join(dir, "package.py"), `raise RuntimeError("must never run")\n`)
      await writeFile(path.join(dir, "src/server.ts"), `throw new Error("legacy root server must not be guessed")\n`)
      await writeFile(
        path.join(dir, "src/helper.ts"),
        `export function greet(name: string): string { return "hello:" + name }\n`,
      )
      await writeFile(
        path.join(dir, "src/managed-server.ts"),
        [
          `import { Plugin } from "@omnixa/plugin"`,
          `import { greet } from "./helper"`,
          `export default Plugin.define({ id: "demo.pure", setup() { void greet("offline") } })`,
          ``,
        ].join("\n"),
      )
      await writeFile(
        path.join(dir, "src/renderer.ts"),
        [
          `import { SettingsPage } from "@omnixa/gui-extensions/sdk"`,
          `import { greet } from "./helper"`,
          `export default function setup(ctx: { add: (r: unknown, v: unknown) => void }) {`,
          `  ctx.add(SettingsPage, { id: "demo-pure", label: greet("ui"), pluginOnly: true, render: () => null })`,
          `}`,
          ``,
        ].join("\n"),
      )
      await writeFile(path.join(dir, "src/style.css"), `.demo-pure { color: var(--text-strong); }\n`)
      await writeFile(
        path.join(dir, "omnixa.package.json"),
        JSON.stringify({
          schema: "omnixa.local-package/1",
          id: "demo-pure",
          name: "Demo Pure Source",
          version: "0.1.0",
          hostVersion,
          capabilities: ["window.settings", "window.style", "server.rpc"],
          assets: [],
          imports: { renderer: ["@omnixa/gui-extensions/sdk"] },
          server: {
            id: "demo.pure",
            entry: "server/managed-server.js",
            imports: ["@omnixa/plugin"],
          },
          management: { page: "demo-pure", rpc: "demo.pure" },
          source: {
            renderer: "src/renderer.ts",
            server: "src/managed-server.ts",
            style: "src/style.css",
          },
        }),
      )

      const first = await buildDirectoryArchive(dir, { hostVersion })
      const second = await buildDirectoryArchive(dir, { hostVersion })
      assert.equal(first.builtFromSource, true)
      assert.equal(first.preview.contentDigest, second.preview.contentDigest)
      assert.equal(first.preview.origin?.kind, "directory")
      assert.deepEqual(first.preview.issues, ["executable"])
      assert.equal(
        first.preview.manifest.schema === "omnixa.local-package/1" &&
          GuiExtension.executableKind(first.preview.manifest),
        "managed",
      )
      assert.equal(GuiExtension.installable(first.preview), false)
      assert.equal(GuiExtension.installable(first.preview, first.preview.contentDigest), true)
      assert.equal(await Bun.file(sentinel).exists(), false)

      // Final archive must contain only compiled managed-server + helper, never legacy src/server.ts or package.py.
      const paths = first.preview.files.map((f) => f.path)
      assert.ok(paths.includes("renderer.cjs"))
      assert.ok(paths.includes("style.css"))
      assert.ok(paths.includes("server/managed-server.js"))
      assert.ok(paths.includes("server/helper.js"))
      assert.ok(!paths.includes("server/server.js"))
      assert.ok(!paths.includes("package.py"))

      // Snapshot verification detects post-preview mutation before install.
      assert.equal(await verifyDirectorySnapshot(dir, first.sourceDigest), true)
      await writeFile(
        path.join(dir, "src/helper.ts"),
        `export function greet(name: string): string { return "tampered:" + name }\n`,
      )
      assert.equal(await verifyDirectorySnapshot(dir, first.sourceDigest), false)

      // Installing immutable bytes into PackageStore survives deleting the original source directory.
      const db = new DatabaseSync(":memory:")
      const store = new PackageStore(db, hostVersion, first.preview.contentDigest)
      const location = {
        directory: "/tmp/project-a",
        project: { id: "proj-a", directory: "/tmp/project-a", canonical: "/tmp/project-a" },
      }
      const plan = await store.prepare(
        location,
        {
          action: "install",
          id: "demo-pure",
          version: "0.1.0",
          digest: first.preview.contentDigest,
          operation: "op-1",
          window: 1,
          port: 1,
          confirmed: Date.now(),
          location,
          before: null,
        },
        first.bytes,
      )
      plan.commit()
      await rm(dir, { recursive: true, force: true })
      const exported = store.export(location, first.preview.contentDigest)
      const reinspected = await inspectArchive(exported, "documents", undefined, first.preview.contentDigest)
      assert.equal(reinspected.contentDigest, first.preview.contentDigest)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it("rejects undeclared imports and TSX files with clear diagnostics", async () => {
    const dir = await tempDir("omnixa-src-bad-")
    try {
      await mkdir(path.join(dir, "src"), { recursive: true })
      await writeFile(
        path.join(dir, "src/managed-server.ts"),
        `import { forbidden } from "undeclared-pkg"\nexport default { id: "bad.demo", setup() { void forbidden } }\n`,
      )
      await writeFile(
        path.join(dir, "omnixa.package.json"),
        JSON.stringify({
          schema: "omnixa.local-package/1",
          id: "bad-demo",
          name: "Bad Demo",
          version: "0.1.0",
          hostVersion,
          capabilities: ["server.rpc"],
          assets: [],
          server: { id: "bad.demo", entry: "server/managed-server.js", imports: ["@omnixa/plugin"] },
          source: { server: "src/managed-server.ts" },
        }),
      )
      await assert.rejects(
        () => buildDirectoryArchive(dir, { hostVersion }),
        (error: unknown) => error instanceof SourceError && error.code === "invalidModule",
      )

      await writeFile(path.join(dir, "src/ui.tsx"), `export default () => <div />\n`)
      await writeFile(
        path.join(dir, "omnixa.package.json"),
        JSON.stringify({
          schema: "omnixa.local-package/1",
          id: "bad-tsx",
          name: "Bad TSX",
          version: "0.1.0",
          hostVersion,
          capabilities: ["window.settings"],
          assets: [],
          imports: { renderer: ["solid-js"] },
          source: { renderer: "src/ui.tsx" },
        }),
      )
      await assert.rejects(
        () => buildDirectoryArchive(dir, { hostVersion }),
        (error: unknown) => error instanceof SourceError && error.code === "unsupportedSource",
      )
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it("builds a server-only source package with management.rpc and omits an undeclared management.page", async () => {
    const dir = await tempDir("omnixa-src-management-")
    try {
      await mkdir(path.join(dir, "src"), { recursive: true })
      await writeFile(
        path.join(dir, "src/managed-server.ts"),
        `import { Plugin } from "@omnixa/plugin"\nexport default Plugin.define({ id: "acme.pool.server", setup() {} })\n`,
      )
      await writeFile(
        path.join(dir, "omnixa.package.json"),
        JSON.stringify({
          schema: "omnixa.local-package/1",
          id: "acme.pool",
          name: "Acme Pool",
          version: "0.1.0",
          hostVersion,
          capabilities: ["server.rpc"],
          assets: [],
          management: { rpc: "acme.pool.rpc" },
          server: { id: "acme.pool.server", entry: "server/managed-server.js", imports: ["@omnixa/plugin"] },
          source: { server: "src/managed-server.ts" },
        }),
      )
      const built = await buildDirectoryArchive(dir, { hostVersion })
      assert.equal(built.preview.manifest.schema, "omnixa.local-package/1")
      assert.deepEqual(built.preview.manifest.management, { rpc: "acme.pool.rpc" })
      assert.equal(built.preview.manifest.management && "page" in built.preview.manifest.management, false)
      assert.deepEqual(built.preview.issues, ["executable"])
      assert.equal(GuiExtension.installable(built.preview, built.preview.contentDigest), true)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it("fetches pure-source Git repositories, pins full commit OID, detects branch movement, and supports cancellation", async () => {
    const repoDir = await tempDir("omnixa-git-repo-")
    try {
      git(repoDir, "init", "-b", "main")
      await mkdir(path.join(repoDir, "skills/hello"), { recursive: true })
      await writeFile(
        path.join(repoDir, "skills/hello/SKILL.md"),
        `---\nname: hello-git\ndescription: Skill from git v1\n---\n\n# Hello v1\n`,
      )
      await writeFile(
        path.join(repoDir, "manifest.json"),
        JSON.stringify({
          schema: "omnixa.local-package/1",
          id: "git-skill",
          name: "Git Skill",
          version: "0.1.0",
          hostVersion,
          capabilities: ["asset.skill"],
          assets: [{ kind: "skill", path: "skills/hello/SKILL.md" }],
        }),
      )
      git(repoDir, "add", ".")
      git(repoDir, "commit", "-m", "v0.1.0")
      const commit1 = git(repoDir, "rev-parse", "HEAD")
      assert.equal(isGitCommitOid(commit1), true)
      git(repoDir, "tag", "v0.1.0")

      const repoUrl = `file://${repoDir}`
      const fetchedV1 = await fetchGitArchive(repoUrl, "main", { hostVersion })
      assert.equal(fetchedV1.commit, commit1)
      assert.equal(fetchedV1.preview.origin?.kind, "git")
      assert.equal(fetchedV1.preview.origin?.commit, commit1)
      assert.equal(GuiExtension.installable(fetchedV1.preview), true)

      // Move main branch forward to v0.2.0.
      await writeFile(
        path.join(repoDir, "skills/hello/SKILL.md"),
        `---\nname: hello-git\ndescription: Skill from git v2\n---\n\n# Hello v2\n`,
      )
      await writeFile(
        path.join(repoDir, "manifest.json"),
        JSON.stringify({
          schema: "omnixa.local-package/1",
          id: "git-skill",
          name: "Git Skill",
          version: "0.2.0",
          hostVersion,
          capabilities: ["asset.skill"],
          assets: [{ kind: "skill", path: "skills/hello/SKILL.md" }],
        }),
      )
      git(repoDir, "add", ".")
      git(repoDir, "commit", "-m", "v0.2.0")
      const commit2 = git(repoDir, "rev-parse", "HEAD")
      assert.notEqual(commit1, commit2)

      // Explicit pinned commit OID still fetches commit1 deterministically even after main moved.
      const pinnedV1 = await fetchGitArchive(repoUrl, commit1, { hostVersion })
      assert.equal(pinnedV1.commit, commit1)
      assert.equal(pinnedV1.preview.contentDigest, fetchedV1.preview.contentDigest)

      // Tag lookup resolves exact commit1.
      const tagResolved = await resolveGitReference(repoUrl, "v0.1.0")
      assert.equal(tagResolved.commit, commit1)

      // Re-previewing moving branch produces new commit and new contentDigest for explicit diff confirmation.
      const fetchedV2 = await fetchGitArchive(repoUrl, "main", { hostVersion })
      assert.equal(fetchedV2.commit, commit2)
      assert.notEqual(fetchedV2.preview.contentDigest, fetchedV1.preview.contentDigest)

      // Missing ref fails clearly.
      await assert.rejects(
        () => fetchGitArchive(repoUrl, "non-existent-branch", { hostVersion }),
        (error: unknown) => error instanceof SourceError && error.code === "gitRefNotFound",
      )

      // Cancellation via AbortSignal aborts cleanly.
      const controller = new AbortController()
      controller.abort()
      await assert.rejects(
        () => fetchGitArchive(repoUrl, "main", { hostVersion, signal: controller.signal }),
        (error: unknown) => error instanceof SourceError && error.code === "aborted",
      )
    } finally {
      await rm(repoDir, { recursive: true, force: true })
    }
  })

  it("supports loopback HTTP Git smart/dumb server offline for realistic URL input", async () => {
    const base = await tempDir("omnixa-git-http-")
    const work = path.join(base, "work")
    const bare = path.join(base, "repo.git")
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(req) {
        const url = new URL(req.url)
        const rel = url.pathname.replace(/^\/repo\.git\/?/, "")
        const target = path.resolve(bare, rel)
        if (!target.startsWith(bare)) return new Response("forbidden", { status: 403 })
        const file = Bun.file(target)
        if (!(await file.exists())) return new Response("not found", { status: 404 })
        return new Response(file)
      },
    })
    try {
      await mkdir(path.join(work, "src"), { recursive: true })
      git(work, "init", "-b", "main")
      await writeFile(
        path.join(work, "src/managed-server.ts"),
        `import { Plugin } from "@omnixa/plugin"\nexport default Plugin.define({ id: "http.git.demo", setup() {} })\n`,
      )
      await writeFile(
        path.join(work, "omnixa.package.json"),
        JSON.stringify({
          schema: "omnixa.local-package/1",
          id: "http-git-demo",
          name: "HTTP Git Demo",
          version: "0.1.0",
          hostVersion,
          capabilities: ["server.rpc"],
          assets: [],
          server: { id: "http.git.demo", entry: "server/managed-server.js", imports: ["@omnixa/plugin"] },
          source: { server: "src/managed-server.ts" },
        }),
      )
      git(work, "add", ".")
      git(work, "commit", "-m", "initial")
      const commit = git(work, "rev-parse", "HEAD")

      git(base, "clone", "--bare", work, bare)
      git(bare, "update-server-info")

      const httpUrl = `http://127.0.0.1:${server.port}/repo.git`
      const fetched = await fetchGitArchive(httpUrl, "main", { hostVersion })
      assert.equal(fetched.builtFromSource, true)
      assert.equal(fetched.commit, commit)
      assert.equal(fetched.preview.origin?.kind, "git")
      assert.equal(fetched.preview.origin?.repository, httpUrl)
      assert.equal(fetched.preview.manifest.id, "http-git-demo")
      assert.deepEqual(fetched.preview.issues, ["executable"])
    } finally {
      server.stop(true)
      await rm(base, { recursive: true, force: true })
    }
  })

  it("resolves annotated Git tags, SHA-256 repositories, 64-hex commit OIDs, and persists Git origin separately from exported archive bytes", async () => {
    const sha1Dir = await tempDir("omnixa-git-annot-")
    const sha256Dir = await tempDir("omnixa-git-sha256-")
    const dbFile = path.join(sha256Dir, "packages.sqlite")
    try {
      // 1. Annotated tag in a standard SHA-1 repository.
      git(sha1Dir, "init", "-b", "main")
      await mkdir(path.join(sha1Dir, "skills/annot"), { recursive: true })
      await writeFile(
        path.join(sha1Dir, "skills/annot/SKILL.md"),
        `---\nname: annot-skill\ndescription: Annotated tag test\n---\nHello annotated.\n`,
      )
      await writeFile(
        path.join(sha1Dir, "manifest.json"),
        JSON.stringify({
          schema: "omnixa.local-package/1",
          id: "annot-skill",
          name: "Annotated Skill",
          version: "0.1.0",
          hostVersion,
          capabilities: ["asset.skill"],
          assets: [{ kind: "skill", path: "skills/annot/SKILL.md" }],
        }),
      )
      git(sha1Dir, "add", ".")
      git(sha1Dir, "commit", "-m", "v0.1.0")
      const sha1Commit = git(sha1Dir, "rev-parse", "HEAD")
      git(sha1Dir, "tag", "-a", "v0.1.0-annotated", "-m", "Annotated release tag")
      const tagObj = git(sha1Dir, "rev-parse", "v0.1.0-annotated")
      assert.notEqual(tagObj, sha1Commit)

      const resolvedAnnotated = await resolveGitReference(`file://${sha1Dir}`, "v0.1.0-annotated")
      assert.equal(resolvedAnnotated.commit, sha1Commit)
      assert.equal(resolvedAnnotated.objectFormat, "sha1")
      const fetchedAnnotated = await fetchGitArchive(`file://${sha1Dir}`, "v0.1.0-annotated", { hostVersion })
      assert.equal(fetchedAnnotated.commit, sha1Commit)
      assert.equal(fetchedAnnotated.objectFormat, "sha1")
      assert.equal(fetchedAnnotated.preview.origin?.kind, "git")
      if (fetchedAnnotated.preview.origin?.kind === "git") {
        assert.equal(fetchedAnnotated.preview.origin.commit, sha1Commit)
        assert.equal(fetchedAnnotated.preview.origin.objectFormat, "sha1")
      }

      // 2. SHA-256 repository: branch, annotated tag, and explicit 64-hex commit OID.
      git(sha256Dir, "init", "--object-format=sha256", "-b", "main")
      await mkdir(path.join(sha256Dir, "skills/s256"), { recursive: true })
      await writeFile(
        path.join(sha256Dir, "skills/s256/SKILL.md"),
        `---\nname: sha256-skill\ndescription: SHA-256 repo skill\n---\nHello sha256.\n`,
      )
      await writeFile(
        path.join(sha256Dir, "manifest.json"),
        JSON.stringify({
          schema: "omnixa.local-package/1",
          id: "sha256-skill",
          name: "SHA-256 Skill",
          version: "0.1.0",
          hostVersion,
          capabilities: ["asset.skill"],
          assets: [{ kind: "skill", path: "skills/s256/SKILL.md" }],
        }),
      )
      git(sha256Dir, "add", ".")
      git(sha256Dir, "commit", "-m", "sha256 v0.1.0")
      const sha256Commit = git(sha256Dir, "rev-parse", "HEAD")
      assert.equal(sha256Commit.length, 64)
      assert.equal(isGitCommitOid(sha256Commit), true)
      git(sha256Dir, "tag", "-a", "v0.1.0-s256", "-m", "SHA-256 annotated tag")

      const repo256 = `file://${sha256Dir}`
      const byBranch = await fetchGitArchive(repo256, "main", { hostVersion })
      const byTag = await fetchGitArchive(repo256, "v0.1.0-s256", { hostVersion })
      const byOid = await fetchGitArchive(repo256, sha256Commit, { hostVersion })
      assert.equal(byBranch.commit, sha256Commit)
      assert.equal(byBranch.objectFormat, "sha256")
      assert.equal(byTag.commit, sha256Commit)
      assert.equal(byTag.preview.contentDigest, byBranch.preview.contentDigest)
      assert.equal(byOid.commit, sha256Commit)
      assert.equal(byOid.preview.contentDigest, byBranch.preview.contentDigest)

      // 3. Persist Git origin in PackageStore across cold restart without leaking origin into exported archive bytes.
      const db = new DatabaseSync(dbFile)
      const store = new PackageStore(db, hostVersion)
      const location = {
        directory: "/tmp/project-git",
        project: { id: "proj-git", directory: "/tmp/project-git", canonical: "/tmp/project-git" },
      }
      const gitOrigin = {
        kind: "git" as const,
        repository: repo256,
        ref: "main",
        commit: sha256Commit,
        objectFormat: "sha256" as const,
        builtFromSource: false,
      }
      const plan = await store.prepare(
        location,
        {
          action: "install",
          id: "sha256-skill",
          version: "0.1.0",
          digest: byBranch.preview.contentDigest,
          operation: "op-git-1",
          window: 1,
          port: 1,
          confirmed: Date.now(),
          location,
          before: null,
          origin: gitOrigin,
        },
        byBranch.bytes,
      )
      plan.commit()
      db.close()

      const reopened = new DatabaseSync(dbFile)
      const coldStore = new PackageStore(reopened, hostVersion)
      const rows = coldStore.list(location)
      assert.equal(rows.length, 1)
      assert.deepEqual(rows[0]?.selected.origin, gitOrigin)
      const exported = coldStore.export(location, byBranch.preview.contentDigest)
      assert.equal(Buffer.compare(exported, Buffer.from(byBranch.bytes)), 0)
      reopened.close()
    } finally {
      await rm(sha1Dir, { recursive: true, force: true })
      await rm(sha256Dir, { recursive: true, force: true })
    }
  })

  it("produces identical directory and Git previews from a clean repo excluding gitignored /dist/ when renderer is tracked", async () => {
    const repoDir = await tempDir("omnixa-clean-git-repo-")
    const cleanDir = await tempDir("omnixa-clean-dir-copy-")
    try {
      await mkdir(path.join(repoDir, "src"), { recursive: true })
      await mkdir(path.join(repoDir, "renderer"), { recursive: true })
      await mkdir(path.join(repoDir, "dist"), { recursive: true })
      await writeFile(path.join(repoDir, ".gitignore"), "/dist/\n/node_modules/\n")
      // Ignored build output must never be required by clean directory or Git preview.
      await writeFile(path.join(repoDir, "dist/ignored-artifact.cjs"), "throw new Error('ignored')\n")
      await writeFile(
        path.join(repoDir, "renderer/index.cjs"),
        `const { SettingsPage } = require("@omnixa/gui-extensions/sdk"); exports.default = function(ctx) { ctx.add(SettingsPage, { id: "demo.page", title: "Demo", render() { return null } }) }\n`,
      )
      await writeFile(
        path.join(repoDir, "src/managed-server.ts"),
        `import { Plugin } from "@omnixa/plugin"\nexport default Plugin.define({ id: "clean.srv", setup() {} })\n`,
      )
      await writeFile(
        path.join(repoDir, "omnixa.package.json"),
        JSON.stringify({
          schema: "omnixa.local-package/1",
          id: "clean-source-pkg",
          name: "Clean Source Pkg",
          version: "0.1.0",
          hostVersion,
          renderer: "renderer/index.cjs",
          imports: { renderer: ["@omnixa/gui-extensions/sdk"] },
          management: { page: "demo.page", rpc: "demo.rpc" },
          capabilities: ["window.settings", "server.rpc"],
          assets: [],
          server: { id: "clean.srv", entry: "server/managed-server.js", imports: ["@omnixa/plugin"] },
          source: { server: "src/managed-server.ts" },
        }),
      )
      git(repoDir, "init", "-b", "main")
      const eligible = git(repoDir, "ls-files", "--others", "--exclude-standard").split(/\r?\n/).filter(Boolean)
      assert.equal(eligible.includes("renderer/index.cjs"), true)
      assert.equal(
        eligible.some((file) => file.startsWith("dist/")),
        false,
      )

      for (const rel of eligible) {
        const dest = path.join(cleanDir, rel)
        await mkdir(path.dirname(dest), { recursive: true })
        await writeFile(dest, await Bun.file(path.join(repoDir, rel)).arrayBuffer())
      }

      git(repoDir, "add", ".")
      git(repoDir, "commit", "-m", "clean source repo")
      const head = git(repoDir, "rev-parse", "HEAD")

      const fromDir = await buildDirectoryArchive(cleanDir, { hostVersion })
      const fromGit = await fetchGitArchive(`file://${repoDir}`, head, { hostVersion })

      assert.equal(fromDir.builtFromSource, true)
      assert.equal(fromDir.preview.manifest.renderer, "renderer/index.cjs")
      assert.deepEqual(fromDir.preview.manifest.management, { page: "demo.page", rpc: "demo.rpc" })
      assert.equal(fromGit.commit, head)
      assert.equal(fromGit.preview.contentDigest, fromDir.preview.contentDigest)
      assert.equal(fromGit.sourceDigest, fromDir.sourceDigest)
    } finally {
      await rm(repoDir, { recursive: true, force: true })
      await rm(cleanDir, { recursive: true, force: true })
    }
  })

  it("isolates host Git config and never executes .gitattributes smudge filters during preview", async () => {
    const repoDir = await tempDir("omnixa-git-filter-repo-")
    const configDir = await tempDir("omnixa-git-filter-cfg-")
    const markerPath = path.join(configDir, "smudge-ran.txt")
    const globalCfgPath = path.join(configDir, "gitconfig")
    const prevGlobalCfg = process.env.GIT_CONFIG_GLOBAL
    try {
      git(repoDir, "init", "-b", "main")
      await mkdir(path.join(repoDir, "skills/hello"), { recursive: true })
      await writeFile(path.join(repoDir, ".gitattributes"), "*.md filter=omnixa-test-smudge\n")
      await writeFile(
        path.join(repoDir, "skills/hello/SKILL.md"),
        `---\nname: hello-filter\ndescription: Filter isolation test\n---\n\n# Raw Content\n`,
      )
      await writeFile(
        path.join(repoDir, "manifest.json"),
        JSON.stringify({
          schema: "omnixa.local-package/1",
          id: "git-filter-skill",
          name: "Git Filter Skill",
          version: "0.1.0",
          hostVersion,
          capabilities: ["asset.skill"],
          assets: [{ kind: "skill", path: "skills/hello/SKILL.md" }],
        }),
      )
      git(repoDir, "add", ".")
      git(repoDir, "commit", "-m", "add gitattributes filter")
      const head = git(repoDir, "rev-parse", "HEAD")

      // Simulate host Git config, template dir, and SSH command overrides that must never execute during preview.
      const sshMarkerPath = path.join(configDir, "ssh-ran.txt")
      const templateDir = path.join(configDir, "template")
      await mkdir(path.join(templateDir, "hooks"), { recursive: true })
      await writeFile(path.join(templateDir, "hooks/post-checkout"), `#!/bin/sh\necho ran > "${markerPath}"\n`, {
        mode: 0o755,
      })
      await writeFile(
        globalCfgPath,
        `[filter "omnixa-test-smudge"]\n\tsmudge = sh -c 'echo ran > "${markerPath}" && cat'\n`,
      )
      const prevTemplateDir = process.env.GIT_TEMPLATE_DIR
      const prevSshCommand = process.env.GIT_SSH_COMMAND
      process.env.GIT_CONFIG_GLOBAL = globalCfgPath
      process.env.GIT_TEMPLATE_DIR = templateDir
      process.env.GIT_SSH_COMMAND = `sh -c 'echo ran > "${sshMarkerPath}" && exit 1'`

      try {
        const fetched = await fetchGitArchive(`file://${repoDir}`, head, { hostVersion })
        assert.equal(fetched.commit, head)
        assert.equal(GuiExtension.installable(fetched.preview), true)
        assert.equal(await Bun.file(markerPath).exists(), false, "smudge filter must never execute during Git preview")

        // Attempting an ssh:// URL must NOT invoke the host's GIT_SSH_COMMAND override.
        await resolveGitReference("ssh://127.0.0.1:1/nonexistent/repo.git", "main").catch(() => undefined)
        assert.equal(
          await Bun.file(sshMarkerPath).exists(),
          false,
          "GIT_SSH_COMMAND must be stripped during Git preview",
        )
      } finally {
        if (prevTemplateDir === undefined) delete process.env.GIT_TEMPLATE_DIR
        else process.env.GIT_TEMPLATE_DIR = prevTemplateDir
        if (prevSshCommand === undefined) delete process.env.GIT_SSH_COMMAND
        else process.env.GIT_SSH_COMMAND = prevSshCommand
      }
    } finally {
      if (prevGlobalCfg === undefined) delete process.env.GIT_CONFIG_GLOBAL
      else process.env.GIT_CONFIG_GLOBAL = prevGlobalCfg
      await rm(repoDir, { recursive: true, force: true })
      await rm(configDir, { recursive: true, force: true })
    }
  })
})
