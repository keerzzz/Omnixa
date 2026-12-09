import { describe, expect, test } from "bun:test"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import { createComponent, createRoot } from "solid-js"
import { isServer } from "solid-js/web"
import en from "./en"

const require = createRequire(import.meta.url)
const solid = createRequire(require.resolve("vite-plugin-solid"))

function compileSolidContext(code: string, filename: string): string {
  const babel: unknown = solid("@babel/core")
  if (typeof babel !== "object" || babel === null || !("transformSync" in babel)) {
    throw new Error("Unable to load @babel/core transformSync")
  }
  const transform = babel.transformSync
  if (typeof transform !== "function") {
    throw new Error("Invalid @babel/core transformSync export")
  }
  const output: unknown = transform(code, {
    filename,
    presets: [solid.resolve("babel-preset-solid"), solid.resolve("@babel/preset-typescript")],
  })
  if (typeof output !== "object" || output === null || !("code" in output) || typeof output.code !== "string") {
    throw new Error(`Failed to compile ${filename}`)
  }
  return output.code
}

Bun.plugin({
  name: "language-test-solid-context",
  setup(build) {
    build.onLoad({ filter: /[\\/]ui[\\/]src[\\/]context[\\/]helper\.tsx$/ }, async (args) => ({
      contents: compileSolidContext(await Bun.file(args.path).text(), args.path),
      loader: "js",
    }))
  },
})

const { LanguageProvider, loadLocaleDict, localizedListParts, richTemplateParts, useLanguage } = await import(
  "./language"
)
const { PlatformProvider } = await import("@/runtime/platform/platform")

const placeholders = (text: string) => [...text.matchAll(/\{\{\s*([^{}\s]+)\s*\}\}/g)].map((match) => match[1]).sort()

const deprecatedAboutKeys = new Set([
  "settings.about.otherContributor.one",
  "settings.about.otherContributor.other",
  "settings.about.firstPublished",
  "settings.about.firstIllustrated",
  "settings.about.typeset",
  "settings.about.tagline",
  "settings.about.illustratedByNames",
])

/** English feature keys awaiting reviewed zh/zht translations; translating them later is always allowed. */
const pendingChineseTranslationKeys = new Set([
  "provider.custom.step.connection",
  "provider.custom.step.models",
  "provider.custom.step.next",
  "provider.custom.step.back",
  "provider.custom.baseURL.suggestion.endpointSuffix",
  "provider.custom.baseURL.suggestion.trailingSlash",
  "provider.custom.baseURL.suggestion.missingV1",
  "provider.custom.baseURL.suggestion.apply",
  "provider.custom.baseURL.suggestion.dismiss",
  "provider.custom.builtinMatch.message",
  "provider.custom.builtinMatch.connect",
  "provider.custom.builtinMatch.dismiss",
  "provider.discovery.latency",
  "provider.discovery.httpStatus",
  "provider.discovery.http404",
  "provider.model.override.summary.none",
  "provider.model.override.summary.count.one",
  "provider.model.override.summary.count.other",
  "provider.model.override.apply",
  "provider.model.override.section.identity",
  "provider.model.override.section.limits",
  "provider.model.override.section.compatibility",
  "provider.model.override.section.pricing",
  "provider.model.override.compatibility.reasoningField",
  "provider.model.override.compatibility.reasoningField.custom",
  "provider.model.override.compatibility.reasoningField.placeholder",
  "provider.model.override.compatibility.maxTokensField",
  "provider.model.override.compatibility.requireReasoning",
  "provider.model.override.compatibility.requireFinishReason",
  "provider.model.override.compatibility.requireAssistantAfterTool",
  "provider.model.override.compatibility.supportsPromptCacheKey",
  "provider.model.override.compatibility.supportsThinkingBlockBinding",
  "provider.model.override.compatibility.supportsEffortUpdates",
  "provider.model.override.triState.true",
  "provider.model.override.triState.false",
  "provider.model.override.pricing.empty",
  "provider.model.override.pricing.addTier",
  "provider.model.override.pricing.removeTier",
  "provider.model.override.pricing.tierIndex",
  "provider.model.override.pricing.contextThreshold",
  "provider.model.override.pricing.contextThreshold.placeholder",
  "provider.model.override.pricing.input",
  "provider.model.override.pricing.output",
  "provider.model.override.pricing.cacheRead",
  "provider.model.override.pricing.cacheWrite",
  "provider.model.override.pricing.invalidNumber",
  "provider.model.override.pricing.invalidTierSize",
  "provider.model.override.modalities.quick",
  "provider.model.override.saved",
  "provider.model.override.conflict",
  "provider.model.override.conflict.reload",
  "settings.providers.category.label",
  "settings.providers.category.featured",
  "settings.providers.category.direct",
  "settings.providers.category.cloud",
  "settings.providers.category.gateway",
  "settings.providers.category.local",
  "settings.providers.category.other",
  "settings.providers.category.all",
  "model.group.strategy.drain.rateLimitNote",
  "model.group.member.weightSlider",
  "model.group.connection.weightSlider",
  "model.group.quota.missingHint",
  "settings.routing.title",
  "settings.routing.description",
  "settings.routing.search.placeholder",
  "settings.routing.open",
  "settings.routing.default.title",
  "settings.routing.default.badge",
  "settings.routing.default.readOnly",
  "settings.routing.group.default",
  "settings.routing.member.activeConnection",
  "settings.routing.member.connections.one",
  "settings.routing.member.connections.other",
  "settings.routing.member.noCandidates",
  "settings.routing.member.share",
  "settings.routing.connection.share",
])

async function loadCatalog(locale: "zh" | "zht"): Promise<Record<string, string>> {
  if (locale === "zh") {
    const { dict } = await import("./zh")
    return dict
  }
  const { dict } = await import("./zht")
  return dict
}

describe("rich translations", () => {
  test("lets the translated phrase position a rich slot", () => {
    const names = { type: "names" }
    expect(richTemplateParts("Written by {{names}}", { names })).toEqual(["Written by ", names])
    expect(richTemplateParts("{{names}} tarafından yazıldı", { names })).toEqual([names, " tarafından yazıldı"])
  })

  test("keeps list elements intact while localizing punctuation", () => {
    const items = [{ id: 1 }, { id: 2 }, { id: 3 }]
    expect(localizedListParts("en", items).filter((part) => typeof part !== "string")).toEqual(items)
  })
})

describe("Chinese catalog hygiene", () => {
  test("covers all reviewed English keys with peer parity and matching placeholders in zh and zht", async () => {
    const [zh, zht] = await Promise.all([loadCatalog("zh"), loadCatalog("zht")])
    const enMap: Record<string, string> = en
    const enEntries = Object.entries(en)

    for (const [locale, catalog, peer] of [
      ["zh", zh, zht],
      ["zht", zht, zh],
    ] as const) {
      const missing = enEntries.flatMap(([key]) => {
        if (deprecatedAboutKeys.has(key) || pendingChineseTranslationKeys.has(key) || key in catalog) return []
        if (key.endsWith(".one") && `${key.slice(0, -4)}.other` in catalog) return []
        return [key]
      })
      expect(missing, `${locale} missing reviewed keys`).toEqual([])

      const peerMissing = Object.keys(peer).flatMap((key) => {
        if (deprecatedAboutKeys.has(key) || !(key in enMap) || key in catalog) return []
        if (key.endsWith(".one") && `${key.slice(0, -4)}.other` in catalog) return []
        return [key]
      })
      expect(peerMissing, `${locale} missing keys translated in peer locale`).toEqual([])

      const mismatched = Object.entries(catalog).flatMap(([key, value]) => {
        const source = enMap[key]
        if (source === undefined || deprecatedAboutKeys.has(key)) return []
        const expected = placeholders(source)
        const actual = placeholders(value)
        if (expected.length === actual.length && expected.every((name, idx) => name === actual[idx])) return []
        return [`${key}: expected [${expected.join(",")}] got [${actual.join(",")}]`]
      })
      expect(mismatched, `${locale} placeholder mismatches`).toEqual([])
    }
  })

  test("resolves translated keys and falls back to English through the production LanguageProvider", async () => {
    if (isServer) {
      const child = Bun.spawn(
        [
          process.execPath,
          "test",
          "--conditions=browser",
          "--preload",
          "./happydom.ts",
          fileURLToPath(import.meta.url),
          "--test-name-pattern",
          "resolves translated keys and falls back to English through the production LanguageProvider",
        ],
        {
          cwd: process.cwd(),
          stdout: "pipe",
          stderr: "pipe",
        },
      )
      const [status, stdout, stderr] = await Promise.all([
        child.exited,
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
      ])
      expect(status, stdout + stderr).toBe(0)
      return
    }

    const [zh, zht] = await Promise.all([loadCatalog("zh"), loadCatalog("zht")])
    await Promise.all([loadLocaleDict("zh"), loadLocaleDict("zht")])

    const platform = {
      platform: "web" as const,
      openExternal() {},
      restart: async () => {},
      notify: async () => {},
      storage: () => {
        const entries = new Map<string, string>()
        return {
          getItem: (key: string) => entries.get(key) ?? null,
          setItem: (key: string, value: string) => {
            entries.set(key, value)
          },
          removeItem: (key: string) => {
            entries.delete(key)
          },
        }
      },
    }

    for (const [locale, catalog] of [
      ["zh", zh],
      ["zht", zht],
    ] as const) {
      const observed = createRoot((dispose) => {
        const result = { cancel: "", stepConnection: "", http404: "" }
        createComponent(PlatformProvider, {
          value: platform,
          get children() {
            return createComponent(LanguageProvider, {
              locale,
              get children() {
                const language = useLanguage()
                result.cancel = language.t("common.cancel")
                result.stepConnection = language.t("provider.custom.step.connection")
                result.http404 = language.t("provider.discovery.http404")
                return null
              },
            })
          },
        })
        dispose()
        return result
      })

      expect(observed.cancel).toBe(catalog["common.cancel"])
      expect(observed.cancel).not.toBe(en["common.cancel"])
      expect(observed.stepConnection).toBe(
        catalog["provider.custom.step.connection"] ?? en["provider.custom.step.connection"],
      )
      expect(observed.http404).toBe(catalog["provider.discovery.http404"] ?? en["provider.discovery.http404"])
    }
  })

  test("forbids legacy names, stale ports, and known bad machine translations", async () => {
    const [zh, zht] = await Promise.all([loadCatalog("zh"), loadCatalog("zht")])
    const sharedForbidden = [/opencode/i, /\bomnixa2\b/i, /:4096\b/, /壳牌/]
    const zhtForbidden = [/全域性/, /許可權/, /密蘇裏/, /後臺/, /軟件/, /權杖/, /智慧體/, /提供者/, /工作流(?!程)/]

    for (const [key, value] of Object.entries(zh)) {
      for (const pattern of sharedForbidden) {
        expect(pattern.test(value), `zh ${key} matched ${pattern}: ${value}`).toBe(false)
      }
    }

    for (const [key, value] of Object.entries(zht)) {
      for (const pattern of [...sharedForbidden, ...zhtForbidden]) {
        expect(pattern.test(value), `zht ${key} matched ${pattern}: ${value}`).toBe(false)
      }
    }
  })
})
