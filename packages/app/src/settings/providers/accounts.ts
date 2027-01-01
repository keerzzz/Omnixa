import type { ConnectionInfo, IntegrationInfo } from "@omnixa/client/promise"

export type ProviderAccount = Extract<ConnectionInfo, { type: "credential" }>

export function providerAccounts(integration: IntegrationInfo | undefined) {
  return (
    integration?.connections.filter((connection): connection is ProviderAccount => connection.type === "credential") ??
    []
  )
}

export function activeProviderAccount(integration: IntegrationInfo | undefined) {
  const active = integration?.connections.find((connection) => connection.type === "env" || connection.active !== false)

  return active?.type === "credential" ? active : undefined
}
