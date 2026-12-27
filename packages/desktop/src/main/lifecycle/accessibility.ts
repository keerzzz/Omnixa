// Chromium's Linux accessibility detection reads these variables in order: the first explicit
// "1" or "0" wins. Electron exposes the accessibility mode switch on Linux, but only the
// entry module can request it after ready and before the first renderer loads.
const variables = ["ACCESSIBILITY_ENABLED", "GNOME_ACCESSIBILITY", "QT_ACCESSIBILITY"] as const

export function linuxAccessibilityRequested(env: Readonly<Record<string, string | undefined>>) {
  const value = variables.map((variable) => env[variable]).find((item) => item === "1" || item === "0")

  return value === "1"
}
