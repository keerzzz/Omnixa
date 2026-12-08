import { describe, expect, test } from "bun:test"
import { Schema } from "effect"
import { AssetPublication } from "../src/asset-publication.js"
import { Composition } from "../src/composition.js"

describe("AssetPublication MCP readiness identity", () => {
  const legacy = {
    serverName: "evidence",
    relativePath: "evidence.md",
    revision: "b".repeat(64),
    state: "declared" as const,
    sources: ["declaration"] as const,
    tools: [],
  }

  test("keeps old readiness summaries without binding identity readable and unchanged", () => {
    const decoded = Schema.decodeUnknownSync(AssetPublication.McpReadiness)(legacy)
    expect(decoded.transportFingerprint).toBeUndefined()
    expect(decoded.credentialRef).toBeUndefined()
    expect(Schema.encodeSync(AssetPublication.McpReadiness)(decoded)).toEqual(legacy)
    const codec = Schema.toCodecJson(AssetPublication.McpReadiness)
    expect(Schema.encodeSync(codec)(Schema.decodeUnknownSync(codec)(legacy))).toEqual(legacy)
  })

  test("round-trips the exact transport digest and opaque credential reference", () => {
    const input = {
      ...legacy,
      transportFingerprint: Composition.Digest.make("a".repeat(64)),
      credentialRef: "cred_" + "c".repeat(32),
      state: "registered",
      sources: ["declaration", "profile-binding", "connection", "registration", "credential-binding", "credential"],
      health: "ready",
      credentialStatus: "available",
      tools: ["mcp_evidence_echo"],
    } satisfies typeof AssetPublication.McpReadiness.Encoded
    const decoded = Schema.decodeUnknownSync(AssetPublication.McpReadiness)(input)
    expect(decoded.transportFingerprint).toBe(input.transportFingerprint)
    expect(decoded.credentialRef).toBe(input.credentialRef)
    expect(Schema.encodeSync(AssetPublication.McpReadiness)(decoded)).toEqual(input)
    const codec = Schema.toCodecJson(AssetPublication.McpReadiness)
    expect(Schema.encodeSync(codec)(Schema.decodeUnknownSync(codec)(input))).toEqual(input)
  })

  test("omits undefined optional identity properties from runtime and JSON encoding", () => {
    const readiness = new AssetPublication.McpReadiness({
      ...legacy,
      transportFingerprint: undefined,
      credentialRef: undefined,
      health: undefined,
      credentialStatus: undefined,
    })
    expect(Schema.encodeSync(AssetPublication.McpReadiness)(readiness)).toEqual(legacy)
    expect(Schema.encodeSync(Schema.toCodecJson(AssetPublication.McpReadiness))(readiness)).toEqual(legacy)
  })
})
