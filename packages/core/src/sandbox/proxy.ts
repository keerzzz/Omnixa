export * as SandboxProxy from "./proxy.js"

import crypto from "crypto"
import fs from "fs/promises"
import http from "http"
import net from "net"
import os from "os"
import path from "path"
import type stream from "stream"
import { SandboxPolicy } from "./policy.js"

export interface Violation {
  readonly executionID: string
  readonly kind: "network" | "filesystem"
  readonly target: string
  readonly reason: string
}

export type DomainAuthorizer = (
  hostname: string,
  port: number,
) => Promise<{ readonly allowed: boolean; readonly reason?: string }>

export interface Handle {
  readonly executionID: string
  readonly socketPath?: string
  readonly port?: number
  readonly violations: () => readonly Violation[]
  readonly dispose: () => Promise<void>
}

export interface StartInput {
  readonly executionID: string
  readonly policy: SandboxPolicy.Effective
  /** "unix" for Linux bwrap --unshare-net; "tcp" for macOS localhost proxy. */
  readonly transport: "unix" | "tcp"
  readonly authorizeDomain: DomainAuthorizer
}

function parseAuthority(authority: string, defaultPort: number) {
  const trimmed = authority.trim()
  if (trimmed.startsWith("[")) {
    const end = trimmed.indexOf("]")
    if (end === -1) return undefined
    const hostname = trimmed.slice(1, end)
    const rest = trimmed.slice(end + 1)
    const port = rest.startsWith(":") ? Number.parseInt(rest.slice(1), 10) : defaultPort
    if (!hostname || !Number.isInteger(port) || port <= 0 || port > 65535) return undefined
    return { hostname, port }
  }
  const colon = trimmed.lastIndexOf(":")
  if (colon === -1) return trimmed ? { hostname: trimmed, port: defaultPort } : undefined
  const hostname = trimmed.slice(0, colon)
  const port = Number.parseInt(trimmed.slice(colon + 1), 10)
  if (!hostname || !Number.isInteger(port) || port <= 0 || port > 65535) return undefined
  return { hostname, port }
}

function parseRequestTarget(req: http.IncomingMessage) {
  const raw = req.url ?? ""
  if (raw.startsWith("http://") || raw.startsWith("https://")) {
    try {
      const url = new URL(raw)
      const port = url.port ? Number.parseInt(url.port, 10) : url.protocol === "https:" ? 443 : 80
      return {
        hostname: url.hostname,
        port,
        path: `${url.pathname}${url.search}`,
      }
    } catch {
      return undefined
    }
  }
  const hostHeader = req.headers.host
  if (!hostHeader) return undefined
  const authority = parseAuthority(hostHeader, 80)
  if (!authority) return undefined
  return {
    hostname: authority.hostname,
    port: authority.port,
    path: raw.startsWith("/") ? raw : `/${raw}`,
  }
}

function stripHopByHop(headers: http.IncomingHttpHeaders) {
  const out: Record<string, string | string[]> = {}
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined) continue
    const lower = key.toLowerCase()
    if (
      lower === "proxy-connection" ||
      lower === "proxy-authorization" ||
      lower === "connection" ||
      lower === "keep-alive" ||
      lower === "te" ||
      lower === "trailer" ||
      lower === "transfer-encoding" ||
      lower === "upgrade"
    ) {
      continue
    }
    out[key] = value
  }
  return out
}

export async function start(input: StartInput): Promise<Handle> {
  const recorded: Violation[] = []
  const sockets = new Set<stream.Duplex>()
  let closed = false

  const checkDomain = async (hostname: string, port: number) => {
    const decision = SandboxPolicy.evaluateDomain(hostname, input.policy)
    if (decision.effect === "allow") return { allowed: true as const }
    if (decision.effect === "deny") {
      const reason = decision.reason ?? `Domain '${hostname}' denied by sandbox policy`
      recorded.push({ executionID: input.executionID, kind: "network", target: hostname, reason })
      return { allowed: false as const, reason }
    }
    const answer = await input.authorizeDomain(hostname, port).catch((error) => ({
      allowed: false,
      reason: error instanceof Error ? error.message : String(error),
    }))
    if (answer.allowed) return { allowed: true as const }
    const reason = answer.reason ?? `Domain '${hostname}' was not approved`
    recorded.push({ executionID: input.executionID, kind: "network", target: hostname, reason })
    return { allowed: false as const, reason }
  }

  const server = http.createServer((req, res) => {
    void (async () => {
      if (closed) {
        res.writeHead(503, { "content-type": "text/plain" })
        res.end("Sandbox proxy closed")
        return
      }
      const target = parseRequestTarget(req)
      if (!target) {
        res.writeHead(400, { "content-type": "text/plain" })
        res.end("Invalid proxy request target")
        return
      }
      const verdict = await checkDomain(target.hostname, target.port)
      if (!verdict.allowed) {
        res.writeHead(403, {
          "content-type": "text/plain",
          "x-omnixa-sandbox-denied": "1",
        })
        res.end(`Blocked by Omnixa sandbox: ${verdict.reason}`)
        return
      }
      const upstream = http.request(
        {
          host: target.hostname,
          port: target.port,
          method: req.method,
          path: target.path,
          headers: stripHopByHop(req.headers),
        },
        (upstreamRes) => {
          res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers)
          upstreamRes.pipe(res)
        },
      )
      upstream.on("error", (error) => {
        if (!res.headersSent) {
          res.writeHead(502, { "content-type": "text/plain" })
          res.end(`Sandbox proxy upstream error: ${error.message}`)
          return
        }
        res.destroy(error)
      })
      req.pipe(upstream)
    })()
  })

  server.on("connection", (socket) => {
    sockets.add(socket)
    socket.on("close", () => sockets.delete(socket))
  })

  server.on("connect", (req, clientSocket, head) => {
    sockets.add(clientSocket)
    clientSocket.on("close", () => sockets.delete(clientSocket))
    void (async () => {
      if (closed) {
        clientSocket.end("HTTP/1.1 503 Service Unavailable\r\n\r\n")
        return
      }
      const target = parseAuthority(req.url ?? "", 443)
      if (!target) {
        clientSocket.end("HTTP/1.1 400 Bad Request\r\n\r\n")
        return
      }
      const verdict = await checkDomain(target.hostname, target.port)
      if (!verdict.allowed) {
        clientSocket.end(`HTTP/1.1 403 Forbidden\r\nX-Omnixa-Sandbox-Denied: 1\r\n\r\n${verdict.reason}`)
        clientSocket.destroy()
        return
      }
      const upstream = net.connect(target.port, target.hostname, () => {
        clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n")
        if (head.length > 0) upstream.write(head)
        upstream.pipe(clientSocket)
        clientSocket.pipe(upstream)
      })
      sockets.add(upstream)
      upstream.on("close", () => sockets.delete(upstream))
      upstream.on("error", () => {
        clientSocket.end("HTTP/1.1 502 Bad Gateway\r\n\r\n")
        clientSocket.destroy()
      })
      clientSocket.on("error", () => upstream.destroy())
    })()
  })

  if (input.transport === "unix") {
    // Keep socket path short (< 108 bytes Linux sun_path limit).
    const tag = crypto
      .createHash("sha256")
      .update(`${input.executionID}:${crypto.randomUUID()}`)
      .digest("hex")
      .slice(0, 16)
    const socketPath = path.join(os.tmpdir(), `ox-sbx-${tag}.sock`)
    await fs.rm(socketPath, { force: true }).catch(() => undefined)
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject)
      server.listen(socketPath, () => {
        server.off("error", reject)
        resolve()
      })
    })
    await fs.chmod(socketPath, 0o600).catch(() => undefined)

    return {
      executionID: input.executionID,
      socketPath,
      violations: () => [...recorded],
      dispose: async () => {
        if (closed) return
        closed = true
        for (const socket of sockets) socket.destroy()
        sockets.clear()
        await new Promise<void>((resolve) => server.close(() => resolve()))
        await fs.rm(socketPath, { force: true }).catch(() => undefined)
      },
    }
  }

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject)
      resolve()
    })
  })
  const address = server.address()
  const port = typeof address === "object" && address ? address.port : undefined

  return {
    executionID: input.executionID,
    port,
    violations: () => [...recorded],
    dispose: async () => {
      if (closed) return
      closed = true
      for (const socket of sockets) socket.destroy()
      sockets.clear()
      await new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}

export const SANDBOX_PROXY_SOCKET_PATH = "/run/omnixa-proxy/proxy.sock"

/**
 * Self-contained in-sandbox TCP loopback <-> Unix Domain Socket bridge executed via Bun/Node.
 * Runs inside Linux `--unshare-net` namespaces so standard HTTP_PROXY/HTTPS_PROXY clients reach
 * the host per-execution proxy over the single bind-mounted Unix socket, with zero socat dependency.
 */
export const IN_SANDBOX_BRIDGE_SCRIPT = [
  'const net = require("node:net");',
  'const cp = require("node:child_process");',
  "const sockPath = process.env.OMNIXA_SANDBOX_PROXY_SOCK;",
  "const rawCmd = process.env.OMNIXA_SANDBOX_BRIDGE_CMD;",
  "const cmd = rawCmd ? JSON.parse(rawCmd) : [];",
  "if (!sockPath || !Array.isArray(cmd) || cmd.length === 0) process.exit(125);",
  "const server = net.createServer((client) => {",
  "  const upstream = net.connect(sockPath);",
  "  client.pipe(upstream);",
  "  upstream.pipe(client);",
  '  client.on("error", () => upstream.destroy());',
  '  upstream.on("error", () => client.destroy());',
  "});",
  'server.listen(0, "127.0.0.1", () => {',
  "  const addr = server.address();",
  '  const proxyUrl = "http://127.0.0.1:" + addr.port;',
  "  const env = Object.assign({}, process.env, {",
  "    HTTP_PROXY: proxyUrl, HTTPS_PROXY: proxyUrl, ALL_PROXY: proxyUrl,",
  "    http_proxy: proxyUrl, https_proxy: proxyUrl, all_proxy: proxyUrl,",
  "  });",
  "  delete env.OMNIXA_SANDBOX_PROXY_SOCK;",
  "  delete env.OMNIXA_SANDBOX_BRIDGE_CMD;",
  '  const child = cp.spawn(cmd[0], cmd.slice(1), { stdio: "inherit", env });',
  "  const forward = (sig) => { try { child.kill(sig); } catch {} };",
  '  process.on("SIGINT", () => forward("SIGINT"));',
  '  process.on("SIGTERM", () => forward("SIGTERM"));',
  '  child.on("exit", (code, signal) => {',
  "    server.close();",
  "    if (signal) process.kill(process.pid, signal);",
  "    process.exit(code ?? 1);",
  "  });",
  '  child.on("error", (err) => {',
  "    server.close();",
  '    process.stderr.write(String(err) + "\\n");',
  "    process.exit(127);",
  "  });",
  "});",
].join("\n")
