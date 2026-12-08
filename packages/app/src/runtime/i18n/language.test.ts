import { describe, expect, test } from "bun:test"
import en from "./en"
import { localizedListParts, richTemplateParts } from "./language"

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
  test("covers all active English keys with matching placeholders in zh and zht", async () => {
    const [zh, zht] = await Promise.all([loadCatalog("zh"), loadCatalog("zht")])
    const enEntries = Object.entries(en)

    for (const [locale, catalog] of [
      ["zh", zh],
      ["zht", zht],
    ] as const) {
      const missing = enEntries.flatMap(([key]) => {
        if (deprecatedAboutKeys.has(key) || key in catalog) return []
        if (key.endsWith(".one") && `${key.slice(0, -4)}.other` in catalog) return []
        return [key]
      })
      expect(missing, `${locale} missing keys`).toEqual([])

      const mismatched = enEntries.flatMap(([key, source]) => {
        const value = catalog[key]
        if (value === undefined) return []
        const expected = placeholders(source)
        const actual = placeholders(value)
        if (expected.length === actual.length && expected.every((name, idx) => name === actual[idx])) return []
        return [`${key}: expected [${expected.join(",")}] got [${actual.join(",")}]`]
      })
      expect(mismatched, `${locale} placeholder mismatches`).toEqual([])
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
