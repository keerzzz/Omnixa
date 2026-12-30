import { afterEach, describe, expect, test } from "bun:test"
import { $ } from "bun"
import { Schema } from "effect"
import { mkdtemp, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Release } from "./release"
import { ReleaseMetadata } from "./release-metadata"

const directories: string[] = []
const servers: Array<ReturnType<typeof Bun.serve>> = []
const source = "a".repeat(40)
const other = "b".repeat(40)
const notes = "## English\n\n- Open `Studio` to save your work.\n\n## 中文\n\n- 打开 `Studio` 即可保存。"
const copied = "## English\n\n- Open Studio.\n\n## 中文\n\n> 以下为提交清单。\n\n- Open Studio."
// Mirrors the real lockfile shape: bun records each workspace manifest version here.
const initialLock = [
  "{",
  '  "lockfileVersion": 1,',
  '  "workspaces": {',
  '    "": {',
  '      "name": "root",',
  "    },",
  '    "packages/app": {',
  '      "name": "app",',
  '      "version": "0.0.2",',
  "    },",
  '    "packages/sdk/js": {',
  '      "name": "sdk",',
  '      "version": "0.0.1",',
  "    },",
  "  },",
  "}",
  "",
].join("\n")

afterEach(async () => {
  servers.splice(0).forEach((server) => server.stop(true))
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

async function directory() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "omnixa-release-"))
  directories.push(dir)
  return dir
}

async function repository() {
  const root = await directory()
  await Bun.write(
    path.join(root, "package.json"),
    JSON.stringify({ version: "0.0.2", workspaces: { packages: ["packages/*", "packages/sdk/js"] } }, null, 2) + "\n",
  )
  await Bun.write(
    path.join(root, "packages/app/package.json"),
    JSON.stringify({ name: "app", version: "0.0.2", dependencies: { value: "1.0.0" } }, null, 2) + "\n",
  )
  await Bun.write(
    path.join(root, "packages/sdk/js/package.json"),
    JSON.stringify({ name: "sdk", version: "0.0.1" }, null, 2) + "\n",
  )
  await Bun.write(path.join(root, "bun.lock"), initialLock)
  await $`git -C ${root} init -b main`.quiet()
  await $`git -C ${root} config user.email release@example.invalid`.quiet()
  await $`git -C ${root} config user.name release-test`.quiet()
  await $`git -C ${root} add .`.quiet()
  await $`git -C ${root} commit -m initial`.quiet()
  const base = (await $`git -C ${root} rev-parse HEAD`.quiet().text()).trim()
  await $`git -C ${root} update-ref refs/remotes/origin/main ${base}`.quiet()
  return { root, base }
}

function github(handler: (url: URL, request: Request) => Response | Promise<Response>) {
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      return handler(new URL(request.url), request)
    },
  })
  servers.push(server)
  return new Release.GitHub("owner/repo", "test-token", server.url.origin, server.url.origin)
}

function pull(overrides: Partial<Release.Pull> = {}) {
  return new Release.Pull({
    number: 11,
    title: "feat(app): feature",
    body: null,
    state: "closed",
    draft: false,
    merged_at: "2026-09-27T00:00:00.000Z",
    merge_commit_sha: source,
    user: { login: "someone" },
    head: { ref: "feature", sha: source, repo: { full_name: "owner/repo" } },
    base: { ref: "main" },
    labels: [],
    ...overrides,
  })
}

function release(overrides: Partial<Release.Published> = {}) {
  return new Release.Published({
    id: 1,
    tag_name: "v0.0.3",
    target_commitish: source,
    draft: true,
    prerelease: false,
    body: notes,
    assets: [],
    ...overrides,
  })
}

function event(overrides: Partial<NonNullable<Release.Event["workflow_run"]>> = {}) {
  return new Release.Event({
    workflow_run: {
      event: "push",
      conclusion: "success",
      head_branch: "main",
      head_sha: source,
      head_repository: { full_name: "owner/repo" },
      ...overrides,
    },
  })
}

describe("release intent", () => {
  test("automation is opt-in and main push never falls through to full", () => {
    expect(Release.route("workflow_run", event(), "off", "owner/repo", "refs/heads/main", source).mode).toBe("skip")
    expect(Release.route("push", new Release.Event({}), "publish", "owner/repo", "refs/heads/main", source).mode).toBe(
      "skip",
    )
    expect(Release.route("push", new Release.Event({}), "off", "owner/repo", "refs/heads/dev", source).mode).toBe(
      "full",
    )
  })

  test("trusted CI classifies the event without starting a batch", () => {
    const plan = Release.route("workflow_run", event(), "publish", "owner/repo", "refs/heads/main", other)
    expect(plan.mode).toBe("prepare")
    expect(plan.sha).toBe(source)
  })

  test.each([
    { event: "pull_request" },
    { conclusion: "failure" },
    { head_branch: "feature" },
    { head_repository: { full_name: "attacker/fork" } },
  ])("rejects an untrusted or failed CI source %j", (overrides) => {
    expect(
      Release.route("workflow_run", event(overrides), "publish", "owner/repo", "refs/heads/main", other).mode,
    ).toBe("skip")
  })

  test("manual releases stay explicit and main-only", () => {
    expect(
      Release.route("workflow_dispatch", new Release.Event({}), "publish", "owner/repo", "refs/heads/main", source)
        .mode,
    ).toBe("desktop-draft")
    expect(() =>
      Release.route(
        "workflow_dispatch",
        new Release.Event({ inputs: { release_mode: "prepare" } }),
        "off",
        "owner/repo",
        "refs/heads/main",
        source,
      ),
    ).toThrow("Enable desktop automation")
    expect(
      Release.route(
        "workflow_dispatch",
        new Release.Event({ inputs: { release_mode: "prepare", bump: "major" } }),
        "publish",
        "owner/repo",
        "refs/heads/main",
        source,
      ),
    ).toEqual(new Release.Plan({ mode: "prepare", sha: source, version: "", reason: "manual" }))
    expect(
      Release.route(
        "workflow_dispatch",
        new Release.Event({ inputs: { release_mode: "full" } }),
        "off",
        "owner/repo",
        "refs/heads/main",
        source,
      ).mode,
    ).toBe("full")
    expect(() =>
      Release.route("workflow_dispatch", new Release.Event({}), "off", "owner/repo", "refs/heads/feature", source),
    ).toThrow("main")
    expect(() =>
      Release.route(
        "workflow_dispatch",
        new Release.Event({ inputs: { release_mode: "desktop-release" } }),
        "off",
        "owner/repo",
        "refs/heads/main",
        source,
      ),
    ).toThrow("mode")
  })

  test("manual draft releases require an explicit mode from main", () => {
    const plan = Release.route(
      "workflow_dispatch",
      new Release.Event({ inputs: { release_mode: "desktop-draft", bump: "patch" } }),
      "publish",
      "owner/repo",
      "refs/heads/main",
      source,
    )
    expect(plan.mode).toBe("desktop-draft")
    expect(plan.reason).toBe("manual")
    expect(() =>
      Release.route(
        "workflow_dispatch",
        new Release.Event({ inputs: { release_mode: "desktop-draft" } }),
        "publish",
        "owner/repo",
        "refs/heads/v2",
        source,
      ),
    ).toThrow("main")
  })

  test("invalid automation modes fail rather than silently enabling publishing", () => {
    expect(() => Release.route("workflow_run", event(), "yes", "owner/repo", "refs/heads/main", source)).toThrow(
      "off, draft, or publish",
    )
  })

  test.each(["HEAD", "v0.0.3", "0.0", "0.0.3-preview", "0.0.3\n", "01.0.0"])(
    "rejects noncanonical stable version %s",
    (input) => {
      expect(() => Release.version(input)).toThrow()
    },
  )

  test("bump policy is explicit and aggregates stronger release intent", () => {
    expect(Release.bump([])).toBe("patch")
    expect(Release.next("0.0.2", "patch")).toBe("0.0.3")
    expect(Release.bump(["release:patch", "release:minor", "release:major"])).toBe("major")
    expect(Release.bump(["release:none"])).toBe("none")
    expect(() => Release.bump(["release:none", "release:minor"])).toThrow("conflicts")
    expect(() => Release.bump(["release:unknown"])).toThrow("Unknown")
  })

  test.each([
    "packages/core/src/session.ts",
    "packages/llm/package.json",
    "packages/sdk/js/src/v2/gen/sdk.gen.ts",
    "packages/ui/src/theme.css",
    "packages/desktop/electron-builder.config.ts",
    "bun.lock",
    ".github/workflows/publish.yml",
  ])("includes desktop dependency or packaging changes: %s", (file) => {
    expect(Release.affectsDesktop(file)).toBe(true)
  })

  test.each([
    "docs/guide.md",
    "packages/core/src/value.test.ts",
    "packages/app/e2e/app.spec.ts",
    "packages/omnixa/test/session.test.ts",
    "packages/storybook/src/story.tsx",
    ".github/workflows/test.yml",
  ])("does not release for isolated docs/test/showcase changes: %s", (file) => {
    expect(Release.affectsDesktop(file)).toBe(false)
  })

  test("candidate markers are single, validated and round-trip", () => {
    const data = new Release.Candidate({ version: "0.0.3", previous: "0.0.2", base: source, issue: 12 })
    expect(Release.candidate(Release.marker(data))).toEqual(data)
    expect(() => Release.candidate(`${Release.marker(data)}\n${Release.marker(data)}`)).toThrow("one")
    expect(() => Release.candidate(null)).toThrow()
    expect(() => Release.marker(new Release.Candidate({ ...data, base: "main" }))).toThrow("SHA")
  })
})

describe("version commit integrity", () => {
  test("includes nested SDK, syncs lockfile workspace versions, and is repeatable", async () => {
    const repo = await repository()
    expect(await Release.manifests(repo.root)).toEqual([
      "package.json",
      path.join("packages", "app", "package.json"),
      path.join("packages", "sdk", "js", "package.json"),
    ])
    const commit = await Release.commitCandidate(repo.root, repo.base, "0.0.3")
    expect(await Release.verifyVersionCommit(repo.root, repo.base, commit, "0.0.3")).toHaveLength(3)
    const lock = await $`git -C ${repo.root} show ${`${commit}:bun.lock`}`.quiet().text()
    expect(lock).toBe(
      initialLock
        .replace('"version": "0.0.2"', '"version": "0.0.3"')
        .replace('"version": "0.0.1"', '"version": "0.0.3"'),
    )
    expect(
      JSON.parse(await $`git -C ${repo.root} show ${`${commit}:packages/sdk/js/package.json`}`.quiet().text()).version,
    ).toBe("0.0.3")
    expect(await $`git -C ${repo.root} diff --cached --name-only`.quiet().text()).toContain("bun.lock")
  })

  test("rejects a candidate whose lockfile is stale or drifts past the version sync", async () => {
    const repo = await repository()
    await Release.updateVersions(repo.root, "0.0.3")
    await $`git -C ${repo.root} restore --source=${repo.base} bun.lock`.quiet()
    await $`git -C ${repo.root} add .`.quiet()
    await $`git -C ${repo.root} commit -m stale`.quiet()
    const stale = (await $`git -C ${repo.root} rev-parse HEAD`.quiet().text()).trim()
    await expect(Release.verifyVersionCommit(repo.root, repo.base, stale, "0.0.3")).rejects.toThrow("lockfile")

    await $`git -C ${repo.root} reset --hard ${repo.base}`.quiet()
    await Release.updateVersions(repo.root, "0.0.3")
    const lock = await Bun.file(path.join(repo.root, "bun.lock")).text()
    await Bun.write(
      path.join(repo.root, "bun.lock"),
      lock.replace('"name": "sdk",', '"name": "sdk",\n      "resolved": "git+https://example.invalid",'),
    )
    await $`git -C ${repo.root} add .`.quiet()
    await $`git -C ${repo.root} commit -m drift`.quiet()
    const drift = (await $`git -C ${repo.root} rev-parse HEAD`.quiet().text()).trim()
    await expect(Release.verifyVersionCommit(repo.root, repo.base, drift, "0.0.3")).rejects.toThrow("lockfile")
  })

  test("updates candidates with a fast-forward parent, without force-push", async () => {
    const repo = await repository()
    const first = await Release.commitCandidate(repo.root, repo.base, "0.0.3")
    await $`git -C ${repo.root} reset --hard ${repo.base}`.quiet()
    await Bun.write(path.join(repo.root, "packages/app/new.ts"), "export const feature = true\n")
    await $`git -C ${repo.root} add packages/app/new.ts`.quiet()
    await $`git -C ${repo.root} commit -m feature`.quiet()
    const next = (await $`git -C ${repo.root} rev-parse HEAD`.quiet().text()).trim()
    const updated = await Release.commitCandidate(repo.root, next, "0.1.0", first)
    expect((await $`git -C ${repo.root} merge-base --is-ancestor ${first} ${updated}`.quiet().nothrow()).exitCode).toBe(
      0,
    )
    expect(await Release.verifyVersionCommit(repo.root, next, updated, "0.1.0")).toHaveLength(3)
  })

  test("refuses dirty workspaces and manifest traversal", async () => {
    const repo = await repository()
    await Bun.write(path.join(repo.root, "unrelated.txt"), "keep me")
    await expect(Release.commitCandidate(repo.root, repo.base, "0.0.3")).rejects.toThrow("clean: ?? unrelated.txt")
    await Bun.write(
      path.join(repo.root, "package.json"),
      JSON.stringify({ version: "0.0.2", workspaces: { packages: ["../outside"] } }),
    )
    await expect(Release.manifests(repo.root)).rejects.toThrow("inside")
  })

  test("rejects a version PR with business changes or an omitted SDK", async () => {
    const repo = await repository()
    await Release.updateVersions(repo.root, "0.0.3")
    await Bun.write(path.join(repo.root, "packages/app/hidden.ts"), "export const hidden = true\n")
    await $`git -C ${repo.root} add .`.quiet()
    await $`git -C ${repo.root} commit -m bad`.quiet()
    const bad = (await $`git -C ${repo.root} rev-parse HEAD`.quiet().text()).trim()
    await expect(Release.verifyVersionCommit(repo.root, repo.base, bad, "0.0.3")).rejects.toThrow("outside")
    await $`git -C ${repo.root} reset --hard ${repo.base}`.quiet()
    await Release.updateVersions(repo.root, "0.0.3")
    await $`git -C ${repo.root} restore --source=${repo.base} packages/sdk/js/package.json`.quiet()
    await $`git -C ${repo.root} add .`.quiet()
    await $`git -C ${repo.root} commit -m incomplete`.quiet()
    const incomplete = (await $`git -C ${repo.root} rev-parse HEAD`.quiet().text()).trim()
    await expect(Release.verifyVersionCommit(repo.root, repo.base, incomplete, "0.0.3")).rejects.toThrow(
      "packages/sdk/js",
    )
  })
})

describe("change selection", () => {
  test("counts desktop work but never the managed version PR itself", async () => {
    const repo = await repository()
    await Bun.write(path.join(repo.root, "packages/app/feature.ts"), "export const feature = true\n")
    await $`git -C ${repo.root} add packages/app/feature.ts`.quiet()
    await $`git -C ${repo.root} commit -m "feat(app): add feature"`.quiet()
    const feature = (await $`git -C ${repo.root} rev-parse HEAD`.quiet().text()).trim()
    const candidate = await Release.commitCandidate(repo.root, feature, "0.0.3")
    await $`git -C ${repo.root} update-ref refs/heads/main ${candidate}`.quiet()
    const pulls = new Map<string, unknown[]>([
      [
        feature,
        [
          pull({
            number: 21,
            merge_commit_sha: feature,
            head: { ref: "feature-branch", sha: feature, repo: { full_name: "owner/repo" } },
          }),
        ],
      ],
      [
        candidate,
        [
          pull({
            number: 22,
            merge_commit_sha: candidate,
            head: { ref: Release.branch, sha: candidate, repo: { full_name: "owner/repo" } },
          }),
        ],
      ],
    ])
    const client = github((url) => {
      const sha = url.pathname.split("/commits/")[1]?.split("/")[0] ?? ""
      return Response.json(pulls.get(sha) ?? [])
    })
    const changes = await Release.changesSince(repo.root, client, repo.base, candidate)
    expect(changes.kind).toBe("patch")
    expect(changes.pulls).toHaveLength(1)
    expect(changes.pulls[0].head.ref).toBe("feature-branch")
    expect(changes.pulls.map((item) => item.number)).toEqual([21])
  })

  test("documentation-only ranges produce no release", async () => {
    const repo = await repository()
    await Bun.write(path.join(repo.root, "docs/guide.md"), "# Guide\n")
    await $`git -C ${repo.root} add docs/guide.md`.quiet()
    await $`git -C ${repo.root} commit -m "docs: guide"`.quiet()
    const head = (await $`git -C ${repo.root} rev-parse HEAD`.quiet().text()).trim()
    const client = github(() => Response.json([pull()]))
    expect((await Release.changesSince(repo.root, client, repo.base, head)).kind).toBe("none")
  })
})

describe("automatic planning", () => {
  test("a root version ahead of the latest release names the mismatch instead of skipping silently", async () => {
    const repo = await repository()
    await Bun.write(
      path.join(repo.root, "package.json"),
      JSON.stringify({ version: "2.0.26", workspaces: { packages: ["packages/*", "packages/sdk/js"] } }, null, 2) +
        "\n",
    )
    await $`git -C ${repo.root} add package.json`.quiet()
    await $`git -C ${repo.root} commit -m "chore: bump root"`.quiet()
    const head = (await $`git -C ${repo.root} rev-parse HEAD`.quiet().text()).trim()
    await $`git -C ${repo.root} update-ref refs/remotes/origin/main ${head}`.quiet()
    const client = github((url) => {
      if (url.pathname.endsWith("/latest")) return Response.json(release({ draft: false, tag_name: "v0.0.8" }))
      if (url.pathname.includes("/git/ref/tags/")) return Response.json({ object: { type: "commit", sha: repo.base } })
      return Response.json([pull({ merge_commit_sha: head })])
    })
    await expect(
      Release.automatic(
        repo.root,
        client,
        new Release.Plan({ mode: "prepare", sha: head, version: "", reason: "manual" }),
        "publish",
        "release-app[bot]",
      ),
    ).rejects.toThrow("2.0.26")
    await expect(
      Release.automatic(
        repo.root,
        client,
        new Release.Plan({ mode: "prepare", sha: head, version: "", reason: "manual" }),
        "publish",
        "release-app[bot]",
      ),
    ).rejects.toThrow("0.0.8")
  })

  test("a verified merged version PR recovers a version that was never published", async () => {
    const repo = await repository()
    const candidate = await Release.commitCandidate(repo.root, repo.base, "0.0.3")
    await $`git -C ${repo.root} reset --hard ${repo.base}`.quiet()
    const tree = (await $`git -C ${repo.root} rev-parse ${`${candidate}^{tree}`}`.quiet().text()).trim()
    const merged = (
      await $`git -C ${repo.root} commit-tree ${tree} -p ${repo.base} -p ${candidate} -m "Merge pull request #258 from release-candidate"`
        .quiet()
        .text()
    ).trim()
    await $`git -C ${repo.root} reset --hard ${merged}`.quiet()
    await $`git -C ${repo.root} commit --allow-empty -m "fix(core): follow-up"`.quiet()
    const tip = (await $`git -C ${repo.root} rev-parse HEAD`.quiet().text()).trim()
    await $`git -C ${repo.root} update-ref refs/remotes/origin/main ${tip}`.quiet()
    const body = Release.marker(
      new Release.Candidate({ version: "0.0.3", base: repo.base, previous: "0.0.2", issue: 1 }),
    )
    const checks = Release.requiredChecks.map((name, index) => ({
      id: index + 1,
      name,
      status: "completed",
      conclusion: "success",
      head_sha: candidate,
      app: { slug: "github-actions" },
    }))
    const client = github((url) => {
      if (url.pathname.endsWith("/latest"))
        return Response.json(release({ draft: false, tag_name: "v0.0.2", target_commitish: repo.base }))
      if (url.pathname.endsWith("/git/ref/tags/v0.0.2"))
        return Response.json({ object: { type: "commit", sha: repo.base } })
      if (url.pathname.endsWith("/git/ref/tags/v0.0.3")) return new Response(null, { status: 404 })
      if (url.pathname.endsWith(`/commits/${tip}/pulls`))
        return Response.json([pull({ number: 262, merge_commit_sha: tip })])
      if (url.pathname.endsWith(`/commits/${merged}/pulls`))
        return Response.json([
          pull({
            number: 258,
            body,
            merge_commit_sha: merged,
            user: { login: "release-app[bot]" },
            head: { ref: Release.branch, sha: candidate, repo: { full_name: "owner/repo" } },
          }),
        ])
      if (url.pathname.endsWith(`/commits/${candidate}/check-runs`)) return Response.json({ check_runs: checks })
      return new Response(null, { status: 404 })
    })
    const plan = await Release.automatic(
      repo.root,
      client,
      new Release.Plan({ mode: "prepare", sha: tip, version: "", reason: "manual" }),
      "publish",
      "release-app[bot]",
    )
    expect(plan).toEqual(
      new Release.Plan({
        mode: "desktop-release",
        sha: tip,
        version: "0.0.3",
        reason: "verified unpublished version PR",
      }),
    )
    const draft = await Release.automatic(
      repo.root,
      client,
      new Release.Plan({ mode: "prepare", sha: tip, version: "", reason: "manual" }),
      "draft",
      "release-app[bot]",
    )
    expect(draft.mode).toBe("desktop-draft")
  })

  test("a verified version PR whose required checks failed is not recovered", async () => {
    const repo = await repository()
    const candidate = await Release.commitCandidate(repo.root, repo.base, "0.0.3")
    await $`git -C ${repo.root} reset --hard ${repo.base}`.quiet()
    const tree = (await $`git -C ${repo.root} rev-parse ${`${candidate}^{tree}`}`.quiet().text()).trim()
    const merged = (
      await $`git -C ${repo.root} commit-tree ${tree} -p ${repo.base} -p ${candidate} -m "Merge pull request #258 from release-candidate"`
        .quiet()
        .text()
    ).trim()
    await $`git -C ${repo.root} reset --hard ${merged}`.quiet()
    await $`git -C ${repo.root} commit --allow-empty -m "fix(core): follow-up"`.quiet()
    const tip = (await $`git -C ${repo.root} rev-parse HEAD`.quiet().text()).trim()
    await $`git -C ${repo.root} update-ref refs/remotes/origin/main ${tip}`.quiet()
    const body = Release.marker(
      new Release.Candidate({ version: "0.0.3", base: repo.base, previous: "0.0.2", issue: 1 }),
    )
    const checks = Release.requiredChecks.map((name, index) => ({
      id: index + 1,
      name,
      status: "completed",
      conclusion: name === "unit (windows)" ? "failure" : "success",
      head_sha: candidate,
      app: { slug: "github-actions" },
    }))
    const client = github((url) => {
      if (url.pathname.endsWith("/latest"))
        return Response.json(release({ draft: false, tag_name: "v0.0.2", target_commitish: repo.base }))
      if (url.pathname.endsWith("/git/ref/tags/v0.0.2"))
        return Response.json({ object: { type: "commit", sha: repo.base } })
      if (url.pathname.endsWith("/git/ref/tags/v0.0.3")) return new Response(null, { status: 404 })
      if (url.pathname.endsWith(`/commits/${tip}/pulls`))
        return Response.json([pull({ number: 262, merge_commit_sha: tip })])
      if (url.pathname.endsWith(`/commits/${merged}/pulls`))
        return Response.json([
          pull({
            number: 258,
            body,
            merge_commit_sha: merged,
            user: { login: "release-app[bot]" },
            head: { ref: Release.branch, sha: candidate, repo: { full_name: "owner/repo" } },
          }),
        ])
      if (url.pathname.endsWith(`/commits/${candidate}/check-runs`)) return Response.json({ check_runs: checks })
      return new Response(null, { status: 404 })
    })
    await expect(
      Release.automatic(
        repo.root,
        client,
        new Release.Plan({ mode: "prepare", sha: tip, version: "", reason: "manual" }),
        "publish",
        "release-app[bot]",
      ),
    ).rejects.toThrow("unit (windows)")
  })

  test("ordinary merged main PRs do not start release batches", async () => {
    const repo = await repository()
    await Bun.write(path.join(repo.root, "packages/app/feature.ts"), "export const feature = true\n")
    await $`git -C ${repo.root} add packages/app/feature.ts`.quiet()
    await $`git -C ${repo.root} commit -m "feat(app): add feature"`.quiet()
    const head = (await $`git -C ${repo.root} rev-parse HEAD`.quiet().text()).trim()
    await $`git -C ${repo.root} update-ref refs/remotes/origin/main ${head}`.quiet()
    const client = github((url) => {
      if (url.pathname.includes("/commits/")) return Response.json([pull({ merge_commit_sha: head })])
      return new Response(null, { status: 404 })
    })
    const plan = await Release.automatic(
      repo.root,
      client,
      new Release.Plan({ mode: "prepare", sha: head, version: "", reason: "trusted main CI" }),
      "publish",
      "release-app[bot]",
    )
    expect(plan.mode).toBe("skip")
    expect(plan.reason).toContain("release batches are manual")
  })

  test("manual prepare resolves major, minor, or explicit version bumps from aligned main", async () => {
    const repo = await repository()
    await Bun.write(path.join(repo.root, "packages/app/feature.ts"), "export const feature = true\n")
    await $`git -C ${repo.root} add packages/app/feature.ts`.quiet()
    await $`git -C ${repo.root} commit -m "feat(app): add feature"`.quiet()
    const head = (await $`git -C ${repo.root} rev-parse HEAD`.quiet().text()).trim()
    await $`git -C ${repo.root} update-ref refs/remotes/origin/main ${head}`.quiet()
    const client = github((url) => {
      if (url.pathname.endsWith("/latest"))
        return Response.json(release({ draft: false, tag_name: "v0.0.2", target_commitish: repo.base }))
      if (url.pathname.endsWith("/git/ref/tags/v0.0.2"))
        return Response.json({ object: { type: "commit", sha: repo.base } })
      if (url.pathname.includes("/commits/")) return Response.json([pull({ merge_commit_sha: head })])
      return new Response(null, { status: 404 })
    })
    const major = await Release.automatic(
      repo.root,
      client,
      new Release.Plan({ mode: "prepare", sha: head, version: "", reason: "manual" }),
      "publish",
      "release-app[bot]",
      "major",
    )
    expect(major).toEqual(
      new Release.Plan({ mode: "prepare", sha: head, version: "1.0.0", reason: "manual version PR" }),
    )
    const minor = await Release.automatic(
      repo.root,
      client,
      new Release.Plan({ mode: "prepare", sha: head, version: "", reason: "manual" }),
      "publish",
      "release-app[bot]",
      "minor",
    )
    expect(minor.version).toBe("0.1.0")
    const explicit = await Release.automatic(
      repo.root,
      client,
      new Release.Plan({ mode: "prepare", sha: head, version: "2.0.0", reason: "manual" }),
      "publish",
      "release-app[bot]",
      "patch",
    )
    expect(explicit.version).toBe("2.0.0")
    const auto = await Release.automatic(
      repo.root,
      client,
      new Release.Plan({ mode: "prepare", sha: head, version: "", reason: "manual" }),
      "publish",
      "release-app[bot]",
      "auto",
    )
    expect(auto.version).toBe("0.0.3")
    await expect(
      Release.automatic(
        repo.root,
        client,
        new Release.Plan({ mode: "prepare", sha: head, version: "0.0.2", reason: "manual" }),
        "publish",
        "release-app[bot]",
        "patch",
      ),
    ).rejects.toThrow("greater")
  })

  test("manual prepare skips batches without desktop changes", async () => {
    const repo = await repository()
    await Bun.write(path.join(repo.root, "docs/guide.md"), "# Guide\n")
    await $`git -C ${repo.root} add docs/guide.md`.quiet()
    await $`git -C ${repo.root} commit -m "docs: guide"`.quiet()
    const head = (await $`git -C ${repo.root} rev-parse HEAD`.quiet().text()).trim()
    await $`git -C ${repo.root} update-ref refs/remotes/origin/main ${head}`.quiet()
    const client = github((url) => {
      if (url.pathname.endsWith("/latest"))
        return Response.json(release({ draft: false, tag_name: "v0.0.2", target_commitish: repo.base }))
      if (url.pathname.endsWith("/git/ref/tags/v0.0.2"))
        return Response.json({ object: { type: "commit", sha: repo.base } })
      if (url.pathname.includes("/commits/")) return Response.json([pull({ merge_commit_sha: head })])
      return new Response(null, { status: 404 })
    })
    const plan = await Release.automatic(
      repo.root,
      client,
      new Release.Plan({ mode: "prepare", sha: head, version: "", reason: "manual" }),
      "publish",
      "release-app[bot]",
      "auto",
    )
    expect(plan.mode).toBe("skip")
    expect(plan.reason).toContain("no desktop-affecting changes")
  })
})

describe("GitHub release lifecycle", () => {
  test("an incomplete release cannot pass the previously-published shortcut", async () => {
    const methods: string[] = []
    const client = github((url, request) => {
      methods.push(request.method)
      if (url.pathname.includes("/git/ref/")) return Response.json({ object: { type: "commit", sha: source } })
      return Response.json([release({ draft: false })])
    })
    await expect(client.publish("0.0.3", source)).rejects.toThrow("latest.yml")
    expect(methods.every((method) => method === "GET")).toBe(true)
  })

  test("a complete notes body cannot authorize a PATCH with missing installer metadata", async () => {
    const writes: string[] = []
    const client = github((url, request) => {
      if (request.method !== "GET") writes.push(request.method)
      if (url.pathname.includes("/git/ref/") || url.pathname.endsWith("/latest"))
        return new Response(null, { status: 404 })
      return Response.json([release()])
    })
    await expect(client.publish("0.0.3", source)).rejects.toThrow("verified")
    expect(writes).toEqual([])
  })

  test("bilingual release notes require corresponding translated prose, not just headings or identifiers", () => {
    expect(Release.bilingualNotes(notes.replaceAll("\n", "\r\n"))).toBe(true)
    expect(
      Release.bilingualNotes(
        notes + "\n\n**Thank you to 1 community contributor:**\n- @reader:\n  - Keep original title",
      ),
    ).toBe(true)
    expect(Release.bilingualNotes("## English\nNo notable changes.\n## 中文\n无重要变更。")).toBe(true)
    for (const body of [
      null,
      "## English\n## 中文",
      copied,
      notes + "\n- 第二条。",
      notes + "\n## 中文\n重复",
      notes.replace("打开 `Studio` 即可保存。", "Open `中文`"),
      notes.replace("打开 `Studio` 即可保存。", "Open Studio. <!-- 已翻译 -->"),
      notes.replace("Open `Studio` to save your work.", "打开 `Studio` 即可保存。"),
    ])
      expect(Release.bilingualNotes(body)).toBe(false)
  })

  test("a pending or copied release body cannot be published", async () => {
    for (const body of [Release.pendingNotes, copied]) {
      const client = github((url, request) => {
        expect(request.method).toBe("GET")
        if (url.pathname.includes("/git/ref/")) return new Response(null, { status: 404 })
        return Response.json([release({ body })])
      })
      await expect(client.publish("0.0.3", source)).rejects.toThrow("bilingual")
    }
  })

  test("notes repair and draft publication preserve draft tag_name across GitHub PATCH calls", async () => {
    const fixture = await metadataFixture()
    const state = { value: release({ body: null, assets: fixture.assets }), writes: 0, published: false }
    const downloads: string[] = []
    const client = github(async (url, request) => {
      if (url.pathname.startsWith("/owner/repo/releases/download/v0.0.3/")) {
        expect(request.headers.has("authorization")).toBe(false)
        downloads.push(path.basename(url.pathname))
        return new Response(Bun.file(path.join(fixture.root, path.basename(url.pathname))))
      }
      if (url.pathname.includes("/git/ref/"))
        return state.published
          ? Response.json({ object: { type: "commit", sha: source } })
          : new Response(null, { status: 404 })
      if (url.pathname.endsWith("/latest"))
        return Response.json(release({ draft: false, tag_name: "v0.0.2", target_commitish: other }))
      if (request.method === "GET") return Response.json([state.value])
      expect(request.method).toBe("PATCH")
      expect(url.pathname).toBe("/repos/owner/repo/releases/1")
      const payload = Release.json(
        Schema.Struct({
          tag_name: Schema.optional(Schema.String),
          target_commitish: Schema.optional(Schema.String),
          draft: Schema.optional(Schema.Boolean),
          body: Schema.optional(Schema.String),
        }),
        await request.text(),
        "release patch",
      )
      // GitHub's Update Release API clears a draft's tag_name to "" when tag_name is omitted.
      const nextTag = payload.tag_name ?? (state.value.draft ? "" : state.value.tag_name)
      const nextDraft = payload.draft ?? state.value.draft
      const nextBody = payload.body ? payload.body.replaceAll("\n", "\r\n") : state.value.body
      state.writes++
      state.published = !nextDraft
      state.value = release({
        assets: state.value.assets,
        tag_name: nextTag,
        target_commitish: payload.target_commitish ?? state.value.target_commitish,
        draft: nextDraft,
        body: nextBody,
      })
      return Response.json(state.value)
    })
    await expect(client.setNotes("0.0.3", source, copied)).rejects.toThrow("bilingual")
    await expect(client.setNotes("0.0.3", other, notes)).rejects.toThrow("source")
    await client.setNotes("0.0.3", source, notes)
    await client.setNotes("0.0.3", source, notes)
    expect(state.writes).toBe(1)
    expect(state.value.tag_name).toBe("v0.0.3")
    const batch = await ReleaseMetadata.prepare(fixture.root, fixture.root, "0.0.3")
    const published = await client.publish("0.0.3", source, ReleaseMetadata.verifyRemote(batch, state.value))
    expect(published.draft).toBe(false)
    expect(published.tag_name).toBe("v0.0.3")
    expect(downloads).toEqual([...ReleaseMetadata.names])
    expect(state.writes).toBe(2)
  })

  test("a successful PATCH without persisted notes is not a successful repair", async () => {
    const client = github((url, request) => {
      if (url.pathname.includes("/git/ref/")) return new Response(null, { status: 404 })
      if (request.method === "PATCH") return Response.json(release({ body: notes }))
      return Response.json([release({ body: Release.pendingNotes })])
    })
    await expect(client.setNotes("0.0.3", source, notes)).rejects.toThrow("readback")
  })

  test("a verified batch can retain a private draft on notes failure and reuse reviewed notes on retry", async () => {
    const fixture = await metadataFixture()
    const batch = await ReleaseMetadata.prepare(fixture.root, fixture.root, "0.0.3")
    const drafts: Release.Published[] = []
    const writes: string[] = []
    const client = github(async (url, request) => {
      if (url.pathname.includes("/git/ref/")) return new Response(null, { status: 404 })
      if (request.method === "GET") return Response.json(drafts)
      writes.push(request.method)
      const body = Release.json(
        Schema.Struct({ draft: Schema.Boolean, body: Schema.String }),
        await request.text(),
        "draft",
      )
      expect(body.draft).toBe(true)
      drafts[0] = release({ body: body.body })
      return Response.json(drafts[0])
    })
    expect((await client.stageDraft(source, batch, {})).body).toBe(Release.pendingNotes)
    await expect(client.stageDraft(source, batch, { id: "2", reviewed: notes })).rejects.toThrow("original")
    expect((await client.stageDraft(source, batch, { id: "1", reviewed: notes })).body).toBe(notes)
    expect((await client.stageDraft(source, batch, { generated: notes.replace("Open", "Launch") })).body).toBe(notes)
    expect(writes).toEqual(["POST", "PATCH"])
  })

  test("packaging and notes start independently, and the final gate sees both", async () => {
    const workflow = Bun.YAML.parse(
      await Bun.file(new URL("../../../.github/workflows/publish.yml", import.meta.url)).text(),
    )
    expect(workflow).toMatchObject({
      jobs: {
        version: { permissions: { contents: "write" } },
        notes: {
          needs: ["guard", "version"],
          uses: "./.github/workflows/release-notes.yml",
          with: { generate_only: true },
        },
        "build-cli": { needs: ["guard", "version"] },
        "build-electron": {
          permissions: { contents: "read", "id-token": "write" },
          steps: expect.arrayContaining([
            expect.objectContaining({
              with: expect.objectContaining({
                name: "omnixa-desktop-${{ matrix.settings.target }}",
                path: "packages/desktop/dist/omnixa-desktop-*",
                "if-no-files-found": "error",
              }),
            }),
          ]),
        },
        "finalize-desktop-draft": {
          needs: expect.arrayContaining(["notes", "build-electron"]),
          if: expect.stringContaining("needs.build-electron.result == 'success'"),
          steps: expect.arrayContaining([
            expect.objectContaining({
              run: expect.stringMatching(
                /script\/desktop-release\.ts stage .*needs\.notes\.result == 'success' \|\| needs\.notes\.result == 'skipped'/,
              ),
              env: expect.objectContaining({ OMNIXA_RELEASE: "${{ needs.version.outputs.release }}" }),
            }),
          ]),
        },
      },
    })
    const notesWorkflow = Bun.YAML.parse(
      await Bun.file(new URL("../../../.github/workflows/release-notes.yml", import.meta.url)).text(),
    )
    expect(notesWorkflow).toMatchObject({ jobs: { apply: { if: "${{ !inputs.generate_only }}" } } })
  })

  test("independent published-release checks use trusted main code and read-only permissions", async () => {
    const workflow = Bun.YAML.parse(
      await Bun.file(new URL("../../../.github/workflows/release-integrity.yml", import.meta.url)).text(),
    )
    expect(workflow).toMatchObject({
      on: { release: { types: ["published"] }, workflow_dispatch: expect.any(Object) },
      permissions: { contents: "read" },
      jobs: {
        audit: {
          steps: expect.arrayContaining([
            expect.objectContaining({ with: { ref: "refs/heads/main", "persist-credentials": false } }),
            expect.objectContaining({ run: "bun script/desktop-release.ts audit" }),
          ]),
        },
      },
    })
  })

  test("creating and retrying the same draft is idempotent", async () => {
    const state = { releases: Array<Release.Published>(), creates: 0 }
    const client = github(async (url, request) => {
      expect(request.headers.get("authorization")).toBe("Bearer test-token")
      if (url.pathname.includes("/git/ref/")) return new Response("missing", { status: 404 })
      if (request.method === "POST") {
        const body = await request.json()
        expect(body).toMatchObject({ tag_name: "v0.0.3", target_commitish: source, draft: true })
        state.creates++
        state.releases.push(release())
        return Response.json(state.releases[0])
      }
      return Response.json(state.releases)
    })
    const fixture = await metadataFixture()
    const batch = await ReleaseMetadata.prepare(fixture.root, fixture.root, "0.0.3")
    expect(await client.draft("0.0.3", source)).toBeUndefined()
    expect(state.creates).toBe(0)
    expect((await client.stageDraft(source, batch, { reviewed: notes })).draft).toBe(true)
    expect((await client.stageDraft(source, batch, { generated: notes })).id).toBe(1)
    expect(state.creates).toBe(1)
  })

  test("creation does not depend on immediate release-list visibility", async () => {
    const client = github((url, request) => {
      if (url.pathname.includes("/git/ref/")) return new Response("missing", { status: 404 })
      if (request.method === "POST") return Response.json(release())
      return Response.json([])
    })
    const fixture = await metadataFixture()
    const batch = await ReleaseMetadata.prepare(fixture.root, fixture.root, "0.0.3")
    expect((await client.stageDraft(source, batch, { reviewed: notes })).id).toBe(1)
  })

  test("publishing never writes if the remote inventory differs from the verified build", async () => {
    const fixture = await metadataFixture()
    const batch = await ReleaseMetadata.prepare(fixture.root, fixture.root, "0.0.3")
    const writes: string[] = []
    const client = github((url, request) => {
      if (request.method !== "GET") writes.push(request.method)
      if (url.pathname.includes("/git/ref/") || url.pathname.endsWith("/latest"))
        return new Response(null, { status: 404 })
      return Response.json([release({ assets: fixture.assets.filter((file) => file.name !== "latest-linux.yml") })])
    })
    const verified = ReleaseMetadata.verifyRemote(batch, release({ assets: fixture.assets }))
    await expect(client.publish("0.0.3", source, verified)).rejects.toThrow("latest-linux.yml")
    await expect(client.publish("0.0.3", source, { ...verified, id: 2 })).rejects.toThrow("ID changed")
    expect(writes).toEqual([])
  })

  test("published releases are read-only and must still serve each manifest", async () => {
    const fixture = await metadataFixture()
    const methods: string[] = []
    let missing = false
    const client = github((url, request) => {
      methods.push(request.method)
      if (url.pathname.includes("/git/ref/")) return Response.json({ object: { type: "commit", sha: source } })
      if (url.pathname.includes("/download/")) {
        if (missing && url.pathname.endsWith("/latest-linux.yml")) return new Response(null, { status: 404 })
        return new Response(Bun.file(path.join(fixture.root, path.basename(url.pathname))))
      }
      return Response.json([release({ draft: false, assets: fixture.assets })])
    })
    expect((await client.publish("0.0.3", source)).draft).toBe(false)
    missing = true
    await expect(client.audit("0.0.3", source)).rejects.toThrow("latest-linux.yml for v0.0.3: HTTP 404")
    await expect(client.audit("0.0.3", source, 2)).rejects.toThrow("Expected the public")
    expect(methods.every((method) => method === "GET")).toBe(true)
    await expect(client.draft("0.0.3", other)).rejects.toThrow("never moved")
  })

  test("rejects duplicate drafts and never publishes a conflicting source", async () => {
    const client = github((url) =>
      url.pathname.includes("/git/ref/")
        ? new Response("missing", { status: 404 })
        : Response.json([release(), release({ id: 2 })]),
    )
    await expect(client.draft("0.0.3", source)).rejects.toThrow("Multiple")
  })

  test("refuses to move latest backwards", async () => {
    const client = github((url, request) => {
      expect(request.method).toBe("GET")
      if (url.pathname.includes("/git/ref/")) return new Response("missing", { status: 404 })
      if (url.pathname.endsWith("/latest")) return Response.json(release({ draft: false, tag_name: "v0.0.4" }))
      return Response.json([release()])
    })
    await expect(client.publish("0.0.3", source)).rejects.toThrow("older")
  })

  test("API errors do not echo response payloads or credentials", async () => {
    const client = github(() => new Response("sensitive-probe", { status: 403 }))
    await expect(client.latest()).rejects.toThrow("HTTP 403")
    const failure = await client.latest().catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(Release.Failure)
    if (!(failure instanceof Release.Failure)) throw new Error("expected typed failure")
    expect(failure.message).not.toContain("sensitive-probe")
    expect(failure.message).not.toContain("test-token")
  })

  test("auto-merge requires strict, complete main checks", async () => {
    const good = github((url) =>
      Response.json(
        url.pathname.endsWith("/owner/repo")
          ? { allow_auto_merge: true }
          : { strict: true, contexts: Release.requiredChecks },
      ),
    )
    await good.policy()
    const bad = github((url) =>
      Response.json(
        url.pathname.endsWith("/owner/repo")
          ? { allow_auto_merge: true }
          : { strict: false, contexts: ["Lint, Test, and Typecheck"] },
      ),
    )
    await expect(bad.policy()).rejects.toThrow("every")
  })
})

async function metadataFixture(withoutMacX64 = false) {
  const root = await directory()
  const files = [
    "omnixa-desktop-win-x64.exe",
    "omnixa-desktop-win-arm64.exe",
    "omnixa-desktop-linux-x86_64.AppImage",
    "omnixa-desktop-linux-amd64.deb",
    "omnixa-desktop-linux-x86_64.rpm",
    "omnixa-desktop-linux-arm64.AppImage",
    "omnixa-desktop-linux-arm64.deb",
    "omnixa-desktop-linux-aarch64.rpm",
    "omnixa-desktop-mac-arm64.zip",
    "omnixa-desktop-mac-arm64.dmg",
    ...(withoutMacX64 ? [] : ["omnixa-desktop-mac-x64.zip", "omnixa-desktop-mac-x64.dmg"]),
  ]
  const entries: ReleaseMetadata.File[] = []
  for (const name of files) {
    const file = path.join(root, name)
    await Bun.write(file, `installer bytes for ${name}`)
    entries.push(
      new ReleaseMetadata.File({
        url: name,
        size: Bun.file(file).size,
        sha512: (await ReleaseMetadata.hashes(file)).sha512,
      }),
    )
  }
  const groups = [entries.slice(0, 2), entries.slice(2, 5), entries.slice(5, 8), entries.slice(8)]
  for (const [index, name] of ReleaseMetadata.names.entries()) {
    await Bun.write(
      path.join(root, name),
      ReleaseMetadata.serialize({ version: "0.0.3", files: groups[index], releaseDate: "2026-09-27T00:00:00.000Z" }),
    )
  }
  const companions = [
    "omnixa-desktop-win-x64.exe.blockmap",
    "omnixa-desktop-win-arm64.exe.blockmap",
    "omnixa-desktop-mac-arm64.zip.blockmap",
    "omnixa-desktop-mac-arm64.dmg.blockmap",
    "omnixa-desktop-mac-arm64.app.tar.gz",
    "omnixa-desktop-mac-x64.zip.blockmap",
    "omnixa-desktop-mac-x64.dmg.blockmap",
    "omnixa-desktop-mac-x64.app.tar.gz",
  ]
  for (const name of companions) await Bun.write(path.join(root, name), `companion bytes for ${name}`)
  const assets = await Promise.all(
    [...files, ...companions, ...ReleaseMetadata.names].map(
      async (name, index) =>
        new Release.Asset({
          id: index + 1,
          name,
          state: "uploaded",
          size: Bun.file(path.join(root, name)).size,
          digest: (await ReleaseMetadata.hashes(path.join(root, name))).sha256,
        }),
    ),
  )
  return { root, assets, entries }
}

describe("desktop update metadata", () => {
  test.each(["omnixa-desktop-win-arm64.exe.blockmap", "omnixa-desktop-mac-x64.app.tar.gz"])(
    "a missing companion must fail both local and public validation: %s",
    async (name) => {
      const fixture = await metadataFixture()
      await rm(path.join(fixture.root, name))
      await expect(ReleaseMetadata.prepare(fixture.root, fixture.root, "0.0.3")).rejects.toThrow(name)
      await expect(
        ReleaseMetadata.verifyPublic(
          "0.0.3",
          fixture.assets.filter((asset) => asset.name !== name),
          (file) => Bun.file(path.join(fixture.root, file)).bytes(),
        ),
      ).rejects.toThrow(name)
    },
  )

  test("a retry only uploads absent, unfinished or changed assets and still requires a full readback", async () => {
    const fixture = await metadataFixture()
    const batch = await ReleaseMetadata.prepare(fixture.root, fixture.root, "0.0.3")
    const complete = release({ assets: fixture.assets })
    expect(ReleaseMetadata.pendingUploads(batch, complete)).toHaveLength(0)
    expect(() => ReleaseMetadata.pendingUploads(batch, release({ draft: false }))).toThrow("draft")
    const partial = release({
      assets: [
        new Release.Asset({ ...fixture.assets[0], state: "starter" }),
        new Release.Asset({ ...fixture.assets[1], digest: `sha256:${"b".repeat(64)}` }),
        ...fixture.assets.slice(2).filter((asset) => asset.name !== "latest-linux.yml"),
      ],
    })
    const pending = ReleaseMetadata.pendingUploads(batch, partial)
    expect(pending.map((file) => file.name).sort()).toEqual([
      "latest-linux.yml",
      "omnixa-desktop-win-arm64.exe",
      "omnixa-desktop-win-x64.exe",
    ])
    expect(() => ReleaseMetadata.verifyRemote(batch, partial)).toThrow()
    expect(ReleaseMetadata.verifyRemote(batch, complete).id).toBe(complete.id)
  })

  test("rejects a five-target release even if its remote bytes match the local build", async () => {
    const fixture = await metadataFixture(true)
    await expect(ReleaseMetadata.prepare(fixture.root, fixture.root, "0.0.3")).rejects.toThrow("mac-x64")
  })

  test("requires both source manifests before merging and preserves every platform's version", async () => {
    const fixture = await metadataFixture()
    const input = await directory()
    const output = await directory()
    const write = (target: string, name: string, files: ReleaseMetadata.File[], version = "0.0.3") =>
      Bun.write(
        path.join(input, `latest-yml-${target}`, name),
        ReleaseMetadata.serialize({ version, releaseDate: "2026-09-27T00:00:00.000Z", files }),
      )
    await write("aarch64-pc-windows-msvc", "latest.yml", fixture.entries.slice(1, 2))
    await write("x86_64-pc-windows-msvc", "latest.yml", fixture.entries.slice(0, 1))
    await write("x86_64-unknown-linux-gnu", "latest-linux.yml", fixture.entries.slice(2, 5))
    await write("aarch64-unknown-linux-gnu", "latest-linux-arm64.yml", fixture.entries.slice(5, 8))
    await write("x86_64-apple-darwin", "latest-mac.yml", fixture.entries.slice(10))
    await expect(ReleaseMetadata.merge(input, output, "0.0.3")).rejects.toThrow("aarch64-apple-darwin")
    const repo = await repository()
    const command = path.join(import.meta.dir, "../../../script/desktop-release.ts")
    const stage = await $`${process.execPath} ${command} stage publish`
      .cwd(repo.root)
      .env({
        ...process.env,
        GH_TOKEN: "fixture",
        GH_REPO: "owner/repo",
        OMNIXA_RELEASE_SHA: repo.base,
        OMNIXA_VERSION: "0.0.3",
        OMNIXA_DESKTOP_AUTOMATION: "publish",
        LATEST_YML_DIR: input,
        DESKTOP_METADATA_DIR: output,
        DESKTOP_ARTIFACT_DIR: fixture.root,
      })
      .quiet()
      .nothrow()
    expect(stage.exitCode).toBe(1)
    expect(stage.stderr.toString()).toContain("Missing latest-mac.yml for aarch64-apple-darwin")
    await write("aarch64-apple-darwin", "latest-mac.yml", fixture.entries.slice(8, 10))
    await write("x86_64-apple-darwin", "latest-mac.yml", fixture.entries.slice(10), "0.0.2")
    await expect(ReleaseMetadata.merge(input, output, "0.0.3")).rejects.toThrow("Mixed versions")
    await write("x86_64-apple-darwin", "latest-mac.yml", fixture.entries.slice(10))
    await ReleaseMetadata.merge(input, output, "0.0.3")
    const batch = await ReleaseMetadata.prepare(output, fixture.root, "0.0.3")
    expect(batch.platforms).toBe(6)
    expect(batch.files).toHaveLength(24)
  })

  test("a valid global set of installers cannot hide swapped Linux channels", async () => {
    const fixture = await metadataFixture()
    const x64 = path.join(fixture.root, "latest-linux.yml")
    const arm = path.join(fixture.root, "latest-linux-arm64.yml")
    const original = await Bun.file(x64).text()
    await Bun.write(x64, await Bun.file(arm).text())
    await Bun.write(arm, original)
    await expect(ReleaseMetadata.prepare(fixture.root, fixture.root, "0.0.3")).rejects.toThrow("latest-linux.yml")
  })

  test("the public readback verifies actual bytes and all referenced installer records", async () => {
    const fixture = await metadataFixture()
    const read = (name: string) => Bun.file(path.join(fixture.root, name)).bytes()
    await expect(ReleaseMetadata.verifyPublic("0.0.3", fixture.assets.slice(1), read)).rejects.toThrow("win-x64.exe")
    await expect(ReleaseMetadata.verifyPublic("0.0.4", fixture.assets, read)).rejects.toThrow("Mixed versions")
    await Bun.write(path.join(fixture.root, "latest-linux.yml"), "missing")
    await expect(ReleaseMetadata.verifyPublic("0.0.3", fixture.assets, read)).rejects.toThrow("latest-linux.yml")
  })

  test("verifies all six targets and compares the exact remote asset inventory", async () => {
    const fixture = await metadataFixture()
    const batch = await ReleaseMetadata.prepare(fixture.root, fixture.root, "0.0.3")
    expect(ReleaseMetadata.verifyRemote(batch, release({ assets: fixture.assets })).id).toBe(1)
    expect(() => ReleaseMetadata.verifyRemote(batch, release({ tag_name: "v0.0.4", assets: fixture.assets }))).toThrow(
      "versions differ",
    )
    for (const patch of [{ state: "new" }, { size: 3 }, { digest: `sha256:${"b".repeat(64)}` }, { digest: null }]) {
      const assets = [new Release.Asset({ ...fixture.assets[0], ...patch }), ...fixture.assets.slice(1)]
      expect(() => ReleaseMetadata.verifyRemote(batch, release({ assets }))).toThrow(fixture.assets[0].name)
    }
  })

  test("incomplete entries, duplicate URLs and traversal fail closed", async () => {
    const fixture = await metadataFixture()
    const valid = await Bun.file(path.join(fixture.root, "latest.yml")).text()
    expect(() => ReleaseMetadata.parse(valid.replace(/    size: \d+\n/, ""))).toThrow("entry")
    expect(ReleaseMetadata.parse(valid + "path: legacy.exe\nsha512: legacy\n").files).toHaveLength(2)
    expect(() => ReleaseMetadata.parse(valid.replace("files:", "wrongKey:"))).toThrow("metadata")
    expect(() => ReleaseMetadata.parse(valid.replace("    size:", "    unsupported: true\n    size:"))).toThrow()
    expect(() => ReleaseMetadata.parse(valid.replace(fixture.entries[0].url, "../outside.exe"))).toThrow("asset name")
    expect(() =>
      ReleaseMetadata.serialize({
        version: "0.0.3",
        files: [fixture.entries[0], fixture.entries[0]],
        releaseDate: "2026-09-27",
      }),
    ).toThrow("duplicate")
  })

  test("preserves valid prerelease metadata for legacy full releases", async () => {
    const fixture = await metadataFixture()
    const value = {
      version: "0.0.0-beta-20260927",
      files: [fixture.entries[0]],
      releaseDate: "2026-09-27T00:00:00.000Z",
    }
    expect(ReleaseMetadata.parse(ReleaseMetadata.serialize(value)).version).toBe(value.version)
  })

  test("rejects corrupt local installers and stale remote assets", async () => {
    const fixture = await metadataFixture()
    const file = path.join(fixture.root, fixture.entries[0].url)
    const original = await Bun.file(file).text()
    await Bun.write(file, original.replace("installer", "corrupted"))
    await expect(ReleaseMetadata.prepare(fixture.root, fixture.root, "0.0.3")).rejects.toThrow("SHA-512")
    await Bun.write(file, original)
    const batch = await ReleaseMetadata.prepare(fixture.root, fixture.root, "0.0.3")
    const assets = [
      ...fixture.assets,
      new Release.Asset({ id: 99, name: "stale.exe", state: "uploaded", size: 1, digest: fixture.assets[0].digest }),
    ]
    expect(() => ReleaseMetadata.pendingUploads(batch, release({ assets }))).toThrow("stale")
    expect(() => ReleaseMetadata.verifyRemote(batch, release({ assets }))).toThrow("stale")
    await expect(
      ReleaseMetadata.verifyPublic("0.0.3", assets, (name) => Bun.file(path.join(fixture.root, name)).bytes()),
    ).rejects.toThrow("stale")
    await Bun.write(path.join(fixture.root, "stale.exe"), "not a release asset")
    await expect(ReleaseMetadata.prepare(fixture.root, fixture.root, "0.0.3")).rejects.toThrow("stale.exe")
    await expect(ReleaseMetadata.prepare(fixture.root, fixture.root, "0.0.4")).rejects.toThrow("Mixed versions")
  })
})
