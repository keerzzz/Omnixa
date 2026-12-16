import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { parseArgs } from "node:util"
import path from "node:path"
import { GuiExtension } from "../packages/schema/src/gui-extension.js"
import { inspectArchive } from "../packages/plugin/src/package-archive.js"
import { buildDirectoryArchive } from "../packages/plugin/src/package-source.js"

const options = {
  help: { type: "boolean", short: "h" },
  archive: { type: "string" },
  directory: { type: "string" },
  "host-version": { type: "string" },
  id: { type: "string" },
  version: { type: "string" },
  sha256: { type: "string" },
  "source-sha256": { type: "string" },
} as const
const parsed = parseArgs({
  args: process.argv.slice(2),
  options,
  strict: false,
  allowPositionals: true,
  tokens: true,
})
const values = parsed.values

const usage =
  "bun /path/to/omnixa/script/verify-external-package.ts (--archive FILE | --directory DIR) --host-version VERSION --id ID --version VERSION --sha256 HEX [--source-sha256 HEX for directories]"

const invalidArguments = () => {
  const inputCount = Number(values.archive !== undefined) + Number(values.directory !== undefined)
  const unknownOption = parsed.tokens.some((token) => token.kind === "option" && !(token.name in options))
  const hasNonStringValue = Object.values(values).some((value) => typeof value !== "string" && value !== true)
  return (
    parsed.positionals.length > 0 ||
    unknownOption ||
    hasNonStringValue ||
    inputCount !== 1 ||
    typeof values["host-version"] !== "string" ||
    typeof values.id !== "string" ||
    typeof values.version !== "string" ||
    typeof values.sha256 !== "string" ||
    (values.directory !== undefined && typeof values.directory !== "string") ||
    (values.archive !== undefined && typeof values.archive !== "string") ||
    (values["source-sha256"] !== undefined && typeof values["source-sha256"] !== "string") ||
    (values.directory !== undefined && !values["source-sha256"]) ||
    (values.archive !== undefined && values["source-sha256"] !== undefined)
  )
}

const emit = (result: Record<string, unknown>, exitCode: number) => {
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`)
  process.exitCode = exitCode
}

if (values.help) {
  emit({ ok: true, usage }, 0)
} else if (invalidArguments()) {
  emit({ ok: false, error: "invalidArguments", usage }, 2)
} else {
  const expectedDigest = values.sha256!.toLowerCase()
  const expectedSourceDigest = values["source-sha256"]?.toLowerCase()
  const inputKind = values.directory === undefined ? "archive" : "directory"
  const inputPath = path.resolve(values.directory ?? values.archive!)
  const errors: string[] = []

  if (!/^[a-f0-9]{64}$/.test(expectedDigest)) errors.push("invalidExpectedSha256")
  if (expectedSourceDigest && !/^[a-f0-9]{64}$/.test(expectedSourceDigest)) errors.push("invalidExpectedSourceSha256")

  if (errors.length) {
    emit({ ok: false, input: inputKind, errors, executionPerformed: false }, 2)
  } else {
    try {
      const built =
        inputKind === "directory"
          ? await buildDirectoryArchive(inputPath, { hostVersion: values["host-version"] })
          : undefined
      const bytes = built?.bytes ?? new Uint8Array(await readFile(inputPath))
      const preview = built?.preview ?? (await inspectArchive(bytes, "preview"))
      const actualDigest = createHash("sha256").update(bytes).digest("hex")
      const manifest = preview.manifest
      const localManifest = manifest.schema === "omnixa.local-package/1" ? manifest : undefined
      const category = localManifest
        ? (GuiExtension.documentKind(localManifest) ?? GuiExtension.executableKind(localManifest))
        : undefined

      if (actualDigest !== expectedDigest) errors.push("contentDigestMismatch")
      if (built && built.sourceDigest !== expectedSourceDigest) errors.push("sourceDigestMismatch")
      if (!localManifest) errors.push("unsupportedManifest")
      if (localManifest && localManifest.id !== values.id) errors.push("idMismatch")
      if (localManifest && localManifest.version !== values.version) errors.push("versionMismatch")
      if (localManifest && localManifest.hostVersion !== values["host-version"]) errors.push("hostVersionMismatch")
      if (!category) errors.push("unsupportedPackageShape")
      if (preview.issues?.some((issue) => issue !== "executable")) errors.push("staticInspectionIssues")
      if (
        category &&
        category !== "skill" &&
        category !== "custom" &&
        category !== "composer" &&
        category !== "managed"
      )
        errors.push("unsupportedPackageShape")

      emit(
        {
          ok: errors.length === 0,
          input: inputKind,
          identity: localManifest
            ? { id: localManifest.id, name: localManifest.name, version: localManifest.version }
            : undefined,
          hostVersion: localManifest?.hostVersion,
          category,
          contentSha256: actualDigest,
          sourceSha256: built?.sourceDigest,
          declared: localManifest
            ? {
                renderer: localManifest.renderer,
                main: localManifest.main,
                style: localManifest.style,
                server: localManifest.server,
                imports: localManifest.imports,
                capabilities: localManifest.capabilities,
                assets: localManifest.assets,
              }
            : undefined,
          findings: preview.issues ?? [],
          unclassifiedFiles: preview.unclassified ?? [],
          errors,
          executionPerformed: false,
          executableApprovalGranted: false,
        },
        errors.length === 0 ? 0 : 1,
      )
    } catch (error) {
      emit(
        {
          ok: false,
          input: inputKind,
          errors: [error instanceof Error && "code" in error ? String(error.code) : "staticInspectionFailed"],
          executionPerformed: false,
        },
        1,
      )
    }
  }
}
