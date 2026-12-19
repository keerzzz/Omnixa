import { describe, expect, test } from "bun:test"
import { authorization, managementRead, ready } from "./sidecar-credentials"

const sidecar = { url: "http://127.0.0.1:4096", password: "secret" }

const expected = `Basic ${Buffer.from("omnixa:secret").toString("base64")}`

describe("sidecar authorization", () => {
  test("adds the Basic credential only for the sidecar origin", () => {
    expect(authorization(sidecar, "http://127.0.0.1:4096/api/session?limit=1")).toBe(expected)
    expect(authorization(sidecar, "http://127.0.0.1:4097/api/session")).toBeUndefined()
    expect(authorization(sidecar, "http://localhost:4096/api/session")).toBeUndefined()
    expect(authorization(sidecar, "https://127.0.0.1:4096/api/session")).toBeUndefined()
    expect(authorization(sidecar, "not a url")).toBeUndefined()
    expect(authorization(undefined, "http://127.0.0.1:4096/api/session")).toBeUndefined()
    expect(authorization({ url: sidecar.url, password: null }, "http://127.0.0.1:4096/api/session")).toBeUndefined()
  })

  test("hands the renderer the origin only", () => {
    expect(ready(sidecar)).toEqual({ url: sidecar.url })
  })

  test("keeps the management read credential host-only and origin-bound", () => {
    const read = { instance: "instance-1", key: "management-key" }
    const withRead = { ...sidecar, managementRead: read }
    expect(managementRead(withRead, "http://127.0.0.1:4096/api/local-package-binding")).toEqual(read)
    expect(managementRead(withRead, "http://127.0.0.1:4097/api/local-package-binding")).toBeUndefined()
    expect(managementRead(withRead, "not a url")).toBeUndefined()
    expect(managementRead(sidecar, "http://127.0.0.1:4096/api/local-package-binding")).toBeUndefined()
    expect(ready(withRead)).toEqual({ url: sidecar.url })
  })
})
