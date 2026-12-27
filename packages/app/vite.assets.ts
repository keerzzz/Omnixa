import { basename } from "node:path"
import MagicString from "magic-string"
import { parseAst, type Rolldown } from "vite"

// Shiki ships inline binary and grammar data in both the main graph and its worker.
// Let the browser cache identical data once and keep the modules lazy.
export function dataAssets(): Rolldown.Plugin {
  const engine = new Map<string, string>()

  return {
    name: "omnixa:data-assets",
    resolveId: {
      filter: { id: /\?langium$/ },
      handler(id) {
        if (engine.has(id)) return id

        return undefined
      },
    },
    load: {
      filter: { id: /\?langium$/ },
      handler(id) {
        return engine.get(id)
      },
    },
    transform: {
      filter: {
        id: /\/(?:@mermaid-js\/parser\/dist\/chunks\/mermaid-parser\.core\/chunk-[\w-]+\.mjs|ghostty-web\/dist\/ghostty-web\.js|@shikijs\/(?:engine-oniguruma\/dist\/wasm-inlined|langs\/dist\/(?:cpp|cpp-macro|emacs-lisp))\.mjs)$/,
      },
      handler(source, id) {
        if (id.includes("/@mermaid-js/parser/")) {
          // The distributed parser bundles Langium and all generated diagrams into one module.
          // Keep the static linkage and derive the imported bindings from this exact bundle.
          const boundary = source.indexOf("// src/language/generated/ast.ts")

          if (boundary < 0) return undefined
          const runtime = source.slice(0, boundary)
          const tokens = new Set(source.slice(boundary).match(/[\w$]+/g))

          const names = parseAst(runtime)
            .body.flatMap((node) => {
              if (node.type === "VariableDeclaration")
                return node.declarations.flatMap((d) => (d.id.type === "Identifier" ? [d.id.name] : []))

              if (node.type === "FunctionDeclaration" || node.type === "ClassDeclaration")
                return node.id ? [node.id.name] : []

              return []
            })
            .filter((name) => tokens.has(name))
            .join(",")

          const virtual = id + "?langium"
          engine.set(virtual, runtime + "\nexport {" + names + "}")

          const diagrams = new MagicString(source)
            .remove(0, boundary)
            .prepend("import {" + names + "} from " + JSON.stringify(virtual) + "\n")

          return { code: diagrams.toString(), map: diagrams.generateMap({ hires: "boundary", source: id }) }
        }

        const ghostty = id.endsWith("/ghostty-web.js")
        const onig = id.endsWith("/wasm-inlined.mjs")

        const data = ghostty
          ? /"data:application\/wasm;base64,([A-Za-z0-9+/=]+)"/.exec(source)
          : onig
            ? /Uint8Array\.from\(atob\("([A-Za-z0-9+/=]+)"\), c => c\.charCodeAt\(0\)\)/.exec(source)
            : /JSON\.parse\((".*")\)/.exec(source)

        if (!data) {
          this.error("Unrecognized embedded asset in " + id)

          return undefined
        }

        const code = new MagicString(source)

        const asset = this.emitFile({
          type: "asset",
          name: ghostty ? "ghostty-vt.wasm" : onig ? "onig.wasm" : basename(id, ".mjs") + ".json",
          source: ghostty || onig ? Buffer.from(data[1], "base64") : JSON.parse(data[1]),
        })

        const url = "import.meta.ROLLUP_FILE_URL_" + asset

        const value = ghostty
          ? url
          : onig
            ? "new Uint8Array(await (await fetch(" + url + ")).arrayBuffer())"
            : "await (await fetch(" + url + ")).json()"

        code.overwrite(data.index, data.index + data[0].length, value)

        return { code: code.toString(), map: code.generateMap({ hires: "boundary", source: id }) }
      },
    },
  }
}
