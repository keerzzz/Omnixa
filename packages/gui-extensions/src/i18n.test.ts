import { describe, expect, test } from "bun:test"
import path from "node:path"

const placeholders = (text: string) => [...text.matchAll(/\{\{\s*([^{}\s]+)\s*\}\}/g)].map((match) => match[1]).sort()

const sharedForbidden = [/opencode/i, /\bomnixa2\b/i, /:4096\b/, /壳牌/]

const zhtForbidden = [
  /全域性/,
  /許可權/,
  /密蘇裏/,
  /後臺/,
  /軟件/,
  /權杖/,
  /智慧體/,
  /提供者/,
  /工作流(?!程)/,
  /當前/,
  /模板/,
  /響應/,
  /只讀/,
  /自定義/,
  /超時/,
  /斷開連線/,
  /打開/,
]

async function loadDefaultDict(filePath: string): Promise<Record<string, string>> {
  const mod = await import(filePath)

  return mod.default
}

describe("gui-extensions Chinese i18n hygiene", () => {
  test("every extension with an English catalog provides clean, complete zh and zht catalogs", async () => {
    const srcDir = path.resolve(import.meta.dir)
    const dirs = [...new Bun.Glob("*/i18n/en.ts").scanSync({ cwd: srcDir })].map((entry) => path.dirname(entry)).sort()

    expect(dirs.length).toBeGreaterThan(0)

    for (const relDir of dirs) {
      const fullDir = path.join(srcDir, relDir)
      const zhPath = path.join(fullDir, "zh.ts")
      const zhtPath = path.join(fullDir, "zht.ts")

      expect(await Bun.file(zhPath).exists(), `${relDir} missing zh.ts`).toBe(true)
      expect(await Bun.file(zhtPath).exists(), `${relDir} missing zht.ts`).toBe(true)

      const [en, zh, zht] = await Promise.all([
        loadDefaultDict(path.join(fullDir, "en.ts")),
        loadDefaultDict(zhPath),
        loadDefaultDict(zhtPath),
      ])

      const enEntries = Object.entries(en)

      for (const [locale, catalog] of [
        ["zh", zh],
        ["zht", zht],
      ] as const) {
        const missing = enEntries.flatMap(([key]) => {
          if (key in catalog) return []

          if (key.endsWith(".one") && `${key.slice(0, -4)}.other` in catalog) return []

          return [key]
        })

        expect(missing, `${relDir} (${locale}) missing keys`).toEqual([])

        const mismatched = enEntries.flatMap(([key, source]) => {
          const value = catalog[key]

          if (value === undefined) return []
          const expected = placeholders(source)
          const actual = placeholders(value)

          if (expected.length === actual.length && expected.every((name, idx) => name === actual[idx])) return []

          return [`${key}: expected [${expected.join(",")}] got [${actual.join(",")}]`]
        })

        expect(mismatched, `${relDir} (${locale}) placeholder mismatches`).toEqual([])

        const patterns = locale === "zht" ? [...sharedForbidden, ...zhtForbidden] : sharedForbidden

        for (const [key, value] of Object.entries(catalog)) {
          for (const pattern of patterns) {
            expect(pattern.test(value), `${relDir} (${locale}) ${key} matched ${pattern}: ${value}`).toBe(false)
          }
        }
      }
    }
  })
})
