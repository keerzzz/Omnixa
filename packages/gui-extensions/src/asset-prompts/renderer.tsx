import { WorkspaceView, type Setup } from "../sdk"
import type definition from "./index"

const setup: Setup<typeof definition> = (ctx) => {
  ctx.add(WorkspaceView, { kind: "prompt-assets", render: (input) => input.content() })
}

export default setup
