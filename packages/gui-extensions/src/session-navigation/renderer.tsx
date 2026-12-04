import { WorkspaceView, type Setup } from "../sdk"
import type definition from "./index"

const setup: Setup<typeof definition> = (ctx) => {
  ctx.add(WorkspaceView, { kind: "home-sessions", render: (input) => input.content() })
  ctx.add(WorkspaceView, { kind: "session-projects", render: (input) => input.content() })
}

export default setup
