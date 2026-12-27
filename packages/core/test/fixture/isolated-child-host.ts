import { writeSync } from "node:fs"
import { IsolatedChild } from "../../src/plugin/isolated-child"

// Protocol keeper only. OS isolation is verified by the production launcher in its VM journey.
// fd3 lets the parent observe a live runtime awaiting hello without a timed sleep or a production seam.
writeSync(3, "keeper.ready\n")
try {
  await IsolatedChild.run(process.argv[2])
  process.exit(0)
} catch {
  process.exit(78)
}
