import { Extension } from "../sdk"
import en from "./i18n/en"

export default Extension.define({
  id: "composer-attachments",
  i18n: { en, zh: () => import("./i18n/zh"), zht: () => import("./i18n/zht") },
})
