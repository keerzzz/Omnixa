import { ToolRenderer, type Setup } from "../sdk"
import type definition from "./index"

const setup: Setup<typeof definition> = (ctx) => {
  ctx.add(ToolRenderer, { tool: "read" })
  ctx.add(ToolRenderer, { tool: "patch" })
}

export default setup
