import { describe, expect, test } from "bun:test"
import { createUiI18n, localizedListSeparator, pluralCategory, type UiI18nSource } from "./i18n"

const i18n = (locale: string, translated: string) => {
  const source: UiI18nSource = {
    locale: () => locale,
    t: () => translated,
    plural: () => "",
  }

  return createUiI18n(source)
}

describe("pluralCategory", () => {
  test.each([
    ["en", 0, "other"],
    ["en", 1, "one"],
    ["fr", 0, "one"],
    ["fr", 1_000_000, "many"],
    ["ru", 1, "one"],
    ["ru", 2, "few"],
    ["ru", 5, "many"],
    ["ru", 21, "one"],
    ["ar", 0, "zero"],
    ["ar", 1, "one"],
    ["ar", 2, "two"],
    ["ar", 3, "few"],
    ["ar", 11, "many"],
    ["ar", 100, "other"],
    ["ja", 1, "other"],
  ] as const)("selects %s for %d as %s", (locale, count, expected) => {
    expect(pluralCategory(locale, count)).toBe(expected)
  })
})

describe("dynamic source copy", () => {
  test("keeps runtime copy for English locale tags", () => {
    expect(
      i18n("en-US", "Dictionary copy").tDynamic("ui.common.submit", "Runtime {{name}}", {
        name: "copy",
      }),
    ).toBe("Runtime copy")
  })

  test("uses dictionary copy for non-English locales", () => {
    expect(i18n("fr", "Texte traduit").tDynamic("ui.common.submit", "Runtime copy")).toBe("Texte traduit")
  })
})

describe("localizedListSeparator", () => {
  test("uses locale list punctuation and conjunctions", () => {
    expect(localizedListSeparator("en", 1, 3)).toBe(", ")
    expect(localizedListSeparator("en", 2, 3)).toBe(", and ")
    expect(localizedListSeparator("de", 1, 2)).toBe(" und ")
  })

  test("formats a complete localized list", () => {
    expect(i18n("en", "").list(["Read", "Search", "List"])).toBe("Read, Search, List")
    expect(i18n("en-US", "").list(["Read", "Search"])).toBe("Read, Search")
    expect(i18n("en", "").listSeparator(2, 3)).toBe(",")
    expect(i18n("de", "").list(["Lesen", "Suchen"])).toBe("Lesen und Suchen")
    expect(i18n("zh-CN", "").list(["Shell", "日程"])).toBe("Shell、日程")
    expect(i18n("zh-TW", "").listSeparator(1, 2)).toBe("、")
  })
})

const placeholders = (text: string) => [...text.matchAll(/\{\{\s*([^{}\s]+)\s*\}\}/g)].map((match) => match[1]).sort()

async function loadUiCatalog(locale: "en" | "zh" | "zht"): Promise<Record<string, string>> {
  if (locale === "en") {
    const { dict } = await import("../i18n/en")
    return dict
  }
  if (locale === "zh") {
    const { dict } = await import("../i18n/zh")
    return dict
  }
  const { dict } = await import("../i18n/zht")
  return dict
}

describe("Chinese UI catalog hygiene", () => {
  test("covers all English keys with matching placeholders and clean terminology", async () => {
    const [en, zh, zht] = await Promise.all([loadUiCatalog("en"), loadUiCatalog("zh"), loadUiCatalog("zht")])
    const enEntries = Object.entries(en)
    const zhtForbidden = [/提供者/, /權杖/, /智慧體/, /全域性/, /許可權/]

    for (const [locale, catalog] of [
      ["zh", zh],
      ["zht", zht],
    ] as const) {
      const missing = enEntries.flatMap(([key]) => (key in catalog ? [] : [key]))
      expect(missing, `${locale} missing keys`).toEqual([])

      const mismatched = enEntries.flatMap(([key, source]) => {
        const expected = placeholders(source)
        const actual = placeholders(catalog[key] ?? "")
        if (expected.length === actual.length && expected.every((name, idx) => name === actual[idx])) return []
        return [`${key}: expected [${expected.join(",")}] got [${actual.join(",")}]`]
      })
      expect(mismatched, `${locale} placeholder mismatches`).toEqual([])
      expect(catalog["ui.promptInput.exitShell"]).not.toBe("出口")
    }

    for (const [key, value] of Object.entries(zht)) {
      for (const pattern of zhtForbidden) {
        expect(pattern.test(value), `zht ${key} matched ${pattern}: ${value}`).toBe(false)
      }
    }
  })
})
