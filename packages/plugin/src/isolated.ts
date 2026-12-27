export * as Isolated from "./isolated"

/** JSON-only API for a plugin running inside the host-created isolated process. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
export type JsonObject = { [key: string]: Json }

export interface RequestOptions {
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
}

export interface Host {
  /** The trusted client inherits the current callback identity; callers never supply it. */
  request(service: string, method: string, input: Json, options?: RequestOptions): Promise<Json>
}

export interface Call {
  readonly signal: AbortSignal
  readonly host: Host
}

export type Callback = (input: Json, call: Call) => Json | Promise<Json>

export interface Registration {
  /** An instance-local contribution ID, not a host authorization identity. */
  readonly id: string
  withdraw(): Promise<void>
}

export interface Context {
  readonly identity: {
    readonly packageID: string
    readonly serverID: string
    readonly digest: string
    readonly activationGeneration: string
    readonly location: { readonly directory: string; readonly workspaceID?: string }
    readonly capabilities: readonly string[]
  }
  readonly host: Host
  /**
   * definition.callbacks is reserved for the client-generated logical-name to callback-ID map.
   * A contribution.invoke operation uses the corresponding logical callback name.
   * Await registration before setup returns. Definitions contain portable JSON Schema, not executable schemas.
   */
  register(kind: string, definition: JsonObject, callbacks?: Readonly<Record<string, Callback>>): Promise<Registration>
  /** Runs once in reverse registration order when the host requests graceful disposal. */
  onDispose(dispose: () => void | Promise<void>): void
}

/** Default-export this function from the self-contained package entry. */
export type Setup = (context: Context) => void | Promise<void>

/** A declared business failure. The host still validates its type and data against the contribution. */
export class Failure extends Error {
  constructor(
    readonly type: string,
    readonly data?: Json,
  ) {
    super("isolated operation failed")
    this.name = "IsolatedFailure"
  }
}
