export * as McpReadiness from "./readiness.js"

import { DateTime, Effect } from "effect"
import { AssetPublication } from "@omnixa/schema/asset-publication"
import { Composition } from "@omnixa/schema/composition"
import type { McpScope } from "@omnixa/schema/mcp-scope"
import type { Credential } from "../credential.js"
import type { CustomProfile } from "../custom-profile.js"
import { McpConnection } from "./connection.js"
import type { McpCredentialBindingStore } from "./binding/store.js"
import { ID } from "@omnixa/schema/credential"

export interface Sources {
  readonly profiles: CustomProfile.Interface
  readonly connections: McpConnection.Interface
  readonly bindings: McpCredentialBindingStore.Interface
  readonly credentials: Credential.Interface
}

export const read = Effect.fn("McpReadiness.read")(function* (
  publication: AssetPublication.Publication,
  sources: Sources,
) {
  yield* sources.profiles.reload()
  const profiles = yield* sources.profiles.list()
  const facts = yield* sources.connections.facts()
  const bindings = profiles.flatMap((profile) => profile.profile.mcpBindings)
  const definitions = publication.definitions
    .filter((source) => source.kind === "mcp")
    .flatMap((source) => source.assets)
  const entries = [
    ...bindings.map((binding) => ({
      serverName: binding.serverName,
      ref: binding.ref,
      transportFingerprint: McpConnection.transportFingerprint(binding),
      credentialRef: binding.credentialRef,
      binding,
    })),
    ...facts.map((fact) => ({
      serverName: fact.serverName,
      ref: fact.ref,
      transportFingerprint: fact.transportFingerprint,
      credentialRef: fact.credentialRef,
      binding: undefined,
    })),
    ...definitions
      .filter(
        (asset) =>
          !bindings.some((binding) => binding.ref.relativePath === asset.relativePath) &&
          !facts.some((fact) => fact.ref.relativePath === asset.relativePath),
      )
      .map((asset) => ({
        serverName: asset.name,
        ref: { relativePath: asset.relativePath, revision: Composition.Revision.make(asset.revision) },
        transportFingerprint: undefined,
        credentialRef: undefined,
        binding: undefined,
      })),
  ]
  const unique = entries.filter(
    (entry, index) =>
      entries.findIndex(
        (candidate) =>
          candidate.serverName === entry.serverName &&
          candidate.ref.relativePath === entry.ref.relativePath &&
          candidate.ref.revision === entry.ref.revision &&
          candidate.transportFingerprint === entry.transportFingerprint &&
          candidate.credentialRef === entry.credentialRef,
      ) === index,
  )
  return yield* Effect.forEach(unique, (entry) =>
    Effect.gen(function* () {
      const fact = facts.find(
        (fact) =>
          fact.serverName === entry.serverName &&
          fact.ref.relativePath === entry.ref.relativePath &&
          fact.ref.revision === entry.ref.revision &&
          fact.transportFingerprint === entry.transportFingerprint &&
          fact.credentialRef === entry.credentialRef,
      )
      const declaration = definitions.some(
        (asset) => asset.relativePath === entry.ref.relativePath && asset.revision === entry.ref.revision,
      )
      const health =
        fact?.health ??
        (entry.binding === undefined ? undefined : yield* sources.connections.health(entry.serverName, entry.binding))
      const origin: AssetPublication.McpReadiness["sources"][number][] = [
        ...(declaration ? ["declaration" as const] : []),
        ...(entry.binding === undefined ? [] : ["profile-binding" as const]),
        ...(health === undefined ? [] : ["connection" as const]),
        ...(fact === undefined ? [] : ["registration" as const]),
      ]
      const admission = yield* credential(entry.serverName, entry.binding, sources)
      const credentialStatus = fact?.credentialStatus ?? admission.status
      const state =
        credentialStatus === "revoked"
          ? "revoked"
          : credentialStatus === "expired"
            ? "expired"
            : admission.missingBinding
              ? "missing-binding"
              : credentialStatus === "missing"
                ? "missing-credential"
                : health === "offline"
                  ? "connection-failed"
                  : fact !== undefined &&
                      health === "ready" &&
                      (credentialStatus === "available" || credentialStatus === "not-required")
                    ? "registered"
                    : entry.binding === undefined && fact === undefined && health === undefined
                      ? "declared"
                      : "unknown"
      return new AssetPublication.McpReadiness({
        serverName: entry.serverName,
        relativePath: entry.ref.relativePath,
        revision: entry.ref.revision,
        transportFingerprint: entry.transportFingerprint,
        credentialRef: entry.credentialRef,
        state,
        sources: [...origin, ...admission.sources],
        health,
        credentialStatus,
        tools: fact?.tools ?? [],
      })
    }),
  )
})

const credential = Effect.fn("McpReadiness.credential")(function* (
  serverName: string,
  binding: McpScope.McpServerBinding | undefined,
  sources: Sources,
) {
  if (binding === undefined) return { status: undefined, missingBinding: false, sources: [] }
  if (binding.credentialRef === undefined)
    return { status: "not-required" as const, missingBinding: false, sources: [] }
  const admitted = yield* sources.bindings
    .resolve({ serverName, credentialRef: binding.credentialRef })
    .pipe(Effect.result)
  if (admitted._tag === "Failure")
    return {
      status: admitted.failure._tag === "McpBinding.RevokedRefError" ? ("revoked" as const) : ("missing" as const),
      missingBinding: admitted.failure._tag !== "McpBinding.RevokedRefError",
      sources: ["credential-binding" as const],
    }
  const value = yield* sources.credentials.get(ID.make(binding.credentialRef))
  const status =
    value === undefined
      ? ("missing" as const)
      : McpConnection.isCredentialExpired(value.value, (yield* DateTime.nowAsDate).getTime())
        ? ("expired" as const)
        : ("available" as const)
  return { status, missingBinding: false, sources: ["credential-binding" as const, "credential" as const] }
})
