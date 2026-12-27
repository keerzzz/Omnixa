import { sentryVitePlugin } from "@sentry/vite-plugin"
import { fileURLToPath } from "node:url"
import { defineConfig } from "vite"
import desktopPlugin, { channel } from "./vite.js"
import { dataAssets } from "./vite.assets.ts"
import { icons } from "./vite.icons.ts"
import { serviceWorker } from "./vite.pwa.ts"

const sentry =
  process.env.SENTRY_AUTH_TOKEN && process.env.SENTRY_ORG && process.env.SENTRY_PROJECT
    ? sentryVitePlugin({
        authToken: process.env.SENTRY_AUTH_TOKEN,
        org: process.env.SENTRY_ORG,
        project: process.env.SENTRY_PROJECT,
        telemetry: false,
        release: {
          name: process.env.SENTRY_RELEASE ?? process.env.VITE_SENTRY_RELEASE,
        },
        sourcemaps: {
          assets: "./dist/**",
          filesToDeleteAfterUpload: "./dist/**/*.map",
        },
      })
    : false

export default defineConfig({
  worker: { plugins: () => [dataAssets()] },
  plugins: [desktopPlugin, icons(channel), serviceWorker(fileURLToPath(new URL("./dist", import.meta.url))), sentry],
  server: {
    host: "0.0.0.0",
    allowedHosts: true,
    port: 3000,
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [
            { name: "parser-engine", test: /\?langium$/ },
            // Keep Effect's synchronous initializers with their dependencies. Arbitrary size
            // cuts can call into a chunk before its bindings have been initialized.
            {
              name: "effect-runtime",
              priority: 20,
              test: /\/effect\/dist\/Effect\.js$/,
              includeDependenciesRecursively: true,
            },
            {
              name: "effect-schema",
              priority: 10,
              test: /\/effect\/dist\/Schema\.js$/,
              includeDependenciesRecursively: true,
            },
            { name: "drag", test: /\/@dnd-kit\// },
            { name: "home", test: /\/app\/src\/home\//, tags: ["$initial"] },
            {
              name: "extensions",
              test: /\/gui-extensions\/src\/(?:session-management|terminal|microsoft-office)\//,
              tags: ["$initial"],
            },
          ],
        },
      },
      input:
        process.env.VITE_OMNIXA_TEST_FIXTURES === "1"
          ? ["index.html", "e2e/utils/settings-wsl.html", "e2e/utils/app-direction.html", "e2e/utils/windows-menu.html"]
          : undefined,
    },
    assetsDir: "_assets",
    target: "esnext",
    sourcemap: true,
  },
})
