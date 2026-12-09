import { describe, expect, test } from "bun:test"
import { createWriteBehind } from "./write-behind"

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe("write-behind", () => {
  test("coalesces a burst into one batch with the latest value per key", async () => {
    const batches: Map<string, number>[] = []
    const writer = createWriteBehind<number>({ delay: 10, write: (batch) => batches.push(batch) })
    writer.set("a", 1)
    writer.set("b", 1)
    writer.set("a", 2)
    expect(writer.get("a")).toBe(2)
    expect(batches).toHaveLength(0)
    await wait(30)
    expect(batches).toHaveLength(1)
    expect([...batches[0]!]).toEqual([
      ["a", 2],
      ["b", 1],
    ])
    expect(writer.has("a")).toBe(false)
  })

  test("flush writes immediately and close stops accepting writes", () => {
    const batches: Map<string, number>[] = []
    const writer = createWriteBehind<number>({ delay: 1_000, write: (batch) => batches.push(batch) })
    writer.set("a", 1)
    writer.flush()
    expect(batches).toHaveLength(1)
    writer.set("b", 2)
    writer.close()
    expect(batches).toHaveLength(2)
    writer.set("c", 3)
    writer.flush()
    expect(batches).toHaveLength(2)
  })

  test("an explicit flush reports and throws a write failure while keeping the latest values for retry", () => {
    const errors: unknown[] = []
    const batches: Map<string, number>[] = []
    const failure = new Error("fixture write failed")
    const writer = createWriteBehind<number>({
      delay: 1_000,
      onError: (error) => errors.push(error),
      write: (batch) => {
        if (batches.length === 0) {
          batches.push(new Map(batch))
          throw failure
        }
        batches.push(new Map(batch))
      },
    })
    writer.set("a", 1)
    writer.set("b", 2)
    expect(() => writer.flush()).toThrow(failure)
    expect(errors).toEqual([failure])
    expect(writer.get("a")).toBe(1)
    expect(writer.get("b")).toBe(2)
    writer.set("a", 3)
    writer.flush()
    expect([...batches[1]]).toEqual([
      ["a", 3],
      ["b", 2],
    ])
    expect(writer.has("a")).toBe(false)
    expect(writer.has("b")).toBe(false)
    writer.close()
  })

  test.each(["timer", "close"] as const)("%s reports a background write failure without throwing", async (boundary) => {
    const errors: unknown[] = []
    const batches: Map<string, number>[] = []
    const failure = new Error("fixture background write failed")
    const writer = createWriteBehind<number>({
      delay: 10,
      onError: (error) => errors.push(error),
      write: (batch) => {
        batches.push(new Map(batch))
        if (batches.length === 1) throw failure
      },
    })
    writer.set("a", 1)
    if (boundary === "close") expect(() => writer.close()).not.toThrow()
    if (boundary === "timer") await wait(30)
    expect(errors).toEqual([failure])
    expect(writer.get("a")).toBe(1)
    if (boundary === "close") {
      writer.set("b", 2)
      expect(writer.has("b")).toBe(false)
      return
    }
    writer.set("a", 2)
    writer.flush()
    expect([...batches[1]]).toEqual([["a", 2]])
    expect(writer.has("a")).toBe(false)
    writer.close()
  })
})
