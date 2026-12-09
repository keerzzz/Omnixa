export interface IconResponse {
  readonly statusCode: number
  readonly headers: Readonly<Record<string, string | string[] | undefined>>
  on(event: "data", listener: (chunk: Buffer) => void): unknown
  on(event: "end", listener: () => void): unknown
  on(event: "error", listener: () => void): unknown
}

export interface IconRequest {
  on(
    event: "login",
    listener: (
      auth: { readonly isProxy: boolean; readonly host: string; readonly port: number },
      callback: (username?: string, password?: string) => void,
    ) => void,
  ): unknown
  on(event: "response", listener: (response: IconResponse) => void): unknown
  on(event: "error", listener: () => void): unknown
  abort(): void
  end(): void
}

export interface IconProxy {
  readonly host: string
  readonly port: number
  readonly credentials: { readonly username: string; readonly password: string }
}

/** Icons larger than this are not worth reducing; sites list a favicon of a few kilobytes. */
export const MAX_ICON_BYTES = 256 * 1024
const ICON_TIMEOUT_MS = 5_000

/**
 * Reads an image icon from an Electron/Node-style request up to `MAX_ICON_BYTES`. Resolves undefined for anything but a
 * small image: a failure, a timeout, another content type, or more than `MAX_ICON_BYTES`.
 *
 * Accepts a request factory so synchronous errors from `net.request(...)` stay inside the returned Promise rejection
 * boundary for caller fallback handlers.
 */
export function readIconRequest(createRequest: () => IconRequest, proxy: IconProxy) {
  return new Promise<{ mime: string; data: Buffer } | undefined>((resolve) => {
    const request = createRequest()
    const chunks: Buffer[] = []
    let bytes = 0
    let settled = false

    const finish = (value?: { mime: string; data: Buffer }) => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      resolve(value)
    }

    const fail = () => {
      if (settled) return
      chunks.length = 0
      bytes = 0
      request.abort()
      finish()
    }

    const timeout = setTimeout(fail, ICON_TIMEOUT_MS)
    request.on("login", (auth, callback) => {
      if (auth.isProxy && auth.host === proxy.host && auth.port === proxy.port)
        return callback(proxy.credentials.username, proxy.credentials.password)
      callback()
    })
    request.on("response", (response) => {
      if (settled) return
      const header = response.headers["content-type"]
      const mime = (Array.isArray(header) ? header[0] : header)?.split(";")[0]?.trim().toLowerCase() ?? ""

      if (response.statusCode !== 200 || !mime.startsWith("image/")) return fail()
      response.on("data", (chunk) => {
        if (settled) return
        const nextBytes = bytes + chunk.length
        if (nextBytes > MAX_ICON_BYTES) return fail()
        bytes = nextBytes
        chunks.push(chunk)
      })
      response.on("end", () => {
        if (settled) return
        finish({ mime, data: Buffer.concat(chunks, bytes) })
      })
      response.on("error", fail)
    })
    request.on("error", fail)
    request.end()
  })
}
