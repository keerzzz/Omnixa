import { describe, expect, test } from "bun:test"
import { AgentAssetPath } from "@omnixa/core/agent-asset/path"
import { CommandAssetPath } from "@omnixa/core/command-asset/path"
import { CustomProfilePath } from "@omnixa/core/custom-profile/path"
import { MCPAssetPath } from "@omnixa/core/mcp-asset/path"
import { PluginAssetPath } from "@omnixa/core/plugin-asset/path"
import { PromptAssetPath } from "@omnixa/core/prompt-asset/path"
import { SkillAssetPath } from "@omnixa/core/skill-asset/path"
import { WorkflowAssetPath } from "@omnixa/core/workflow-asset/path"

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
