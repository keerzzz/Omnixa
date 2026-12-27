import { expect, test } from "bun:test"
import path from "node:path"
import { verifyManagementHandoff } from "../../../test/management-handoff"
import { connectManagementHandoff } from "./management-handoff"

test.skipIf(process.platform !== "linux")(
  "real Electron proves ordinary CLI refusal, admitted-host lease reissue, and read/execution boundaries on Linux",
  () => verifyManagementHandoff(),
  180_000,
)

test.skipIf(process.platform === "linux")("refuses a management lease without Linux peer verification", async () => {
  const result = await connectManagementHandoff({
    serviceFile: path.join(import.meta.dir, "service.json"),
    expected: { url: "http://127.0.0.1:4196", password: "fixture", executable: process.execPath },
    desktop: { pid: process.pid, userData: import.meta.dir, hostname: "fixture", username: "fixture" },
  })
  expect(result).toEqual({ ok: false, reason: "peer_unverified" })
})
