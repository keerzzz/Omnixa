import type { IsolatedHost } from "@omnixa/server/package-grant"

type Resources = Awaited<ReturnType<IsolatedHost["resources"]>>

/** Only the compiler can supply these bytes. Source execution has no carrier. */
export function pluginHostAssets():
  | {
      readonly programs: Pick<Resources, "systemdRun" | "systemctl" | "bubblewrap">
      readonly directories: readonly string[]
      readonly files: readonly { path: string; sha256: string; executable: boolean; embedded: string | null }[]
    }
  | undefined {
  return undefined
}
