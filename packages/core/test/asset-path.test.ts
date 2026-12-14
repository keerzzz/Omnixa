import { describe, expect, test } from "bun:test"
import { NodeFileSystem } from "@effect/platform-node"
import { Effect, Layer } from "effect"
import fs from "fs/promises"
import path from "path"
import { FSUtil } from "@omnixa/util/fs-util"
import { AgentAssetPath } from "@omnixa/core/agent-asset/path"
import { CommandAssetPath } from "@omnixa/core/command-asset/path"
import { CustomProfilePath } from "@omnixa/core/custom-profile/path"
import { Location } from "@omnixa/core/location"
import { LocationMutation } from "@omnixa/core/location-mutation"
import { MCPAssetPath } from "@omnixa/core/mcp-asset/path"
import { PluginAssetPath } from "@omnixa/core/plugin-asset/path"
import { PromptAssetPath } from "@omnixa/core/prompt-asset/path"
import { AbsolutePath } from "@omnixa/core/schema"
import { SkillAssetPath } from "@omnixa/core/skill-asset/path"
import { WorkflowAssetPath } from "@omnixa/core/workflow-asset/path"
import { location } from "./fixture/location"
import { tmpdir } from "./fixture/tmpdir"

interface PathModuleSpec {
  readonly label: string
  readonly dir: string
  readonly ext: ".md" | ".yaml" | ".plugin.yaml"
  readonly errorTag: string
  readonly validateRelativePath: (relativePath: string) => string
  readonly nameToRelativePath: (name: string) => string
  readonly isValidSegment?: (segment: string) => boolean
}

const MODULES: ReadonlyArray<PathModuleSpec> = [
  {
    label: "PromptAssetPath",
    dir: PromptAssetPath.PROMPTS_DIR,
    ext: ".md",
    errorTag: "PromptAsset.PathValidation",
    validateRelativePath: PromptAssetPath.validateRelativePath,
    nameToRelativePath: PromptAssetPath.nameToRelativePath,
  },
  {
    label: "CommandAssetPath",
    dir: CommandAssetPath.COMMANDS_DIR,
    ext: ".md",
    errorTag: "CommandAsset.PathValidation",
    validateRelativePath: CommandAssetPath.validateRelativePath,
    nameToRelativePath: CommandAssetPath.nameToRelativePath,
    isValidSegment: CommandAssetPath.isValidSegment,
  },
  {
    label: "SkillAssetPath",
    dir: SkillAssetPath.SKILLS_DIR,
    ext: ".md",
    errorTag: "SkillAsset.PathValidation",
    validateRelativePath: SkillAssetPath.validateRelativePath,
    nameToRelativePath: SkillAssetPath.nameToRelativePath,
    isValidSegment: SkillAssetPath.isValidSegment,
  },
  {
    label: "AgentAssetPath",
    dir: AgentAssetPath.AGENTS_DIR,
    ext: ".md",
    errorTag: "AgentAsset.PathValidation",
    validateRelativePath: AgentAssetPath.validateRelativePath,
    nameToRelativePath: AgentAssetPath.nameToRelativePath,
    isValidSegment: AgentAssetPath.isValidSegment,
  },
  {
    label: "MCPAssetPath",
    dir: MCPAssetPath.MCPS_DIR,
    ext: ".md",
    errorTag: "MCPAsset.PathValidation",
    validateRelativePath: MCPAssetPath.validateRelativePath,
    nameToRelativePath: MCPAssetPath.nameToRelativePath,
    isValidSegment: MCPAssetPath.isValidSegment,
  },
  {
    label: "PluginAssetPath",
    dir: PluginAssetPath.PLUGINS_DIR,
    ext: ".plugin.yaml",
    errorTag: "PluginAsset.PathValidation",
    validateRelativePath: PluginAssetPath.validateRelativePath,
    nameToRelativePath: PluginAssetPath.nameToRelativePath,
    isValidSegment: PluginAssetPath.isValidSegment,
  },
  {
    label: "WorkflowAssetPath",
    dir: WorkflowAssetPath.WORKFLOWS_DIR,
    ext: ".yaml",
    errorTag: "WorkflowAsset.PathValidation",
    validateRelativePath: WorkflowAssetPath.validateRelativePath,
    nameToRelativePath: WorkflowAssetPath.nameToRelativePath,
    isValidSegment: WorkflowAssetPath.isValidSegment,
  },
  {
    label: "CustomProfilePath",
    dir: CustomProfilePath.CUSTOM_PROFILES_DIR,
    ext: ".yaml",
    errorTag: "CustomProfile.PathValidation",
    validateRelativePath: CustomProfilePath.validateRelativePath,
    nameToRelativePath: CustomProfilePath.nameToRelativePath,
    isValidSegment: CustomProfilePath.isValidSegment,
  },
]

function catchValidationError(run: () => unknown): { _tag: string; reason: string; path: string; message: string } {
  try {
    run()
  } catch (error) {
    if (error instanceof Error && "_tag" in error && "reason" in error && "path" in error) {
      return {
        _tag: String(error._tag),
        reason: String(error.reason),
        path: String(error.path),
        message: error.message,
      }
    }
    throw error
  }
  throw new Error("Expected PathValidationError to be thrown")
}

describe("Asset path modules exported function identity", () => {
  test("preserves distinct exported isValidSegment references across all 7 exporting modules", () => {
    const exported = MODULES.map((spec) => spec.isValidSegment).filter(
      (fn): fn is (segment: string) => boolean => fn !== undefined,
    )
    expect(exported).toHaveLength(7)
    expect(new Set(exported).size).toBe(7)
  })
})

for (const spec of MODULES) {
  describe(`${spec.label} Windows/POSIX string validation`, () => {
    test("normalizes Windows backslashes and outer whitespace while preserving valid segments", () => {
      expect(spec.validateRelativePath(`nested\\sub\\item${spec.ext}`)).toBe(`nested/sub/item${spec.ext}`)
      expect(spec.validateRelativePath(`  team/中文${spec.ext}  `)).toBe(`team/中文${spec.ext}`)
      expect(spec.validateRelativePath(`COM0${spec.ext}`)).toBe(`COM0${spec.ext}`)
      expect(spec.validateRelativePath(`LPT10${spec.ext}`)).toBe(`LPT10${spec.ext}`)
      expect(spec.validateRelativePath(`console${spec.ext}`)).toBe(`console${spec.ext}`)
    })

    test("rejects POSIX absolute, Windows drive-letter, and UNC paths with exact error tag", () => {
      const posixAbs = `/etc/item${spec.ext}`
      const posixErr = catchValidationError(() => spec.validateRelativePath(posixAbs))
      expect(posixErr._tag).toBe(spec.errorTag)
      expect(posixErr.reason).toBe("Path must not be absolute")
      expect(posixErr.message).toBe("Path must not be absolute")
      expect(posixErr.path).toBe(posixAbs)

      const cases: ReadonlyArray<{ readonly candidate: string; readonly expectedReason: string }> = [
        {
          candidate: `C:\\dir\\item${spec.ext}`,
          expectedReason: process.platform === "win32" ? "Path must not be absolute" : "Invalid path segment: C:",
        },
        {
          candidate: `C:/dir/item${spec.ext}`,
          expectedReason: process.platform === "win32" ? "Path must not be absolute" : "Invalid path segment: C:",
        },
        {
          candidate: `d:item${spec.ext}`,
          expectedReason: `Invalid path segment: d:item${spec.ext}`,
        },
        {
          candidate: `\\\\server\\share\\item${spec.ext}`,
          expectedReason: process.platform === "win32" ? "Path must not be absolute" : "Invalid path segment: ",
        },
        {
          candidate: `//server/share/item${spec.ext}`,
          expectedReason: "Path must not be absolute",
        },
      ]

      for (const entry of cases) {
        const err = catchValidationError(() => spec.validateRelativePath(entry.candidate))
        expect(err._tag).toBe(spec.errorTag)
        expect(err.reason).toBe(entry.expectedReason)
        expect(err.message).toBe(entry.expectedReason)
        expect(err.path).toBe(entry.candidate)
      }
    })

    test("rejects Windows reserved device names, disallowed characters, control characters, and traversal", () => {
      for (const candidate of [
        `CON${spec.ext}`,
        `prn${spec.ext}`,
        `Aux${spec.ext}`,
        `nul${spec.ext}`,
        `COM1${spec.ext}`,
        `lpt9${spec.ext}`,
        `sub/NUL/item${spec.ext}`,
        `CON.extra${spec.ext}`,
        `sub/bad<name${spec.ext}`,
        `sub/bad>name${spec.ext}`,
        `sub/bad:name${spec.ext}`,
        `sub/bad"name${spec.ext}`,
        `sub/bad|name${spec.ext}`,
        `sub/bad?name${spec.ext}`,
        `sub/bad*name${spec.ext}`,
        `sub/bad\x00name${spec.ext}`,
        `sub/bad\x1Fname${spec.ext}`,
        `sub/bad\x7Fname${spec.ext}`,
        `sub/ leading${spec.ext}`,
        `trailing /item${spec.ext}`,
        `dir./item${spec.ext}`,
        `../escape${spec.ext}`,
        `./dot${spec.ext}`,
        `a/../b${spec.ext}`,
        `a//b${spec.ext}`,
      ]) {
        const err = catchValidationError(() => spec.validateRelativePath(candidate))
        expect(err._tag).toBe(spec.errorTag)
        expect(err.path).toBe(candidate)
      }
    })

    test("enforces exact extension and UTF-8 byte limits", () => {
      const wrongExt = spec.ext === ".md" ? "item.yaml" : spec.ext === ".yaml" ? "item.md" : "item.yaml"
      const extErr = catchValidationError(() => spec.validateRelativePath(wrongExt))
      expect(extErr._tag).toBe(spec.errorTag)
      expect(extErr.reason).toBe(`Path must end with ${spec.ext}`)

      const exact240Dir = "中".repeat(80)
      expect(spec.validateRelativePath(`${exact240Dir}/ok${spec.ext}`)).toBe(`${exact240Dir}/ok${spec.ext}`)

      const over240Dir = `${exact240Dir}a`
      const segErr = catchValidationError(() => spec.validateRelativePath(`${over240Dir}/ok${spec.ext}`))
      expect(segErr._tag).toBe(spec.errorTag)
      expect(segErr.reason).toBe(`Invalid path segment: ${over240Dir}`)

      const exact500 = `${"a".repeat(200)}/${"b".repeat(200)}/${"c".repeat(500 - 402 - spec.ext.length)}${spec.ext}`
      expect(spec.validateRelativePath(exact500)).toBe(exact500)

      const over500 = `${"a".repeat(200)}/${"b".repeat(200)}/${"c".repeat(501 - 402 - spec.ext.length)}${spec.ext}`
      const lenErr = catchValidationError(() => spec.validateRelativePath(over500))
      expect(lenErr._tag).toBe(spec.errorTag)
      expect(lenErr.reason).toBe("Path exceeds 500 UTF-8 bytes")
    })

    test("normalizes names via NFKC and rejects invalid segments in nameToRelativePath", () => {
      expect(spec.nameToRelativePath("  ｈello  ")).toBe(`${spec.dir}/hello${spec.ext}`)
      const emptyErr = catchValidationError(() => spec.nameToRelativePath("   "))
      expect(emptyErr._tag).toBe(spec.errorTag)
      expect(emptyErr.reason).toBe("Name must not be empty after normalization")

      const reservedErr = catchValidationError(() => spec.nameToRelativePath("NUL"))
      expect(reservedErr._tag).toBe(spec.errorTag)
      expect(reservedErr.reason).toBe("Name is not a valid file segment: NUL")
    })

    if (spec.isValidSegment) {
      const checkSegment = spec.isValidSegment
      test("exports isValidSegment with matching UTF-8 and Windows rules", () => {
        expect(checkSegment("中".repeat(80))).toBe(true)
        expect(checkSegment(`${"中".repeat(80)}a`)).toBe(false)
        expect(checkSegment("CON")).toBe(false)
        expect(checkSegment("CON.txt")).toBe(false)
        expect(checkSegment("trailing.")).toBe(false)
      })
    }
  })
}

describe("CustomProfilePath.normalizeRelativePath Windows/POSIX prefix stripping", () => {
  test("strips .omnixa/custom-profiles/ prefix with both slash styles", () => {
    expect(CustomProfilePath.normalizeRelativePath(".omnixa\\custom-profiles\\team\\dev.yaml")).toBe("team/dev.yaml")
    expect(CustomProfilePath.normalizeRelativePath("  .omnixa/custom-profiles/dev.yaml  ")).toBe("dev.yaml")
    const err = catchValidationError(() =>
      CustomProfilePath.normalizeRelativePath(".omnixa\\custom-profiles\\..\\escape.yaml"),
    )
    expect(err._tag).toBe("CustomProfile.PathValidation")
    expect(err.path).toBe("../escape.yaml")
    expect(err.reason).toBe("Invalid path segment: ..")
    expect(err.message).toBe("Invalid path segment: ..")
  })
})

const fsLayer = FSUtil.layer.pipe(Layer.provide(NodeFileSystem.layer))
const nonWindowsTest = process.platform === "win32" ? test.skip : test

function locationRuntimeLayer(directory: string) {
  const mutation = LocationMutation.locationLayer.pipe(
    Layer.provide(
      Layer.succeed(Location.Service, Location.Service.of(location({ directory: AbsolutePath.make(directory) }))),
    ),
    Layer.provide(fsLayer),
  )
  return Layer.merge(mutation, fsLayer)
}

interface SafeTargetModuleSpec {
  readonly label: string
  readonly dir: string
  readonly ext: ".md" | ".yaml" | ".plugin.yaml"
  readonly errorTag: string
  readonly escapeReason: string
  readonly errorClass: new (args: { readonly reason: string; readonly path: string }) => Error & {
    readonly _tag: string
    readonly reason: string
    readonly path: string
  }
  readonly resolveSafeTarget: (
    relativePath: string,
    mutation: LocationMutation.Interface,
    fs?: FSUtil.Interface,
  ) => Effect.Effect<
    LocationMutation.Target,
    | (Error & { readonly _tag: string; readonly reason: string; readonly path: string })
    | LocationMutation.PathError
    | FSUtil.Error
  >
}

const SAFE_TARGET_MODULES: ReadonlyArray<SafeTargetModuleSpec> = [
  {
    label: "PromptAssetPath",
    dir: PromptAssetPath.PROMPTS_DIR,
    ext: ".md",
    errorTag: "PromptAsset.PathValidation",
    escapeReason: "Canonical path escapes prompt asset root",
    errorClass: PromptAssetPath.PathValidationError,
    resolveSafeTarget: PromptAssetPath.resolveSafeTarget,
  },
  {
    label: "CommandAssetPath",
    dir: CommandAssetPath.COMMANDS_DIR,
    ext: ".md",
    errorTag: "CommandAsset.PathValidation",
    escapeReason: "Canonical path escapes command asset root",
    errorClass: CommandAssetPath.PathValidationError,
    resolveSafeTarget: CommandAssetPath.resolveSafeTarget,
  },
  {
    label: "SkillAssetPath",
    dir: SkillAssetPath.SKILLS_DIR,
    ext: ".md",
    errorTag: "SkillAsset.PathValidation",
    escapeReason: "Canonical path escapes skill asset root",
    errorClass: SkillAssetPath.PathValidationError,
    resolveSafeTarget: SkillAssetPath.resolveSafeTarget,
  },
  {
    label: "AgentAssetPath",
    dir: AgentAssetPath.AGENTS_DIR,
    ext: ".md",
    errorTag: "AgentAsset.PathValidation",
    escapeReason: "Canonical path escapes agent asset root",
    errorClass: AgentAssetPath.PathValidationError,
    resolveSafeTarget: AgentAssetPath.resolveSafeTarget,
  },
  {
    label: "MCPAssetPath",
    dir: MCPAssetPath.MCPS_DIR,
    ext: ".md",
    errorTag: "MCPAsset.PathValidation",
    escapeReason: "Canonical path escapes mcp asset root",
    errorClass: MCPAssetPath.PathValidationError,
    resolveSafeTarget: MCPAssetPath.resolveSafeTarget,
  },
  {
    label: "PluginAssetPath",
    dir: PluginAssetPath.PLUGINS_DIR,
    ext: ".plugin.yaml",
    errorTag: "PluginAsset.PathValidation",
    escapeReason: "Canonical path escapes plugin asset root",
    errorClass: PluginAssetPath.PathValidationError,
    resolveSafeTarget: PluginAssetPath.resolveSafeTarget,
  },
  {
    label: "WorkflowAssetPath",
    dir: WorkflowAssetPath.WORKFLOWS_DIR,
    ext: ".yaml",
    errorTag: "WorkflowAsset.PathValidation",
    escapeReason: "Canonical path escapes workflow asset root",
    errorClass: WorkflowAssetPath.PathValidationError,
    resolveSafeTarget: WorkflowAssetPath.resolveSafeTarget,
  },
]

for (const spec of SAFE_TARGET_MODULES) {
  describe(`${spec.label}.resolveSafeTarget security semantics`, () => {
    test("resolves canonical targets inside the asset root with and without fs", async () => {
      await using tmp = await tmpdir()
      const file = `nested/item${spec.ext}`
      const backslashFile = `nested\\item${spec.ext}`
      const expectedResource = path.posix.join(spec.dir, file)

      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const mutation = yield* LocationMutation.Service
          const fsUtil = yield* FSUtil.Service
          const withoutFs = yield* spec.resolveSafeTarget(backslashFile, mutation)
          const withFs = yield* spec.resolveSafeTarget(backslashFile, mutation, fsUtil)
          return { withoutFs, withFs }
        }).pipe(Effect.provide(locationRuntimeLayer(tmp.path))),
      )

      expect(result.withoutFs.externalDirectory).toBeUndefined()
      expect(result.withoutFs.resource.replaceAll("\\", "/")).toBe(expectedResource)
      expect(result.withFs.externalDirectory).toBeUndefined()
      expect(result.withFs.resource.replaceAll("\\", "/")).toBe(expectedResource)
      expect(result.withFs.absolute).toBe(result.withoutFs.absolute)
    })

    test("rejects traversal paths with domain PathValidationError with and without fs", async () => {
      await using tmp = await tmpdir()
      const invalid = `../escape${spec.ext}`

      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const mutation = yield* LocationMutation.Service
          const fsUtil = yield* FSUtil.Service
          const withoutFs = yield* spec.resolveSafeTarget(invalid, mutation).pipe(Effect.flip)
          const withFs = yield* spec.resolveSafeTarget(invalid, mutation, fsUtil).pipe(Effect.flip)
          return { withoutFs, withFs }
        }).pipe(Effect.provide(locationRuntimeLayer(tmp.path))),
      )

      for (const error of [result.withoutFs, result.withFs]) {
        expect(error).toBeInstanceOf(spec.errorClass)
        if (!(error instanceof spec.errorClass)) throw new Error("Expected domain PathValidationError")
        expect(error._tag).toBe(spec.errorTag)
        expect(error.path).toBe(invalid)
        expect(error.reason).toBe("Invalid path segment: ..")
        expect(error.message).toBe("Invalid path segment: ..")
      }
    })

    nonWindowsTest("rejects asset root symlink redirected inside the Location with and without fs", async () => {
      await using tmp = await tmpdir()
      const assetDir = path.join(tmp.path, ...spec.dir.split("/"))
      await fs.mkdir(path.dirname(assetDir), { recursive: true })
      await fs.mkdir(path.join(tmp.path, "elsewhere"), { recursive: true })
      await fs.symlink(path.join(tmp.path, "elsewhere"), assetDir)
      const rel = `item${spec.ext}`

      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const mutation = yield* LocationMutation.Service
          const fsUtil = yield* FSUtil.Service
          const withoutFs = yield* spec.resolveSafeTarget(rel, mutation).pipe(Effect.flip)
          const withFs = yield* spec.resolveSafeTarget(rel, mutation, fsUtil).pipe(Effect.flip)
          return { withoutFs, withFs }
        }).pipe(Effect.provide(locationRuntimeLayer(tmp.path))),
      )

      expect(result.withoutFs).toBeInstanceOf(spec.errorClass)
      if (!(result.withoutFs instanceof spec.errorClass)) throw new Error("Expected domain PathValidationError")
      expect(result.withoutFs._tag).toBe(spec.errorTag)
      expect(result.withoutFs.path).toBe(rel)
      expect(result.withoutFs.reason).toBe(spec.escapeReason)
      expect(result.withoutFs.message).toBe(spec.escapeReason)

      expect(result.withFs).toBeInstanceOf(spec.errorClass)
      if (!(result.withFs instanceof spec.errorClass)) throw new Error("Expected domain PathValidationError")
      expect(result.withFs._tag).toBe(spec.errorTag)
      expect(result.withFs.path).toBe(rel)
      expect(result.withFs.reason).toBe("Asset path must not redirect through a symlink")
      expect(result.withFs.message).toBe("Asset path must not redirect through a symlink")
    })

    nonWindowsTest("rejects external symlink escape outside the Location with and without fs", async () => {
      await using tmp = await tmpdir()
      await using outside = await tmpdir()
      const assetDir = path.join(tmp.path, ...spec.dir.split("/"))
      await fs.mkdir(path.dirname(assetDir), { recursive: true })
      await fs.symlink(outside.path, assetDir)
      const rel = `item${spec.ext}`

      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const mutation = yield* LocationMutation.Service
          const fsUtil = yield* FSUtil.Service
          const withoutFs = yield* spec.resolveSafeTarget(rel, mutation).pipe(Effect.flip)
          const withFs = yield* spec.resolveSafeTarget(rel, mutation, fsUtil).pipe(Effect.flip)
          return { withoutFs, withFs }
        }).pipe(Effect.provide(locationRuntimeLayer(tmp.path))),
      )

      expect(result.withoutFs).toBeInstanceOf(LocationMutation.PathError)
      if (!(result.withoutFs instanceof LocationMutation.PathError))
        throw new Error("Expected LocationMutation.PathError")
      expect(result.withoutFs._tag).toBe("LocationMutation.PathError")
      expect(result.withoutFs.reason).toBe("location_escape")

      expect(result.withFs).toBeInstanceOf(spec.errorClass)
      if (!(result.withFs instanceof spec.errorClass)) throw new Error("Expected domain PathValidationError")
      expect(result.withFs._tag).toBe(spec.errorTag)
      expect(result.withFs.path).toBe(rel)
      expect(result.withFs.reason).toBe("Asset path must not redirect through a symlink")
      expect(result.withFs.message).toBe("Asset path must not redirect through a symlink")
    })
  })
}
