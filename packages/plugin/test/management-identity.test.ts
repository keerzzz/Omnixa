import { expect, test } from "bun:test"
import { generateKeyPairSync, sign } from "node:crypto"
import { Schema } from "effect"
import {
  MANAGEMENT_BUILD_MAX_IDENTITY_BYTES,
  MANAGEMENT_BUILD_MAX_PAYLOAD_BYTES,
  ManagementBuildManifest,
  ManagementBuildTrust,
  verifyManagementBuildIdentity,
} from "../src/management-identity.js"

const signing = generateKeyPairSync("ed25519")
const other = generateKeyPairSync("ed25519")
const manifest = {
  schema: "omnixa.management-build/1",
  buildID: "0.0.31+review.20261223.1",
  channel: "dev",
  platform: "linux",
  arch: "x64",
  files: [
    { role: "desktop", path: "omnixa", size: 0, sha256: "a".repeat(64) },
    { role: "app", path: "resources/app.asar", size: 128, sha256: "b".repeat(64) },
    { role: "cli", path: "resources/omnixa-cli", size: 256, sha256: "c".repeat(64) },
    { role: "runtime", path: "libEGL.so", size: 64, sha256: "d".repeat(64) },
  ],
} satisfies ManagementBuildManifest
const trust = {
  buildID: manifest.buildID,
  channel: manifest.channel,
  platform: manifest.platform,
  arch: manifest.arch,
  keys: [{ id: "review", publicKey: signing.publicKey.export({ type: "spki", format: "pem" }).toString() }],
} satisfies ManagementBuildTrust

function identity(value: unknown = manifest, key = signing.privateKey, keyID = "review") {
  const payload = typeof value === "string" ? value : JSON.stringify(value)
  return JSON.stringify({
    schema: "omnixa.management-build-envelope/1",
    keyID,
    payload,
    signature: sign(null, Buffer.from(payload, "utf8"), key).toString("base64url"),
  })
}

test("authenticates the exact build and target using real Ed25519 and shared strict schemas", () => {
  expect(Schema.decodeUnknownOption(ManagementBuildManifest)(manifest)._tag).toBe("Some")
  expect(Schema.decodeUnknownOption(ManagementBuildTrust)(trust)._tag).toBe("Some")
  expect(verifyManagementBuildIdentity(identity(), trust)).toEqual({ ok: true, manifest })
  expect(verifyManagementBuildIdentity(identity({ ...manifest, files: manifest.files.slice(0, 3) }), trust)).toEqual({
    ok: true,
    manifest: { ...manifest, files: manifest.files.slice(0, 3) },
  })
})

test("verifies the original UTF-8 payload bytes without JSON normalization", () => {
  const payload = JSON.stringify(manifest, null, 2)
  const frame = {
    schema: "omnixa.management-build-envelope/1",
    keyID: "review",
    payload,
    signature: sign(null, Buffer.from(payload, "utf8"), signing.privateKey).toString("base64url"),
  }
  expect(verifyManagementBuildIdentity(JSON.stringify(frame), trust)).toEqual({ ok: true, manifest })
  expect(verifyManagementBuildIdentity(JSON.stringify({ ...frame, payload: JSON.stringify(manifest) }), trust)).toEqual(
    {
      ok: false,
      reason: "invalid_signature",
    },
  )
  expect(
    verifyManagementBuildIdentity(identity({ ...manifest, buildID: "发布构建" }), { ...trust, buildID: "发布构建" }),
  ).toMatchObject({
    ok: true,
  })
})

test("uses only independent local roots and rejects unknown or mismatched signing keys", () => {
  expect(verifyManagementBuildIdentity(identity(), { ...trust, keys: [] })).toEqual({
    ok: false,
    reason: "empty_trust",
  })
  expect(verifyManagementBuildIdentity(identity(manifest, other.privateKey), trust)).toEqual({
    ok: false,
    reason: "invalid_signature",
  })
  expect(verifyManagementBuildIdentity(identity(manifest, other.privateKey, "peer-supplied"), trust)).toEqual({
    ok: false,
    reason: "unknown_key",
  })
  expect(verifyManagementBuildIdentity(identity({ ...manifest, keys: trust.keys }), trust)).toEqual({
    ok: false,
    reason: "invalid_manifest",
  })
  const frame = {
    schema: "omnixa.management-build-envelope/1",
    keyID: "review",
    payload: JSON.stringify(manifest),
    signature: sign(null, Buffer.from(JSON.stringify(manifest)), other.privateKey).toString("base64url"),
    publicKey: other.publicKey.export({ type: "spki", format: "pem" }).toString(),
  }
  expect(verifyManagementBuildIdentity(JSON.stringify(frame), trust)).toEqual({ ok: false, reason: "invalid_envelope" })
})

test("rejects correctly signed historical and same-version alternate builds", () => {
  for (const buildID of ["0.0.31+review.20261222.9", "0.0.31+review.20261223.2"]) {
    expect(verifyManagementBuildIdentity(identity({ ...manifest, buildID }), trust)).toEqual({
      ok: false,
      reason: "build_mismatch",
    })
  }
})

test("rejects correctly signed wrong channels, architectures, and platforms", () => {
  expect(verifyManagementBuildIdentity(identity({ ...manifest, channel: "beta" }), trust)).toEqual({
    ok: false,
    reason: "channel_mismatch",
  })
  expect(verifyManagementBuildIdentity(identity({ ...manifest, arch: "arm64" }), trust)).toEqual({
    ok: false,
    reason: "arch_mismatch",
  })
  expect(verifyManagementBuildIdentity(identity({ ...manifest, platform: "darwin" }), trust)).toEqual({
    ok: false,
    reason: "invalid_manifest",
  })
})

test("requires exactly one desktop, app, and CLI role and unique paths", () => {
  const variants = [
    manifest.files.filter((file) => file.role !== "desktop"),
    [...manifest.files, { ...manifest.files[0], path: "another-desktop" }],
    [...manifest.files, { ...manifest.files[1], path: "another-app.asar" }],
    [...manifest.files, { ...manifest.files[2], path: "another-cli" }],
    [...manifest.files, { ...manifest.files[3] }],
    [...manifest.files.slice(0, 3), { ...manifest.files[3], path: manifest.files[0].path }],
  ]
  for (const files of variants) {
    expect(verifyManagementBuildIdentity(identity({ ...manifest, files }), trust)).toEqual({
      ok: false,
      reason: "invalid_manifest",
    })
  }
})

test.each([
  "/opt/omnixa",
  "../omnixa",
  "resources/../omnixa",
  "./omnixa",
  "resources/./app.asar",
  "resources//app.asar",
  "resources/",
  "resources\\app.asar",
  "C:/omnixa.exe",
  "resources/\u0000app.asar",
  "resources/\napp.asar",
])("rejects unsafe relative POSIX path %j", (path) => {
  expect(
    verifyManagementBuildIdentity(
      identity({ ...manifest, files: [{ ...manifest.files[0], path }, ...manifest.files.slice(1)] }),
      trust,
    ),
  ).toEqual({ ok: false, reason: "invalid_manifest" })
})

test("rejects unsafe sizes, malformed hashes, identifiers, and excessive file counts", () => {
  for (const size of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    expect(
      verifyManagementBuildIdentity(
        identity({ ...manifest, files: [{ ...manifest.files[0], size }, ...manifest.files.slice(1)] }),
        trust,
      ),
    ).toEqual({ ok: false, reason: "invalid_manifest" })
  }
  for (const sha256 of ["A".repeat(64), "a".repeat(63), "g".repeat(64)]) {
    expect(
      verifyManagementBuildIdentity(
        identity({ ...manifest, files: [{ ...manifest.files[0], sha256 }, ...manifest.files.slice(1)] }),
        trust,
      ),
    ).toEqual({ ok: false, reason: "invalid_manifest" })
  }
  for (const buildID of ["", " ", "review\n", "r".repeat(257)]) {
    expect(verifyManagementBuildIdentity(identity({ ...manifest, buildID }), trust)).toEqual({
      ok: false,
      reason: "invalid_manifest",
    })
  }
  expect(
    verifyManagementBuildIdentity(
      identity({
        ...manifest,
        files: [
          ...manifest.files.slice(0, 3),
          ...Array.from({ length: 254 }, (_, index) => ({ ...manifest.files[3], path: "runtime/" + index })),
        ],
      }),
      trust,
    ),
  ).toEqual({ ok: false, reason: "invalid_manifest" })
})

test("rejects malformed and noncanonical signatures without throwing", () => {
  const payload = JSON.stringify(manifest)
  const signature = sign(null, Buffer.from(payload), signing.privateKey).toString("base64url")
  for (const value of ["", "!".repeat(86), signature + "=", signature.slice(1), signature.slice(0, -1) + "B"]) {
    expect(
      verifyManagementBuildIdentity(
        JSON.stringify({ schema: "omnixa.management-build-envelope/1", keyID: "review", payload, signature: value }),
        trust,
      ),
    ).toEqual({ ok: false, reason: "invalid_signature" })
  }
})

test("rejects malformed, private, and non-Ed25519 keys without throwing", () => {
  const ec = generateKeyPairSync("ec", { namedCurve: "prime256v1" })
  for (const publicKey of [
    "not PEM",
    "-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----\n",
    signing.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    ec.publicKey.export({ type: "spki", format: "pem" }).toString(),
    trust.keys[0].publicKey + "unexpected suffix",
  ]) {
    expect(verifyManagementBuildIdentity(identity(), { ...trust, keys: [{ id: "review", publicKey }] })).toEqual({
      ok: false,
      reason: "invalid_key",
    })
  }
})

test("rejects malformed JSON, schema mismatches, and excess fields at every decoded boundary", () => {
  for (const value of ["", "{", "[]", "null", "42", JSON.stringify({ schema: "other" })]) {
    expect(verifyManagementBuildIdentity(value, trust)).toEqual({ ok: false, reason: "invalid_envelope" })
  }
  for (const value of ["{", "[]", "null", "42", { ...manifest, extra: true }]) {
    expect(verifyManagementBuildIdentity(identity(value), trust)).toEqual({ ok: false, reason: "invalid_manifest" })
  }
  expect(
    verifyManagementBuildIdentity(
      identity({ ...manifest, files: [{ ...manifest.files[0], extra: true }, ...manifest.files.slice(1)] }),
      trust,
    ),
  ).toEqual({ ok: false, reason: "invalid_manifest" })
  expect(
    Schema.decodeUnknownOption(ManagementBuildManifest, { onExcessProperty: "error" })({ ...manifest, extra: true })
      ._tag,
  ).toBe("None")
  expect(
    Schema.decodeUnknownOption(ManagementBuildTrust, { onExcessProperty: "error" })({ ...trust, extra: true })._tag,
  ).toBe("None")
  expect(
    Schema.decodeUnknownOption(ManagementBuildTrust, { onExcessProperty: "error" })({
      ...trust,
      keys: [{ ...trust.keys[0], extra: true }],
    })._tag,
  ).toBe("None")
  expect(verifyManagementBuildIdentity(identity(), { ...trust, keys: [trust.keys[0], trust.keys[0]] })).toEqual({
    ok: false,
    reason: "invalid_trust",
  })
  expect(
    verifyManagementBuildIdentity(identity(), {
      ...trust,
      keys: Array.from({ length: 17 }, (_, index) => ({ ...trust.keys[0], id: "root-" + index })),
    }),
  ).toEqual({ ok: false, reason: "invalid_trust" })
})

test("enforces envelope and payload byte limits including multibyte UTF-8", () => {
  expect(verifyManagementBuildIdentity(" ".repeat(MANAGEMENT_BUILD_MAX_IDENTITY_BYTES + 1), trust)).toEqual({
    ok: false,
    reason: "identity_too_large",
  })
  expect(
    verifyManagementBuildIdentity("界".repeat(Math.floor(MANAGEMENT_BUILD_MAX_IDENTITY_BYTES / 3) + 1), trust),
  ).toEqual({
    ok: false,
    reason: "identity_too_large",
  })
  const payload = JSON.stringify({
    ...manifest,
    buildID: "界".repeat(Math.floor(MANAGEMENT_BUILD_MAX_PAYLOAD_BYTES / 3)),
  })
  expect(verifyManagementBuildIdentity(identity(payload), trust)).toEqual({ ok: false, reason: "payload_too_large" })
})
