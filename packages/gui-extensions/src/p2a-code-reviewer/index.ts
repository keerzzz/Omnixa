import { Extension } from "../sdk"
import en from "./i18n/en"

/**
 * P2a pilot sample: a read-only code reviewer Agent adopted from a Session Composer. This extension is registered
 * only by the pilot test, never by the app's default assembly, and it contributes exactly one entry that opens a
 * saved Custom Profile in the Compose workspace. It cannot choose the target, start a Session, or call a tool.
 */
export default Extension.define({
  id: "p2a-code-reviewer",
  i18n: { en, zh: () => import("./i18n/zh"), zht: () => import("./i18n/zht") },
})
