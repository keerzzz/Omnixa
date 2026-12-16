import type { LocalPackage } from "@omnixa/schema/local-package"
import { nativeLocale } from "../native/translations"

// The renderer selects the language only. Never accept the wording of a privileged action from it.
const labels = {
  en: {
    install: "Install without enabling",
    enable: "Enable package",
    disable: "Disable package",
    remove: "Uninstall and keep user data",
    switch: "Switch to update",
    restore: "Restore previous version",
    export: "Export package",
    title: "Confirm local package operation",
    cancel: "Cancel",
    server: "Server",
    instance: "Instance",
    directory: "Folder",
    project: "Project",
    root: "Project root",
    canonical: "Canonical path",
    id: "Package",
    version: "Version",
    capabilities: "Permissions",
    stage: "Stage update",
    window: "Window",
    code: "Enabling runs the package code in this window without a separate sandbox.",
    serverCode: "Enabling runs the package server entry in the local Omnixa server process without a separate sandbox.",
  },
  zh: {
    install: "安装并保持停用",
    enable: "启用扩展包",
    disable: "停用扩展包",
    remove: "卸载并保留用户数据",
    switch: "切换到新版",
    restore: "恢复上一版",
    export: "导出扩展包",
    title: "确认本地扩展操作",
    cancel: "取消",
    server: "服务地址",
    instance: "实例",
    directory: "目录",
    project: "项目",
    root: "项目根目录",
    canonical: "实际路径",
    id: "扩展包",
    version: "版本",
    capabilities: "权限",
    stage: "暂存更新",
    window: "窗口",
    code: "启用后，扩展包代码会在此窗口中运行，没有独立沙箱。",
    serverCode: "启用后，扩展包后台入口会在本机 Omnixa 服务进程中运行，没有独立沙箱。",
  },
  zht: {
    install: "安裝並保持停用",
    enable: "啟用擴充套件",
    disable: "停用擴充套件",
    remove: "解除安裝並保留使用者資料",
    switch: "切換至新版",
    restore: "還原上一版",
    export: "匯出擴充套件",
    title: "確認本機擴充套件操作",
    cancel: "取消",
    server: "服務位址",
    instance: "執行個體",
    directory: "目錄",
    project: "專案",
    root: "專案根目錄",
    canonical: "實際路徑",
    id: "擴充套件",
    version: "版本",
    capabilities: "權限",
    stage: "暫存更新",
    window: "視窗",
    code: "啟用後，擴充套件程式碼會在此視窗中執行，沒有獨立沙箱。",
    serverCode: "啟用後，擴充套件背景進入點會在本機 Omnixa 服務行程中執行，沒有獨立沙箱。",
  },
} as const

export function packageLabels() {
  const locale = nativeLocale()
  return labels[locale === "zh" || locale === "zht" ? locale : "en"]
}

export function packageConfirmation(
  connection: LocalPackage.Connection,
  command: LocalPackage.Command,
  release: LocalPackage.Release,
) {
  const text = packageLabels()
  const target = command.location
  const label = command.action === "install" && command.before ? text.stage : text[command.action]
  const detail = [
    [text.server, connection.server],
    [text.instance, connection.instance],
    [text.directory, target.directory],
    [text.project, target.project.id],
    [text.root, target.project.directory],
    [text.canonical, target.project.canonical],
    [text.id, release.id],
    [text.version, release.version],
    ["SHA-256", release.digest],
    [text.capabilities, release.capabilities.join(", ")],
  ]
    .map(
      ([key, value]) =>
        `${key}  ${JSON.stringify(value).replace(/[\u0085\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, (char) => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"))}`,
    )
    .join("\n")
  const hasWindow = release.capabilities.some((cap) => cap.startsWith("window."))
  const hasServer = release.capabilities.some((cap) => cap.startsWith("server."))
  const disclosesRuntime =
    command.action === "install" ||
    command.action === "enable" ||
    command.action === "switch" ||
    command.action === "restore"
  const extras = disclosesRuntime
    ? [...(hasWindow ? [`${text.window}  ${command.window}`, text.code] : []), ...(hasServer ? [text.serverCode] : [])]
    : []
  return {
    type: "question" as const,
    title: text.title,
    message: label,
    detail: extras.length ? `${detail}\n${extras.join("\n")}` : detail,
    buttons: [text.cancel, label],
    cancelId: 0,
    defaultId: 0,
    noLink: true,
  }
}
