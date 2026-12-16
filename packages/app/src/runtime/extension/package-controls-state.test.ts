import { describe, expect, test } from "bun:test"
import { AbsolutePath } from "@omnixa/schema/schema"
import type { LocalPackage } from "@omnixa/schema/local-package"
import { Project } from "@omnixa/schema/project"
import enDict from "@/runtime/i18n/en"
import zhDict from "@/runtime/i18n/zh"
import { dict as zhtDict } from "@/runtime/i18n/zht"
import { applyRevocationToStatus, resolvePendingControls } from "./package-controls-state"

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
