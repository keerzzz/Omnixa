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
    "desktop.webPanel.confirm.title": "Confirm isolated Web Panel operation",
    "desktop.webPanel.confirm.cancel": "Cancel",
    "desktop.webPanel.confirm.install": "Install candidate (disabled)",
    "desktop.webPanel.confirm.authorize": "Authorize panel capabilities",
    "desktop.webPanel.confirm.enable": "Enable web panel",
    "desktop.webPanel.confirm.authorize_and_enable": "Authorize capabilities and enable panel",
    "desktop.webPanel.confirm.migrate_storage": "Copy panel data to new version",
    "desktop.webPanel.confirm.purge_storage": "Permanently purge panel data",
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
    "desktop.webPanel.confirm.title": "确认隔离 Web Panel 操作",
    "desktop.webPanel.confirm.cancel": "取消",
    "desktop.webPanel.confirm.install": "安装并保持停用（暂存候选版）",
    "desktop.webPanel.confirm.authorize": "授权扩展能力",
    "desktop.webPanel.confirm.enable": "启用扩展面板",
    "desktop.webPanel.confirm.authorize_and_enable": "授权上述能力并启用此版本",
    "desktop.webPanel.confirm.migrate_storage": "迁移面板数据到新版",
    "desktop.webPanel.confirm.purge_storage": "永久清空面板数据",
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
    "desktop.webPanel.confirm.title": "確認隔離 Web Panel 操作",
    "desktop.webPanel.confirm.cancel": "取消",
    "desktop.webPanel.confirm.install": "安裝並保持停用（暫存候選版）",
    "desktop.webPanel.confirm.authorize": "授權擴充能力",
    "desktop.webPanel.confirm.enable": "啟用擴充面板",
    "desktop.webPanel.confirm.authorize_and_enable": "授權上述能力並啟用此版本",
    "desktop.webPanel.confirm.migrate_storage": "遷移面板資料至新版",
    "desktop.webPanel.confirm.purge_storage": "永久清空面板資料",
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
  const table =
    bundle.locale === "zh"
      ? TRUSTED_WEB_PANEL_MESSAGES.zh
      : bundle.locale === "zht"
        ? TRUSTED_WEB_PANEL_MESSAGES.zht
        : TRUSTED_WEB_PANEL_MESSAGES.en
  return formatDesktopNativeMessage(table[key], params)
}
