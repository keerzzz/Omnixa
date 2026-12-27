import { describe, expect, test } from "bun:test"
import { AbsolutePath } from "@omnixa/schema/schema"
import type { GuiExtension } from "@omnixa/schema/gui-extension"
import type { LocalPackage } from "@omnixa/schema/local-package"
import { Project } from "@omnixa/schema/project"
import enDict from "@/runtime/i18n/en"
import zhDict from "@/runtime/i18n/zh"
import { dict as zhtDict } from "@/runtime/i18n/zht"
import { applyRevocationToStatus, packageInstallAction, resolvePendingControls } from "./package-controls-state"

const location = {
  directory: AbsolutePath.make("/proj/a"),
  project: {
    id: Project.ID.make("proj-a"),
    directory: AbsolutePath.make("/proj/a"),
    canonical: AbsolutePath.make("/proj/a"),
  },
}

const releaseA: LocalPackage.Release = {
  id: "demo.pkg",
  name: "Demo",
  version: "1.0.0",
  digest: "a".repeat(64),
  capabilities: ["window.settings", "server.rpc"],
  management: { page: "demo.page", rpc: "demo.rpc" },
}

const releaseB: LocalPackage.Release = {
  ...releaseA,
  version: "2.0.0",
  digest: "b".repeat(64),
}

const otherPkg: LocalPackage.Release = {
  ...releaseA,
  id: "other.pkg",
  digest: "c".repeat(64),
}

describe("resolvePendingControls", () => {
  test("pending switch exposes resume, restore A, disable, window phase, and error reason", () => {
    const item: LocalPackage.Command = {
      id: releaseB.id,
      version: releaseB.version,
      digest: releaseB.digest,
      action: "switch",
      operation: "op-switch-1",
      window: 1,
      port: 1,
      confirmed: 1000,
      location,
      before: { selected: releaseA, enabled: true, candidate: releaseB },
      phase: "window",
      error: "renderer_mount_failed",
    }

    const desktop: LocalPackage.Selection = { selected: releaseB, enabled: true, recovery: releaseA }
    const controls = resolvePendingControls(item, desktop, [releaseA.digest, releaseB.digest])
    expect(controls.canResume).toBe(true)
    expect(controls.restoreRelease).toEqual(releaseA)
    expect(controls.restoreBlockedRelease).toBeUndefined()
    expect(controls.disableRelease).toEqual(releaseB)
    expect(controls.waitingForWindow).toBe(true)
    expect(controls.error).toBe("renderer_mount_failed")
  })

  test("pending switch blocks restore when prior A lost approval and keeps disable available", () => {
    const item: LocalPackage.Command = {
      id: releaseB.id,
      version: releaseB.version,
      digest: releaseB.digest,
      action: "switch",
      operation: "op-switch-2",
      window: 1,
      port: 1,
      confirmed: 1000,
      location,
      before: { selected: releaseA, enabled: true, candidate: releaseB },
      phase: "backend",
      error: "backend_inactive",
    }

    const desktop: LocalPackage.Selection = { selected: releaseB, enabled: true, recovery: releaseA }
    const controls = resolvePendingControls(item, desktop, [releaseB.digest])
    expect(controls.canResume).toBe(true)
    expect(controls.restoreRelease).toBeUndefined()
    expect(controls.restoreBlockedRelease).toEqual(releaseA)
    expect(controls.disableRelease).toEqual(releaseB)

    const native = resolvePendingControls(item, desktop, [], undefined, true)
    expect(native.needsApproval).toBe(true)
    expect(native.canResume).toBe(true)
    expect(native.restoreRelease).toEqual(releaseA)
    expect(controls.waitingForWindow).toBe(false)
    expect(controls.error).toBe("backend_inactive")
  })

  test("pending restore exposes retry when approved and disable even when approval is lost", () => {
    const item: LocalPackage.Command = {
      id: releaseA.id,
      version: releaseA.version,
      digest: releaseA.digest,
      action: "restore",
      operation: "op-restore-1",
      window: 1,
      port: 1,
      confirmed: 1000,
      location,
      before: { selected: releaseB, enabled: true, recovery: releaseA },
      phase: "backend",
      error: "backend_inactive",
    }

    const desktop: LocalPackage.Selection = { selected: releaseA, enabled: true, recovery: releaseB }

    const approvedControls = resolvePendingControls(item, desktop, [releaseA.digest])
    expect(approvedControls.canResume).toBe(true)
    expect(approvedControls.disableRelease).toEqual(releaseA)

    const unapprovedControls = resolvePendingControls(item, desktop, [])
    expect(unapprovedControls.canResume).toBe(false)
    expect(unapprovedControls.needsApproval).toBe(true)
    expect(unapprovedControls.disableRelease).toEqual(releaseA)

    const mismatchedEnable = resolvePendingControls({ ...item, action: "enable", digest: "f".repeat(64) }, desktop, [])
    expect(mismatchedEnable.canResume).toBe(false)
    expect(mismatchedEnable.disableRelease).toBeUndefined()
  })

  test("pending window_version_conflict exposes explicit current/target versions for switch confirmation instead of silent resume", () => {
    const conflictItem: LocalPackage.Command = {
      id: releaseB.id,
      version: releaseB.version,
      digest: releaseB.digest,
      action: "enable",
      operation: "op-conflict-1",
      window: 1,
      port: 1,
      confirmed: 1000,
      location,
      before: { selected: releaseB, enabled: false },
      phase: "window",
      error: "window_version_conflict:1.0.0:2.0.0",
    }

    const desktop: LocalPackage.Selection = { selected: releaseB, enabled: true }
    const controls = resolvePendingControls(conflictItem, desktop, [releaseB.digest])
    expect(controls.canResume).toBe(true)
    expect(controls.waitingForWindow).toBe(true)
    expect(controls.windowConflict).toEqual({ currentVersion: "1.0.0", targetVersion: "2.0.0" })

    const liveOverride = resolvePendingControls(
      { ...conflictItem, error: "renderer_mount_failed" },
      desktop,
      [releaseB.digest],
      [
        {
          id: releaseB.id,
          currentVersion: "1.1.0",
          currentDigest: releaseA.digest,
          targetVersion: releaseB.version,
          targetDigest: releaseB.digest,
        },
      ],
    )

    expect(liveOverride.windowConflict).toEqual({ currentVersion: "1.1.0", targetVersion: "2.0.0" })

    const otherControls = resolvePendingControls({ ...conflictItem, error: "renderer_mount_failed" }, desktop, [
      releaseB.digest,
    ])

    expect(otherControls.windowConflict).toBeUndefined()
  })
})

describe("applyRevocationToStatus", () => {
  const status: LocalPackage.Status = {
    instance: "inst-1",
    location,
    packages: [
      { selected: releaseB, enabled: true, recovery: releaseA },
      { selected: otherPkg, enabled: true },
    ],
    desktop: [
      { selected: releaseB, enabled: true, recovery: releaseA },
      { selected: otherPkg, enabled: true },
    ],
    pending: [],
    active: [releaseB.digest, otherPkg.digest],
    mounted: [releaseB.digest, otherPkg.digest],
  }

  test("digest-scoped revoke of outgoing A never drops newly mounted B or coexisting plugin", () => {
    const next = applyRevocationToStatus(status, releaseA.id, releaseA.digest)
    expect(next?.mounted).toEqual([releaseB.digest, otherPkg.digest])
  })

  test("package-scoped revoke drops only that package while leaving coexisting plugin mounted", () => {
    const next = applyRevocationToStatus(status, releaseB.id)
    expect(next?.mounted).toEqual([otherPkg.digest])
  })

  test("target-wide revoke clears all mounted digests", () => {
    const next = applyRevocationToStatus(status)
    expect(next?.mounted).toEqual([])
  })
})

describe("P1-C window version conflict i18n copy", () => {
  test("all three locales display both current and target versions and switch/kept copy", () => {
    for (const dict of [enDict, zhDict, zhtDict]) {
      expect(dict["settings.extensionCenter.windowVersionConflict"]).toContain("{{current}}")
      expect(dict["settings.extensionCenter.windowVersionConflict"]).toContain("{{target}}")
      expect(dict["settings.extensionCenter.windowVersionConflictKept"]).toContain("{{current}}")
      expect(dict["settings.extensionCenter.switchWindowVersion"].length).toBeGreaterThan(0)
    }
  })
})

describe("native installation request eligibility", () => {
  const preview = {
    manifest: {
      schema: "omnixa.local-package/1",
      id: "acme.pool",
      name: "Pool",
      version: "1",
      hostVersion: "0.0.30",
      capabilities: ["server.rpc"],
      assets: [],
      server: { id: "acme.pool.server", entry: "server.cjs", imports: ["@omnixa/plugin"] },
    },
    contentDigest: "d".repeat(64),
    issues: ["executable"],
    files: [],
  } satisfies GuiExtension.Preview

  test("refuses same-version replacements in either inventory, including staged and recovery releases", () => {
    const known = { ...releaseA, id: preview.manifest.id, version: preview.manifest.version }
    const other = { ...known, version: "2" }
    const selected = { selected: other, enabled: true }

    for (const row of [
      { ...selected, selected: known },
      { ...selected, candidate: known },
      { ...selected, recovery: known },
    ]) {
      for (const status of [
        { desktop: [row], packages: [] },
        { desktop: [], packages: [row] },
      ]) {
        expect(packageInstallAction(preview, [], true, status)).toBe("conflict")
        expect(packageInstallAction(preview, [preview.contentDigest], true, status)).toBe("conflict")
        expect(packageInstallAction({ ...preview, contentDigest: known.digest }, [], true, status)).toBe("approve")
      }
    }

    expect(packageInstallAction(preview, [], true, { desktop: [selected], packages: [] })).toBe("approve")
  })

  test.each([
    {
      name: "ordinary unapproved server-only package can request native approval",
      lifecycle: true,
      approved: [],
      expected: "approve",
    },
    {
      name: "ordinary approved digest can install after fresh confirmation",
      lifecycle: true,
      approved: [preview.contentDigest],
      expected: "install",
    },
    {
      name: "old host still requires a previously approved digest",
      lifecycle: false,
      approved: [],
      expected: undefined,
    },
    {
      name: "pilot approved digest behavior remains",
      lifecycle: false,
      approved: [preview.contentDigest],
      expected: "install",
    },
  ])("$name", ({ lifecycle, approved, expected }) => {
    expect(packageInstallAction(preview, approved, lifecycle)).toBe(expected)
  })
  test("ordinary native approval never opens legacy renderer or third-party main execution", () => {
    for (const manifest of [
      { ...preview.manifest, renderer: "renderer.cjs", imports: { renderer: ["@omnixa/gui-extensions/sdk"] } },
      { ...preview.manifest, main: "main.cjs" },
    ])
      expect(packageInstallAction({ ...preview, manifest }, [preview.contentDigest], true)).toBeUndefined()

    for (const changed of [
      { ...preview, installedVersion: "1" },
      { ...preview, issues: ["executable", "hostMismatch"] as const },
      { ...preview, issues: undefined },
    ])
      expect(packageInstallAction(changed, [], true)).toBeUndefined()
  })
  test("pure documents remain installable without an execution approval", () => {
    const manifest: GuiExtension.LocalPackage = {
      schema: "omnixa.local-package/1",
      id: "acme.notes",
      name: "Notes",
      version: "1",
      hostVersion: "0.0.30",
      capabilities: ["asset.skill"],
      assets: [{ kind: "skill", path: "skills/notes/SKILL.md" }],
    }

    expect(packageInstallAction({ ...preview, manifest, issues: [] }, [], true)).toBe("install")
  })
})
