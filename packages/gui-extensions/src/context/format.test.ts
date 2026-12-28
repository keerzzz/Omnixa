import { expect, test } from "bun:test"
import { createSessionContextFormatter } from "./format"

test("formats chart labels compactly and preserves precise detail values", () => {
  const format = createSessionContextFormatter("en-US")
  expect(format.compact(12_340)).toBe("12.3K")
  expect(format.compact(0)).toBe("0")
  expect(format.compact(undefined)).toBe("—")
  expect(format.compact(null)).toBe("—")
  expect(format.share(1, 3)).toBe("33.3%")
  expect(format.share(0, 100)).toBe("0%")
  expect(format.share(0, 0)).toBeUndefined()
  expect(format.share(undefined, 100)).toBeUndefined()
  expect(format.number(12_340)).toBe("12,340")
})
