import { describe, test } from "bun:test"
import { verifyIsolation } from "../../../test/web-panel-isolation"

describe("G01-b/e real Electron isolation fixture", () => {
  test(
    "checks the production bridge, isolation, management RPC and restart revocation in real Electron",
    () => verifyIsolation(false),
    35_000,
  )
})
