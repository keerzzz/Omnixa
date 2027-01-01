import { describe, expect, test } from "bun:test"
import {
  activeConnectionRef,
  clampWeightSlider,
  computeWeightShares,
  describeDefaultSelection,
  effectiveDefaultGroup,
  hasMissingQuotaObservations,
  isQuotaStrategy,
  nextObservationBoundary,
  quotaObservationStatus,
  resolveQuotaObservation,
  WEIGHT_SLIDER_MAX,
  WEIGHT_SLIDER_MIN,
} from "./helpers"

describe("settings routing helpers", () => {
  test("does not bind an inactive account when the default is an environment connection or absent", () => {
    const account = {
      type: "credential" as const,
      id: "cred_spare",
      label: "Spare",
      method: "key" as const,
      active: false,
    }

    const value = { id: "provider", name: "Provider", methods: [], connections: [account] }
    expect(activeConnectionRef(value)).toBeUndefined()
    expect(activeConnectionRef({ ...value, connections: [{ type: "env", name: "PROVIDER_KEY" }, account] })).toEqual({
      type: "env",
      name: "PROVIDER_KEY",
    })
  })

  test("enforces a strictly positive weight slider floor and clamps display bounds", () => {
    expect(WEIGHT_SLIDER_MIN).toBeGreaterThan(0)
    expect(clampWeightSlider(undefined)).toBe(1)
    expect(clampWeightSlider(0)).toBe(1)
    expect(clampWeightSlider(-2)).toBe(1)
    expect(clampWeightSlider(0.005)).toBe(WEIGHT_SLIDER_MIN)
    expect(clampWeightSlider(2.5)).toBe(2.5)
    expect(clampWeightSlider(50)).toBe(WEIGHT_SLIDER_MAX)
  })

  test("computes normalized weight shares and suppresses shares on invalid non-positive values", () => {
    expect(computeWeightShares([])).toEqual([])
    expect(computeWeightShares([undefined, undefined])).toEqual([50, 50])
    expect(computeWeightShares([2.5, 1.25])).toEqual([67, 33])
    expect(computeWeightShares([1, 3])).toEqual([25, 75])
    expect(computeWeightShares([1, 4])).toEqual([20, 80])
    expect(computeWeightShares([0, 2])).toEqual([undefined, undefined])
    expect(computeWeightShares([Number.NaN, 1])).toEqual([undefined, undefined])
  })

  test("matches quota observations against actual connections, observedAt, and freshUntil consistently", () => {
    expect(isQuotaStrategy("order")).toBe(false)
    expect(isQuotaStrategy("weight")).toBe(false)
    expect(isQuotaStrategy("cheap")).toBe(false)
    expect(isQuotaStrategy("drain")).toBe(true)
    expect(isQuotaStrategy("free")).toBe(true)

    const now = 1_000_000
    const acctA = { type: "credential" as const, id: "acct-a" }
    const acctB = { type: "credential" as const, id: "acct-b" }

    expect(
      activeConnectionRef({
        id: "provider",
        name: "Provider",
        methods: [],
        connections: [
          { type: "credential", id: "acct-a", label: "Account A", method: "key" },
          { type: "credential", id: "acct-b", label: "Account B", method: "key" },
        ],
      }),
    ).toEqual(acctA)

    // Unresolved integrations must never treat an untagged observation as known for the active connection.
    const untaggedFresh = { status: "known", observedAt: now - 1_000, freshUntil: now + 60_000 }
    expect(
      resolveQuotaObservation({
        observation: untaggedFresh,
        targetConnection: undefined,
        targetResolved: false,
      }),
    ).toBeUndefined()
    expect(
      hasMissingQuotaObservations({
        strategy: "usage",
        members: [{ id: "alpha", providerID: "provider" }],
        quotaFor: () => untaggedFresh,
        activeConnectionFor: () => ({ resolved: false, connection: undefined }),
        now,
      }),
    ).toBe(true)

    // Confirmed connectionless target accepts an untagged observation.
    expect(
      resolveQuotaObservation({
        observation: untaggedFresh,
        targetConnection: undefined,
        targetResolved: true,
      }),
    ).toEqual(untaggedFresh)

    // Active connection is A, but quota has no connection provenance -> rejected whether fresh or expired.
    expect(
      resolveQuotaObservation({
        observation: untaggedFresh,
        targetConnection: acctA,
        targetResolved: true,
      }),
    ).toBeUndefined()
    expect(
      resolveQuotaObservation({
        observation: { status: "known", observedAt: now - 120_000, freshUntil: now - 60_000 },
        targetConnection: acctA,
        targetResolved: true,
      }),
    ).toBeUndefined()
    expect(
      hasMissingQuotaObservations({
        strategy: "usage",
        members: [{ id: "alpha", providerID: "provider" }],
        quotaFor: () => untaggedFresh,
        activeConnectionFor: () => ({ resolved: true, connection: acctA }),
        now,
      }),
    ).toBe(true)

    // Active connection is A, but quota belongs to B -> rejected as unknown and flagged missing.
    expect(
      resolveQuotaObservation({
        observation: { status: "known", connection: acctB, observedAt: now - 1_000, freshUntil: now + 60_000 },
        targetConnection: acctA,
        targetResolved: true,
      }),
    ).toBeUndefined()
    expect(
      hasMissingQuotaObservations({
        strategy: "usage",
        members: [{ id: "alpha", providerID: "provider" }],
        quotaFor: () => ({ status: "known", connection: acctB, observedAt: now - 1_000, freshUntil: now + 60_000 }),
        activeConnectionFor: () => ({ resolved: true, connection: acctA }),
        now,
      }),
    ).toBe(true)

    // Explicit connection A with future observedAt -> treated as unknown and flagged missing.
    const futureObs = { status: "known", connection: acctA, observedAt: now + 30_000, freshUntil: now + 120_000 }
    expect(quotaObservationStatus(futureObs, now)).toBe("unknown")
    expect(
      hasMissingQuotaObservations({
        strategy: "usage",
        members: [{ id: "alpha", providerID: "provider", connections: [{ ref: acctA }] }],
        quotaFor: () => futureObs,
        activeConnectionFor: () => ({ resolved: true, connection: acctA }),
        now,
      }),
    ).toBe(true)

    // Explicit empty connections remain legal with no missing quota warning.
    expect(
      hasMissingQuotaObservations({
        strategy: "drain",
        members: [{ id: "alpha", providerID: "provider", connections: [] }],
        quotaFor: () => undefined,
        activeConnectionFor: () => ({ resolved: true, connection: acctA }),
        now,
      }),
    ).toBe(false)

    // Fresh observation matching explicit connection A is known and not missing; once past freshUntil it becomes stale.
    const freshObs = { status: "known", connection: acctA, observedAt: now - 1_000, freshUntil: now + 60_000 }
    expect(quotaObservationStatus(freshObs, now)).toBe("known")
    expect(quotaObservationStatus(freshObs, now + 60_000)).toBe("stale")
    expect(
      hasMissingQuotaObservations({
        strategy: "usage",
        members: [{ id: "alpha", providerID: "provider", connections: [{ ref: acctA }] }],
        quotaFor: () => freshObs,
        activeConnectionFor: () => ({ resolved: true, connection: acctA }),
        now,
      }),
    ).toBe(false)
    expect(
      hasMissingQuotaObservations({
        strategy: "usage",
        members: [{ id: "alpha", providerID: "provider", connections: [{ ref: acctA }] }],
        quotaFor: () => freshObs,
        activeConnectionFor: () => ({ resolved: true, connection: acctA }),
        now: now + 60_000,
      }),
    ).toBe(true)

    // Next observation boundary selects the earliest future observedAt / freshUntil / quote validity timestamp.
    expect(
      nextObservationBoundary({
        members: [{ id: "alpha", providerID: "provider" }],
        quotaFor: () => ({ status: "known", observedAt: now + 30_000, freshUntil: now + 90_000 }),
        quoteFor: () => ({ status: "known", validUntil: now + 45_000 }),
        now,
      }),
    ).toBe(now + 30_000)
    expect(
      nextObservationBoundary({
        members: [{ id: "alpha", providerID: "provider" }],
        quotaFor: () => ({ status: "known", observedAt: now - 10_000, freshUntil: now - 1 }),
        now,
      }),
    ).toBeUndefined()
  })

  test("marks Default only on the effective winning layer and formats read-only default selections", () => {
    const globalSource = { scope: "global" as const, path: "/home/test/.config/omnixa/omnixa.jsonc" }
    const projectSource = { scope: "project" as const, path: "/projects/demo/omnixa.jsonc" }

    const globalDef = {
      groupID: "fast",
      source: globalSource,
      inherited: [],
      definition: {
        name: "Global fast",
        enabled: false,
        members: [],
        strategy: "order" as const,
        affinity: "turn" as const,
      },
    }

    const projectDef = {
      groupID: "fast",
      source: projectSource,
      inherited: [globalSource],
      definition: {
        name: "Project fast",
        enabled: true,
        members: [],
        strategy: "order" as const,
        affinity: "turn" as const,
      },
    }

    const read = {
      targets: [],
      defaultSelection: { type: "group" as const, groupID: "fast" },
      definitions: [globalDef, projectDef],
      effective: [{ groupID: "fast", source: projectSource, definition: projectDef.definition }],
    }

    expect(effectiveDefaultGroup(read)).toBe(projectDef)
    expect(effectiveDefaultGroup(read) === globalDef).toBe(false)

    // Two pathless virtual sources with identical scope/path select only the last (winning) layer.
    const virtualSource = { scope: "virtual" as const }

    const retiredVirtual = {
      groupID: "route",
      source: virtualSource,
      inherited: [],
      definition: {
        name: "Retired virtual",
        enabled: false,
        members: [],
        strategy: "order" as const,
        affinity: "turn" as const,
      },
    }

    const winningVirtual = {
      groupID: "route",
      source: { ...virtualSource },
      inherited: [virtualSource],
      definition: {
        name: "Winning virtual",
        enabled: true,
        members: [],
        strategy: "order" as const,
        affinity: "turn" as const,
      },
    }

    const virtualRead = {
      targets: [],
      defaultSelection: { type: "group" as const, groupID: "route" },
      definitions: [retiredVirtual, winningVirtual],
      effective: [{ groupID: "route", source: winningVirtual.source, definition: winningVirtual.definition }],
    }

    expect(effectiveDefaultGroup(virtualRead)).toBe(winningVirtual)
    expect(effectiveDefaultGroup(virtualRead) === retiredVirtual).toBe(false)

    // An unnamed effective layer uses groupID rather than borrowing a lower-priority layer's display name.
    const unnamedProject = {
      groupID: "route",
      source: projectSource,
      inherited: [globalSource],
      definition: { name: "", enabled: true, members: [], strategy: "order" as const, affinity: "turn" as const },
    }

    expect(
      describeDefaultSelection({
        selection: { type: "group", groupID: "route" },
        effective: [{ groupID: "route", source: projectSource, definition: unnamedProject.definition }],
        definitions: [
          { ...globalDef, groupID: "route", definition: { ...globalDef.definition, name: "Retired global" } },
          unnamedProject,
        ],
        findModel: () => undefined,
      }),
    ).toEqual({ kind: "group", groupID: "route", name: "route" })

    expect(
      describeDefaultSelection({
        selection: read.defaultSelection,
        effective: read.effective,
        definitions: read.definitions,
        findModel: () => undefined,
      }),
    ).toEqual({ kind: "group", groupID: "fast", name: "Project fast" })

    expect(
      describeDefaultSelection({
        selection: { providerID: "anthropic", id: "claude-sonnet", variant: "high" },
        effective: [],
        definitions: [],
        findModel: () => ({ name: "Claude Sonnet" }),
      }),
    ).toEqual({
      kind: "model",
      providerID: "anthropic",
      modelID: "claude-sonnet",
      name: "Claude Sonnet",
      variant: "high",
    })

    expect(
      describeDefaultSelection({
        selection: undefined,
        effective: [],
        definitions: [],
        findModel: () => undefined,
      }),
    ).toBeUndefined()
  })
})
