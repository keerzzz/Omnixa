import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { readdir, readFile } from "node:fs/promises"
import { relative, resolve, sep } from "node:path"
import type { OpenApi } from "effect/http-api"
import { escape } from "effect/RegExp"
import { groupBy } from "remeda"
import { VitePWA } from "vite-plugin-pwa"

// The Office previews' engines and fonts (about 52 MB) load only when an Office file opens, so they stay out of the
// precache. The app's own fonts have no hyphenated name, such as `assets/Inter.ttf`.
const officeAsset =
  /(?:^|\/)(?:(?:docx_\w+|ooxml_opc|pptx_wasm|xlsx_wasm)_bg-[\w-]+\.wasm|residentEngineWorker-[\w-]+\.js|(?:Carlito|Caladea|LiberationSans|LiberationSerif|LiberationMono|NotoSansArabic|NotoNaskhArabic|NotoSansHebrew|Gelasio|ComicRelief|Inter|Roboto|SourceSans3|DMSans|DMSerifDisplay|OpenSans|Montserrat|Poppins|Oswald|Heebo)-[\w-]+\.ttf)$/

/** Whether a built file loads on demand instead of being precached. */
export function onDemandAsset(path: string) {
  return officeAsset.test(path)
}

export function serviceWorker(directory: string) {
  // Like the CLI web UI, reserve every endpoint even when the protocol defines no GET.
  const api: OpenApi.OpenAPISpec = JSON.parse(
    readFileSync(new URL("../protocol/openapi.json", import.meta.url), "utf8"),
  )

  const routes = Object.keys(api.paths).flatMap((path) =>
    path === "/api" || path.startsWith("/api/") ? [] : [path.slice(1).split("/").map(routeSegment)],
  )

  return VitePWA({
    strategies: "generateSW",
    registerType: "prompt",
    injectRegister: false,
    manifest: false,
    integration: {
      async beforeBuildServiceWorker(options) {
        // Pairing links must reach the server so it can set the session cookie.
        const prefixes = /^\/(?:api|auth|_assets|icons)\//
        // The CLI ships all non-map files, including _headers. The worker itself is written after this hook.
        const exact = new Set(["/api", "/openapi.json", `/${options.filename}`])
        const entries = await readdir(directory, { recursive: true, withFileTypes: true })
        entries.forEach((entry) => {
          if (entry.isDirectory() || entry.name.endsWith(".map")) return
          const path = "/" + relative(directory, resolve(entry.parentPath, entry.name)).replaceAll(sep, "/")

          if (path !== "/index.html" && !prefixes.test(path)) exact.add(path)
        })

        // Workbox tests pathname + search. Only protocol routes use FindMyWay normalization.
        options.workbox.navigateFallbackDenylist = [
          prefixes,
          new RegExp(`^(?:${[...exact].sort().map(escape).join("|")})(?:\\?|$)`),
          ...routePatterns(routes).map((route) => new RegExp(`^${route}/*(?:[;?]|$)`, "i")),
        ]
      },
    },
    workbox: {
      // Workbox runs after Sentry's upload and cleanup, so do not publish an unuploaded map.
      sourcemap: false,
      globDirectory: directory,
      clientsClaim: false,
      // Keep each open tab on its complete build until all old clients close.
      skipWaiting: false,
      inlineWorkboxRuntime: true,
      navigateFallback: "/index.html",
      // Include lazy chunks and non-JS dependencies, not just the startup bundle.
      globPatterns: ["**/*"],
      globIgnores: ["**/*.map", "_headers", "_redirects"],
      maximumFileSizeToCacheInBytes: Number.MAX_SAFE_INTEGER,
      manifestTransforms: [
        async (entries) => ({
          manifest: await Promise.all(
            entries
              .filter((entry) => !onDemandAsset(entry.url))
              .map(async (entry) => ({
                ...entry,
                // A revision labels a cache entry; integrity rejects mixed deployments
                // and HTML fallback responses instead of installing a broken build.
                integrity: `sha256-${createHash("sha256")
                  .update(await readFile(resolve(directory, entry.url)))
                  .digest("base64")}`,
              })),
          ),
          warnings: [],
        }),
      ],
    },
  })
}

// Share common prefixes and emit one anchored expression per top-level segment.
function routePatterns(paths: string[][]): string[] {
  // A path can end here and still have children. Remeda drops undefined keys.
  const groups = groupBy(paths, (path) => path.at(0) ?? "")

  return Object.entries(groups).map(([segment, group]) => {
    if (!segment) return ""

    const rest = routePatterns(group.map((path) => path.slice(1)))
    const suffix = rest.length === 1 ? rest[0] : `(?:${rest.join("|")})`

    return `/+${segment}${suffix}`
  })
}

function routeSegment(segment: string) {
  // FindMyWay limits decoded parameters to 100 UTF-16 units. Count four-byte UTF-8 as two byte pairs.
  if (/^\{[^{}]+\}$/.test(segment))
    return /(?:[^/?;%]|%[0-7][\da-f]|%[89a-df][\da-f]%[89ab][\da-f]|%e[\da-f](?:%[89ab][\da-f]){2}){1,100}/.source

  // Protocol literals are ASCII. Match them before and after percent encoding, in either case.
  return Array.from(segment, (char) => {
    const lower = char.toLowerCase().charCodeAt(0).toString(16)
    const upper = char.toUpperCase().charCodeAt(0).toString(16)
    const encoded = lower === upper ? `%${lower}` : `%${lower}|%${upper}`

    return `(?:${escape(char)}|${encoded})`
  }).join("")
}
