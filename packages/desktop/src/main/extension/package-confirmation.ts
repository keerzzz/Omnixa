import type { StoragePreview } from "@omnixa/plugin/package-lifecycle"
import type { LocalPackage } from "@omnixa/schema/local-package"
import { nativeLocale, trustedNativeT } from "../native/translations"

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
    register: "Register package target",
    withdraw: "Withdraw package target",
    revoke: "Revoke package approval",
    chooseTarget: "Choose the registered target",
    approval: "Approve this package for this target and install without enabling.",
    storedOnly: "The package is stored without running its window code. Server execution requires separate admission.",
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
    register: "登记扩展包目标",
    withdraw: "撤回扩展包目标",
    revoke: "撤销扩展包批准",
    chooseTarget: "选择已登记目标",
    approval: "批准此扩展包用于此目标，并安装后保持停用。",
    storedOnly: "仅保存扩展包，不运行其窗口代码。后台执行需要另行准入。",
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
    register: "登記擴充套件目標",
    withdraw: "撤回擴充套件目標",
    revoke: "撤銷擴充套件核准",
    chooseTarget: "選擇已登記目標",
    approval: "核准此擴充套件用於此目標，並安裝後保持停用。",
    storedOnly: "僅儲存擴充套件，不執行其視窗程式碼。背景執行需要另行准入。",
  },
} as const

export function packageLabels() {
  const locale = nativeLocale()

  return labels[locale === "zh" || locale === "zht" ? locale : "en"]
}

function confirmationRow([key, value]: (string | number)[]) {
  const escaped = JSON.stringify(value).replace(
    /[\u0085\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g,
    (char) => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"),
  )

  return key + "  " + escaped
}

export function packageStorageConfirmation(
  connection: Pick<LocalPackage.Connection, "server">,
  preview: StoragePreview,
  directory?: string,
) {
  const text = packageLabels()
  const destination = preview.destination

  const label = trustedNativeT(
    preview.importing
      ? "desktop.package.storage.import"
      : destination
        ? "desktop.package.storage.copy"
        : "desktop.package.storage.clear",
  )

  const versionID = trustedNativeT("desktop.package.storage.versionID")

  const rows = [
    ...(directory ? [[trustedNativeT("desktop.package.storage.backup"), directory]] : []),
    [text.server, connection.server],
    [text.directory, preview.target.directory],
    [text.root, preview.target.project.directory],
    [text.id, preview.id],
    [trustedNativeT("desktop.package.storage.service"), preview.serverID],
    [destination ? trustedNativeT("desktop.package.storage.from") : text.version, preview.version],
    [versionID, preview.digest],
    ...(destination
      ? [
          [trustedNativeT("desktop.package.storage.to"), destination.version],
          [versionID, destination.digest],
        ]
      : []),
    [trustedNativeT("desktop.package.storage.items"), preview.keyCount],
    [trustedNativeT("desktop.package.storage.size"), preview.totalBytes],
  ]

  const hint = trustedNativeT(
    preview.importing
      ? "desktop.package.storage.importHint"
      : destination
        ? "desktop.package.storage.copyHint"
        : "desktop.package.storage.clearHint",
  )

  return {
    type: destination ? ("question" as const) : ("warning" as const),
    title: text.title,
    message: label,
    detail: [...rows.map(confirmationRow), hint].join("\n"),
    buttons: [text.cancel, label],
    cancelId: 0,
    defaultId: 0,
    noLink: true,
  }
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
    .map(confirmationRow)
    .join("\n")

  const hasWindow = release.capabilities.some((cap) => cap.startsWith("window."))
  const hasServer = release.capabilities.some((cap) => cap.startsWith("server."))

  const disclosesRuntime =
    command.action === "install" ||
    command.action === "enable" ||
    command.action === "switch" ||
    command.action === "restore"

  const extras =
    connection.lifecycle && disclosesRuntime
      ? command.action === "install"
        ? [text.approval, text.storedOnly]
        : hasServer
          ? [trustedNativeT("desktop.package.confirm.isolatedServer")]
          : [text.storedOnly]
      : disclosesRuntime
        ? [
            ...(hasWindow ? [`${text.window}  ${command.window}`, text.code] : []),
            ...(hasServer ? [text.serverCode] : []),
          ]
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

export function packageTargetConfirmation(
  connection: Pick<LocalPackage.Connection, "server" | "instance">,
  action: "register" | "withdraw" | "revoke",
  target: LocalPackage.Command["location"],
  subject?: { id: string; digest: string },
) {
  const text = packageLabels()

  const detail = [
    [text.server, connection.server],
    [text.instance, connection.instance],
    [text.directory, target.directory],
    [text.project, target.project.id],
    [text.root, target.project.directory],
    [text.canonical, target.project.canonical],
    ...(subject
      ? [
          [text.id, subject.id],
          ["SHA-256", subject.digest],
        ]
      : []),
  ]
    .map(confirmationRow)
    .join("\n")

  return {
    type: "question" as const,
    title: text.title,
    message: text[action],
    detail,
    buttons: [text.cancel, text[action]],
    cancelId: 0,
    defaultId: 0,
    noLink: true,
  }
}
