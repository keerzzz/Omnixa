import { describe, test } from "bun:test"
import { verifyIsolation } from "../../../test/web-panel-isolation"

describe("G01-d/e Electron isolation in a synthetic Linux package", () => {
  test.skipIf(process.platform !== "linux")(
    "checks isolation, management RPC, restart revocation and host coexistence with app.isPackaged=true",
    () => verifyIsolation(true),
    35_000,
  )
})
