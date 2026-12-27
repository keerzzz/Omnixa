export * as IntegrationConnection from "./connection.js"

import { Credential } from "../credential.js"
import { Connection } from "@omnixa/schema/connection"

export const CredentialInfo = Connection.CredentialInfo
export type CredentialInfo = Connection.CredentialInfo

export const EnvInfo = Connection.EnvInfo
export type EnvInfo = Connection.EnvInfo

export const Info = Connection.Info
export type Info = Connection.Info

export const Status = Connection.Status
export type Status = Connection.Status

/** Only the newest eligible legacy record can represent a missing active flag. */
export function stored(rows: readonly Credential.Info[]): CredentialInfo[] {
  const selected = Credential.selected(rows)
  return rows.toReversed().map((row) => ({
    type: "credential",
    id: row.id,
    label: row.label,
    method: row.value.type,
    active: row === selected,
    ...(row.generation ? { generation: row.generation } : {}),
    ...(row.instanceID ? { instanceID: row.instanceID } : {}),
  }))
}

export function active(connections: readonly Info[]) {
  return connections.find((connection) => connection.type === "env" || connection.active !== false)
}

/** Identity of an access choice; labels and refreshed token values do not identify a new connection. */
export function key(
  connection:
    | { readonly type: "credential"; readonly id: string }
    | { readonly type: "env"; readonly name: string }
    | undefined,
) {
  if (!connection) return undefined
  return connection.type === "credential" ? `credential:${connection.id}` : `env:${connection.name}`
}
