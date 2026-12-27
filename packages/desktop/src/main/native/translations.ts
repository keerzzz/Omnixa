import {
  DESKTOP_NATIVE_ENGLISH,
  DESKTOP_NATIVE_KEYS,
  DESKTOP_NATIVE_LOCALE_TAGS,
  formatDesktopNativeMessage,
  type DesktopNativeBundle,
  type DesktopNativeKey,
} from "@omnixa/app/i18n/desktop-native"

let bundle: DesktopNativeBundle = { locale: "en", messages: { ...DESKTOP_NATIVE_ENGLISH } }

const listeners = new Set<() => void>()

export function setNativeTranslations(next: DesktopNativeBundle) {
  if (
    next.locale === bundle.locale &&
    DESKTOP_NATIVE_KEYS.every((key) => next.messages[key] === bundle.messages[key])
  ) {
    return false
  }

  bundle = next
  listeners.forEach((listener) => listener())

  return true
}

export function nativeT(key: DesktopNativeKey, params?: Record<string, string | number>) {
  return formatDesktopNativeMessage(bundle.messages[key], params)
}

/** The app locale the renderer last pushed. GUI extension catalogs resolve against it. */
export function nativeLocale() {
  return bundle.locale
}

/** Runs after the renderer pushes a different bundle, such as when the user switches language. */
export function onNativeTranslations(listener: () => void) {
  listeners.add(listener)

  return () => {
    listeners.delete(listener)
  }
}

/** A shared app message for a key that is only known at runtime, such as one an extension asks for. */
export function nativeMessage(key: string) {
  const messages: Readonly<Record<string, string>> = bundle.messages

  return Object.hasOwn(messages, key) ? messages[key] : undefined
}

export function nativePluralCategory(count: number) {
  return new Intl.PluralRules(DESKTOP_NATIVE_LOCALE_TAGS[bundle.locale]).select(count)
}

// Same placeholder syntax the renderer's language API resolves, so one catalog serves both hosts.
export function formatNativeTemplate(template: string, params?: Readonly<Record<string, string | number | boolean>>) {
  if (!params) return template

  return template.replace(/\{\{\s*([^{}\s]+)\s*\}\}/g, (match, key: string) =>
    Object.hasOwn(params, key) ? String(params[key]) : match,
  )
}

// Main-process owned privileged confirmation copy. The renderer can select the locale tag only;
// it can never override or relabel privileged confirmation strings via setNativeTranslations.
const TRUSTED_WEB_PANEL_MESSAGES = {
  en: {
    "desktop.package.storage.pick": "Choose a synthetic test backup folder",
    "desktop.package.storage.import": "Import test data",
    "desktop.package.storage.backup": "Test backup",
    "desktop.package.storage.importHint":
      "Copy account details, model preferences and up to 50 recent log entries. Credentials and permissions are excluded. The package stays disabled and the original files stay unchanged.",
    "desktop.package.storage.copy": "Copy all data",
    "desktop.package.storage.clear": "Permanently delete data",
    "desktop.package.storage.service": "Package service",
    "desktop.package.storage.from": "Source version",
    "desktop.package.storage.to": "Destination version",
    "desktop.package.storage.versionID": "Version ID",
    "desktop.package.storage.items": "Items",
    "desktop.package.storage.size": "Bytes",
    "desktop.package.storage.copyHint":
      "Copy all saved items, including any account data, to the destination version. This replaces matching items there and keeps the original data.",
    "desktop.package.storage.clearHint":
      "All saved data for this version in this folder will be deleted permanently. This cannot be undone.",
    "desktop.package.confirm.isolatedServer":
      "Enabling runs the package server in a separate sandbox for this project. It starts again when the local service restarts.",
    "desktop.webPanel.confirm.title": "Confirm isolated Web Panel operation",
    "desktop.webPanel.confirm.cancel": "Cancel",
    "desktop.webPanel.confirm.install": "Install candidate (disabled)",
    "desktop.webPanel.confirm.authorize": "Authorize panel capabilities",
    "desktop.webPanel.confirm.enable": "Enable web panel",
    "desktop.webPanel.confirm.authorize_and_enable": "Authorize capabilities and enable panel",
    "desktop.webPanel.confirm.migrate_storage": "Copy panel data to new version",
    "desktop.webPanel.confirm.purge_storage": "Permanently purge panel data",
    "desktop.webPanel.confirm.management_write": "Allow this change once",
    "desktop.webPanel.confirm.management_switch": "Switch version in this window",
    "desktop.webPanel.confirm.field.currentVersion": "Current version in this window",
    "desktop.webPanel.confirm.field.targetVersion": "Version required by this project",
    "desktop.webPanel.confirm.scope.management_switch":
      "Open the selected project's version here. Other windows and project settings stay unchanged.",
    "desktop.webPanel.confirm.field.instance": "Local service instance",
    "desktop.webPanel.confirm.field.project": "Project",
    "desktop.webPanel.confirm.field.backend": "Backend package",
    "desktop.webPanel.confirm.field.backendDigest": "Backend SHA-256",
    "desktop.webPanel.confirm.field.method": "RPC method",
    "desktop.webPanel.confirm.field.arguments": "Arguments",
    "desktop.webPanel.confirm.scope.management_write":
      "Allows one change with these exact arguments. Further changes require confirmation.",
    "desktop.webPanel.confirm.field.extension": "Extension",
    "desktop.webPanel.confirm.field.version": "Version",
    "desktop.webPanel.confirm.field.digest": "SHA-256",
    "desktop.webPanel.confirm.field.fromDigest": "Source SHA-256",
    "desktop.webPanel.confirm.field.toDigest": "Target SHA-256",
    "desktop.webPanel.confirm.field.capabilities": "Capabilities",
    "desktop.webPanel.confirm.field.none": "(none)",
    "desktop.webPanel.confirm.field.keys": "Keys",
    "desktop.webPanel.confirm.field.bytes": "Bytes",
    "desktop.webPanel.confirm.field.directory": "Target directory",
    "desktop.webPanel.confirm.field.window": "Window",
    "desktop.webPanel.confirm.scope.install":
      "Stages immutable bytes only; does not authorize capabilities or enable execution.",
    "desktop.webPanel.confirm.scope.authorize": "Grants only the listed capabilities to this exact content digest.",
    "desktop.webPanel.confirm.scope.enable": "Activates this exact authorized content digest in an isolated web panel.",
    "desktop.webPanel.confirm.scope.authorize_and_enable":
      "Scope 1: Grant listed capabilities to this exact digest. Scope 2: Enable this version as active.",
    "desktop.webPanel.confirm.scope.migrate_storage":
      "Copies keys into the target digest namespace; source data is retained.",
    "desktop.webPanel.confirm.scope.purge_storage": "Deletes stored panel data for this exact content digest only.",
  },
  zh: {
    "desktop.package.storage.pick": "选择合成测试备份文件夹",
    "desktop.package.storage.import": "导入测试数据",
    "desktop.package.storage.backup": "测试备份",
    "desktop.package.storage.importHint":
      "复制账号信息、模型偏好和最近的日志（最多 50 条）。不导入凭据或授权。扩展包保持停用，原文件保持不变。",
    "desktop.package.storage.copy": "复制全部数据",
    "desktop.package.storage.clear": "永久删除数据",
    "desktop.package.storage.service": "扩展包后台",
    "desktop.package.storage.from": "源版本",
    "desktop.package.storage.to": "目标版本",
    "desktop.package.storage.versionID": "版本标识",
    "desktop.package.storage.items": "数据项数",
    "desktop.package.storage.size": "字节数",
    "desktop.package.storage.copyHint":
      "将全部已保存的数据复制到目标版本，包括其中的账号数据。目标版本中的同名项会被覆盖，源版本的数据会保留。",
    "desktop.package.storage.clearHint": "将永久删除此版本在该目录中保存的全部数据。删除后无法恢复。",
    "desktop.package.confirm.isolatedServer":
      "启用后，扩展包后台会在此项目的独立沙箱中运行。本机服务重启时，后台会自动启动。",
    "desktop.webPanel.confirm.title": "确认隔离 Web Panel 操作",
    "desktop.webPanel.confirm.cancel": "取消",
    "desktop.webPanel.confirm.install": "安装并保持停用（暂存候选版）",
    "desktop.webPanel.confirm.authorize": "授权扩展能力",
    "desktop.webPanel.confirm.enable": "启用扩展面板",
    "desktop.webPanel.confirm.authorize_and_enable": "授权上述能力并启用此版本",
    "desktop.webPanel.confirm.migrate_storage": "迁移面板数据到新版",
    "desktop.webPanel.confirm.purge_storage": "永久清空面板数据",
    "desktop.webPanel.confirm.management_write": "允许本次修改",
    "desktop.webPanel.confirm.management_switch": "切换本窗口的版本",
    "desktop.webPanel.confirm.field.currentVersion": "本窗口当前版本",
    "desktop.webPanel.confirm.field.targetVersion": "所选项目需要的版本",
    "desktop.webPanel.confirm.scope.management_switch": "在本窗口打开所选项目的版本。其他窗口和项目设置保持不变。",
    "desktop.webPanel.confirm.field.instance": "本机服务实例",
    "desktop.webPanel.confirm.field.project": "项目",
    "desktop.webPanel.confirm.field.backend": "后台扩展包",
    "desktop.webPanel.confirm.field.backendDigest": "后台包 SHA-256",
    "desktop.webPanel.confirm.field.method": "RPC 方法",
    "desktop.webPanel.confirm.field.arguments": "参数",
    "desktop.webPanel.confirm.scope.management_write": "仅允许按上述参数修改一次。下次修改需要重新确认。",
    "desktop.webPanel.confirm.field.extension": "扩展",
    "desktop.webPanel.confirm.field.version": "版本",
    "desktop.webPanel.confirm.field.digest": "SHA-256",
    "desktop.webPanel.confirm.field.fromDigest": "源摘要 SHA-256",
    "desktop.webPanel.confirm.field.toDigest": "目标摘要 SHA-256",
    "desktop.webPanel.confirm.field.capabilities": "声明能力",
    "desktop.webPanel.confirm.field.none": "（无）",
    "desktop.webPanel.confirm.field.keys": "键数量",
    "desktop.webPanel.confirm.field.bytes": "字节数",
    "desktop.webPanel.confirm.field.directory": "本机目标目录",
    "desktop.webPanel.confirm.field.window": "窗口",
    "desktop.webPanel.confirm.scope.install": "仅暂存不可变归档字节，不授予能力且不启用执行。",
    "desktop.webPanel.confirm.scope.authorize": "仅向此精确内容摘要授予上述能力。",
    "desktop.webPanel.confirm.scope.enable": "仅启用此精确已授权内容摘要。",
    "desktop.webPanel.confirm.scope.authorize_and_enable":
      "范围 1：向此精确摘要授予上述能力；范围 2：将此版本设为激活。",
    "desktop.webPanel.confirm.scope.migrate_storage": "向目标摘要浅拷贝键值数据，源版本数据保持保留。",
    "desktop.webPanel.confirm.scope.purge_storage": "仅永久删除此精确内容摘要的面板存储数据。",
  },
  zht: {
    "desktop.package.storage.pick": "選擇合成測試備份資料夾",
    "desktop.package.storage.import": "匯入測試資料",
    "desktop.package.storage.backup": "測試備份",
    "desktop.package.storage.importHint":
      "複製帳號資訊、模型偏好設定和最近的記錄（最多 50 筆）。不匯入憑證或授權。擴充套件維持停用，原始檔案維持不變。",
    "desktop.package.storage.copy": "複製全部資料",
    "desktop.package.storage.clear": "永久刪除資料",
    "desktop.package.storage.service": "擴充套件背景服務",
    "desktop.package.storage.from": "來源版本",
    "desktop.package.storage.to": "目標版本",
    "desktop.package.storage.versionID": "版本識別碼",
    "desktop.package.storage.items": "項目數",
    "desktop.package.storage.size": "位元組數",
    "desktop.package.storage.copyHint":
      "將所有已儲存的資料複製到目標版本，包括其中的帳號資料。目標版本中的同名項目會被覆寫，來源版本的資料會保留。",
    "desktop.package.storage.clearHint": "將永久刪除此版本在該目錄中儲存的所有資料。刪除後無法復原。",
    "desktop.package.confirm.isolatedServer":
      "啟用後，擴充套件背景程式會在此專案的獨立沙箱中執行。本機服務重新啟動時，背景程式會自動啟動。",
    "desktop.webPanel.confirm.title": "確認隔離 Web Panel 操作",
    "desktop.webPanel.confirm.cancel": "取消",
    "desktop.webPanel.confirm.install": "安裝並保持停用（暫存候選版）",
    "desktop.webPanel.confirm.authorize": "授權擴充能力",
    "desktop.webPanel.confirm.enable": "啟用擴充面板",
    "desktop.webPanel.confirm.authorize_and_enable": "授權上述能力並啟用此版本",
    "desktop.webPanel.confirm.migrate_storage": "遷移面板資料至新版",
    "desktop.webPanel.confirm.purge_storage": "永久清空面板資料",
    "desktop.webPanel.confirm.management_write": "允許這次變更",
    "desktop.webPanel.confirm.management_switch": "切換此視窗的版本",
    "desktop.webPanel.confirm.field.currentVersion": "此視窗目前的版本",
    "desktop.webPanel.confirm.field.targetVersion": "所選專案需要的版本",
    "desktop.webPanel.confirm.scope.management_switch": "在此視窗開啟所選專案的版本。其他視窗和專案設定維持不變。",
    "desktop.webPanel.confirm.field.instance": "本機服務執行個體",
    "desktop.webPanel.confirm.field.project": "專案",
    "desktop.webPanel.confirm.field.backend": "後端擴充套件",
    "desktop.webPanel.confirm.field.backendDigest": "後端套件 SHA-256",
    "desktop.webPanel.confirm.field.method": "RPC 方法",
    "desktop.webPanel.confirm.field.arguments": "參數",
    "desktop.webPanel.confirm.scope.management_write": "只允許依照上述參數變更一次。下次變更時需要重新確認。",
    "desktop.webPanel.confirm.field.extension": "擴充套件",
    "desktop.webPanel.confirm.field.version": "版本",
    "desktop.webPanel.confirm.field.digest": "SHA-256",
    "desktop.webPanel.confirm.field.fromDigest": "來源摘要 SHA-256",
    "desktop.webPanel.confirm.field.toDigest": "目標摘要 SHA-256",
    "desktop.webPanel.confirm.field.capabilities": "宣告能力",
    "desktop.webPanel.confirm.field.none": "（無）",
    "desktop.webPanel.confirm.field.keys": "鍵數量",
    "desktop.webPanel.confirm.field.bytes": "位元組數",
    "desktop.webPanel.confirm.field.directory": "本機目標目錄",
    "desktop.webPanel.confirm.field.window": "視窗",
    "desktop.webPanel.confirm.scope.install": "僅暫存不可變封存位元組，不授予能力且不啟用執行。",
    "desktop.webPanel.confirm.scope.authorize": "僅對此精確內容摘要授予上述能力。",
    "desktop.webPanel.confirm.scope.enable": "僅啟用此精確已授權內容摘要。",
    "desktop.webPanel.confirm.scope.authorize_and_enable":
      "範圍 1：對此精確摘要授予上述能力；範圍 2：將此版本設為啟用。",
    "desktop.webPanel.confirm.scope.migrate_storage": "向目標摘要淺拷貝鍵值資料，來源版本資料維持保留。",
    "desktop.webPanel.confirm.scope.purge_storage": "僅永久刪除此精確內容摘要的面板儲存資料。",
  },
} as const

export type TrustedNativeKey = keyof typeof TRUSTED_WEB_PANEL_MESSAGES.en

/** Resolves main-process-owned confirmation copy for the current locale without trusting renderer strings. */
export function trustedNativeT(key: TrustedNativeKey, params?: Record<string, string | number>) {
  const locale = bundle.locale === "zh" || bundle.locale === "zht" ? bundle.locale : "en"
  const table = TRUSTED_WEB_PANEL_MESSAGES[locale]

  return formatDesktopNativeMessage(table[key], params)
}
