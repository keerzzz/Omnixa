import { afterEach, expect, test } from "bun:test"
import { generateKeyPairSync } from "node:crypto"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { readManagementBuildTrust } from "../src/management-build"

const directories: string[] = []
afterEach(() => directories.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true })))

test("builds remain closed without explicit identity configuration", () => {
  expect(readManagementBuildTrust(undefined, { channel: "dev", platform: "linux", arch: "x64" })).toBeNull()
})

test("only embeds a valid explicit public trust configuration for the exact target", () => {
  const directory = mkdtempSync(path.join(tmpdir(), "omnixa-build-trust-"))
  directories.push(directory)
  const file = path.join(directory, "trust.json")
  const trust = {
    buildID: "isolated-test-build",
    channel: "dev",
    platform: "linux",
    arch: "x64",
    keys: [
      {
        id: "isolated-key",
        publicKey: generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" }),
      },
    ],
  }
  const target = { channel: "dev", platform: "linux", arch: "x64" }
  writeFileSync(file, JSON.stringify(trust))
  expect(readManagementBuildTrust(file, target)).toEqual(trust)
  for (const changed of [{ channel: "prod" }, { platform: "darwin" }, { arch: "arm64" }])
    expect(() => readManagementBuildTrust(file, { ...target, ...changed })).toThrow()
  for (const changed of [
    { keys: [] },
    { privateKey: "must-not-be-embedded" },
    { keys: [{ id: "isolated-key", publicKey: "not-a-key" }] },
    { keys: [{ id: "isolated-key", publicKey: `${trust.keys[0].publicKey}must-not-be-embedded` }] },
    {
      keys: [
        {
          id: "isolated-key",
          publicKey: generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({
            type: "spki",
            format: "pem",
          }),
        },
      ],
    },
  ]) {
    writeFileSync(file, JSON.stringify({ ...trust, ...changed }))
    expect(() => readManagementBuildTrust(file, target)).toThrow()
  }
  writeFileSync(file, "{")
  expect(() => readManagementBuildTrust(file, target)).toThrow()
  writeFileSync(file, "x".repeat(64 * 1024 + 1))
  expect(() => readManagementBuildTrust(file, target)).toThrow()
  expect(() => readManagementBuildTrust(path.join(directory, "missing.json"), target)).toThrow()
})
