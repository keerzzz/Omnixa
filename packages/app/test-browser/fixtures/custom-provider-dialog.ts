import { afterEach, describe, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { ProviderDefinitionSaveInput } from "@omnixa/client/promise"
import { createComponent } from "solid-js"
import { render } from "solid-js/web"

// Bun compiles test JSX with the React runtime; compile the production Solid TSX with the App's Solid presets.
const require = createRequire(import.meta.url)
const solid = createRequire(require.resolve("vite-plugin-solid"))
const { transformSync } = solid("@babel/core")

Bun.plugin({
  name: "custom-provider-dialog-solid",
  setup(build) {
    build.onLoad({ filter: /[\\/](?:ui|app)[\\/]src[\\/].*\.tsx$/ }, async (args) => ({
      contents: transformSync(await Bun.file(args.path).text(), {
        filename: args.path,
        presets: [solid.resolve("babel-preset-solid"), solid.resolve("@babel/preset-typescript")],
      }).code,
      loader: "js",
    }))
  },
})

const target = {
  scope: "global" as const,
  path: "/tmp/omnixa.jsonc",
  digest: "digest-1",
  preferred: true,
  writable: true,
}

const inventory = (count: number) => ({
  identity: { providerID: "relay", type: "list" as const, connection: undefined },
  complete: true,
  digest: "inventory-1",
  observedAt: 1,
  models: Array.from({ length: count }, (_, index) => ({ id: "model-" + (index + 1), metadata: {} })),
})

const candidates = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    id: "model-" + (index + 1),
    metadata: {},
    managedRefs: [],
    membership: "absent" as const,
  }))

const fixture = {
  definitions: { targets: [target], definitions: [] as unknown[] },
  discovery: undefined as unknown,
  preview: undefined as unknown,
  previewCalls: [] as unknown[],
  probeResult: { ok: true, latencyMs: 12, httpStatus: 200 } as Record<string, unknown>,
  probeCalls: [] as unknown[],
  saves: [] as ProviderDefinitionSaveInput[],
  saveResult: undefined as unknown,
  syncCalls: 0,
}

const data = {
  location: {
    syncInfo: async () => {},
    default: () => ({ directory: "/tmp/work" }),
    integration: { list: () => [], sync: async () => {}, invalidate: () => {} },
    provider: {
      list: () => [],
      sync: async () => {},
      invalidate: () => {},
      definition: {
        list: () => fixture.definitions,
        sync: async () => {
          fixture.syncCalls++
        },
        invalidate: () => {},
      },
      discovery: {
        get: () => fixture.discovery,
        sync: async () => {},
        invalidate: () => {},
      },
    },
    model: { list: () => [], sync: async () => {}, invalidate: () => {} },
  },
}

const global = {
  models: { ready: Promise.resolve(), store: { user: [] as unknown[] }, show: () => {} },
}

const sdk = {
  api: {
    provider: {
      definition: {
        probe: async (input: unknown) => {
          fixture.probeCalls.push(input)
          return { data: fixture.probeResult, location: { directory: "/tmp/work" } }
        },
        save: async (input: ProviderDefinitionSaveInput) => {
          fixture.saves.push(input)
          return { data: fixture.saveResult, location: { directory: "/tmp/work" } }
        },
      },
      discovery: {
        preview: async (input: unknown) => {
          fixture.previewCalls.push(input)
          return { data: fixture.preview, location: { directory: "/tmp/work" } }
        },
        refresh: async () => ({}),
      },
    },
  },
  connection: { status: () => "connected" },
}

mock.module("@/runtime/server/current", () => ({ useData: () => data }))
mock.module("@/runtime/server/client", () => ({ useServerSDK: () => sdk }))
mock.module("@/runtime/server/runtime", () => ({ useGlobal: () => global }))
mock.module("@/providers/catalog/integrations", () => ({
  useIntegrations: () => ({ list: () => [], ready: () => true }),
}))
mock.module("@/shell/notifications/toast", () => ({ showToast: () => {} }))

const { PlatformProvider } = await import("@/runtime/platform/platform")
const { LanguageProvider, UiI18nBridge } = await import("@/runtime/i18n/language")
const { DialogProvider } = await import("@omnixa/ui/context/dialog")
const { CustomProviderForm } = await import("@/providers/credentials/dialog")

const cleanups: Array<() => void> = []

afterEach(() => {
  cleanups
    .splice(0)
    .reverse()
    .forEach((dispose) => dispose())
  fixture.definitions = { targets: [target], definitions: [] }
  fixture.discovery = undefined
  fixture.preview = undefined
  fixture.previewCalls = []
  fixture.probeCalls = []
  fixture.saves = []
  fixture.saveResult = undefined
  fixture.probeResult = { ok: true, latencyMs: 12, httpStatus: 200 }
  document.body.innerHTML = ""
})

const platform = {
  platform: "web" as const,
  openExternal() {},
  restart: async () => {},
  notify: async () => {},
}

function mount(props: Record<string, unknown> = {}) {
  const host = document.createElement("div")
  document.body.append(host)
  const dispose = render(
    () =>
      createComponent(PlatformProvider, {
        value: platform,
        get children() {
          return createComponent(LanguageProvider, {
            locale: "en",
            get children() {
              return createComponent(UiI18nBridge, {
                get children() {
                  return createComponent(DialogProvider, {
                    get children() {
                      return createComponent(CustomProviderForm, props)
                    },
                  })
                },
              })
            },
          })
        },
      }),
    host,
  )
  cleanups.push(() => {
    dispose()
    host.remove()
  })
  return host
}

const flush = async () => {
  for (let index = 0; index < 6; index++) await new Promise((resolve) => setTimeout(resolve, 0))
}

const byText = (root: ParentNode, selector: string, text: string | RegExp) =>
  [...root.querySelectorAll<HTMLElement>(selector)].find((element) =>
    typeof text === "string" ? element.textContent?.trim() === text : text.test(element.textContent ?? ""),
  )

const inputByLabel = (root: ParentNode, text: string) => {
  const label = byText(root, "label", text)
  if (!label) return undefined
  const id = label.getAttribute("for")
  if (id) return root.querySelector<HTMLInputElement>("#" + CSS.escape(id)) ?? undefined
  return label.parentElement?.querySelector<HTMLInputElement>("input") ?? undefined
}

const setInput = (input: HTMLInputElement, value: string) => {
  input.value = value
  input.dispatchEvent(new Event("input", { bubbles: true }))
  input.dispatchEvent(new Event("change", { bubbles: true }))
}

describe("custom provider dialog", () => {
  test("new providers show the API key field immediately and expose the four protocol cards", async () => {
    const host = mount()
    await flush()
    expect(inputByLabel(host, "Base URL")).toBeDefined()
    expect(inputByLabel(host, "API key")).toBeDefined()
    const protocols = host.querySelector('[role="radiogroup"][aria-label="API protocol"]')
    expect(protocols).toBeDefined()
    const radios = [...protocols!.querySelectorAll('[role="radio"]')].map((node) => node.textContent ?? "")
    expect(radios).toHaveLength(4)
    expect(radios.join(" ")).toContain("Chat Completions")
    expect(radios.join(" ")).toContain("OpenAI Responses")
    expect(radios.join(" ")).toContain("Anthropic Messages")
    expect(radios.join(" ")).toContain("Google Gemini")
  })

  test("applying a URL suggestion switches to the inferred protocol", async () => {
    const host = mount()
    await flush()
    setInput(
      inputByLabel(host, "Base URL")!,
      "https://relay.example/v1beta/models/gemini-2.5-flash:streamGenerateContent",
    )
    await flush()
    const apply = byText(host, "button", "Use suggested URL and switch protocol")
    expect(apply).toBeDefined()
    apply!.click()
    await flush()
    const google = [...host.querySelectorAll('[role="radio"]')].find((node) =>
      node.textContent?.includes("Google Gemini"),
    )
    expect(google?.getAttribute("aria-checked")).toBe("true")
  })

  test("fetches up to ten models into the draft automatically and opens the pool above ten", async () => {
    fixture.preview = {
      status: { providerID: "relay", phase: "ready", cachePersisted: true, generation: 1 },
      inventory: inventory(4),
      candidates: candidates(4),
      managed: [],
    }
    const host = mount()
    await flush()
    setInput(inputByLabel(host, "Base URL")!, "https://relay.example/v1")
    await flush()
    byText(host, "button", "Fetch models")!.click()
    await flush()
    const ids = [...host.querySelectorAll("input")]
      .filter((input) => input.value.startsWith("model-"))
      .map((input) => input.value)
    expect(ids).toContain("model-1")
    expect(ids).toContain("model-4")
    expect(ids).not.toContain("model-5")

    fixture.preview = {
      status: { providerID: "relay", phase: "ready", cachePersisted: true, generation: 2 },
      inventory: inventory(12),
      candidates: candidates(12),
      managed: [],
    }
    byText(host, "button", "Refresh model list")!.click()
    await flush()
    expect(byText(host, "p", /12 models returned/)).toBeDefined()
    const checkboxes = host.querySelectorAll('[data-component="checkbox"] input')
    expect(checkboxes.length).toBeGreaterThan(0)
  })

  test("tests one model, shows the quota notice, and applies the 403 User-Agent fix", async () => {
    fixture.preview = {
      status: { providerID: "relay", phase: "ready", cachePersisted: true, generation: 1 },
      inventory: inventory(1),
      candidates: candidates(1),
      managed: [],
    }
    fixture.probeResult = {
      ok: false,
      latencyMs: 20,
      httpStatus: 403,
      errorKind: "forbidden",
      message: "Access forbidden",
    }
    const host = mount()
    await flush()
    setInput(inputByLabel(host, "Base URL")!, "https://relay.example/v1")
    await flush()
    byText(host, "button", "Fetch models")!.click()
    await flush()
    expect(byText(host, "p", /may consume a small amount of quota/)).toBeDefined()
    byText(host, "button", "Test connectivity")!.click()
    await flush()
    expect(fixture.probeCalls).toHaveLength(1)
    expect(fixture.probeCalls[0]).toMatchObject({ modelID: "model-1" })
    const fix = byText(host, "button", "Set User-Agent and test again")
    expect(fix).toBeDefined()
    fixture.probeResult = { ok: true, latencyMs: 15, httpStatus: 200 }
    fix!.click()
    await flush()
    expect(fixture.probeCalls).toHaveLength(2)
    expect(byText(host, "span", "Connected")).toBeDefined()
    expect(host.textContent ?? "").not.toContain("Connected ·")
    const second = fixture.probeCalls[1]
    expect(typeof second).toBe("object")
    expect(second).toMatchObject({
      definition: { type: "new", definition: { headers: { "User-Agent": "codex_cli_rs/0.162.1" } } },
    })
  })

  const legacyDefinition = () => ({
    targets: [target],
    definitions: [
      {
        providerID: "relay",
        source: { scope: "global", path: target.path },
        target,
        redactedPaths: [],
        inherited: [],
        connections: [],
        definition: {
          name: "Relay",
          package: "@omnixa/ai/providers/openai-compatible",
          settings: { baseURL: "https://relay.example/v1" },
          models: {
            chat: {
              name: "Chat",
              variants: [{ id: "low", settings: { reasoningEffort: "low" } }],
            },
          },
        },
      },
    ],
  })
  const legacySaveResult = () => ({
    providerID: "relay",
    submissionID: "sub-1",
    definition: { status: "saved", target },
    credential: { status: "kept" },
    catalog: { status: "ready" },
    addedModelIDs: [],
    info: {
      providerID: "relay",
      source: { scope: "global", path: target.path },
      target,
      redactedPaths: [],
      inherited: [],
      connections: [],
      definition: { name: "Relay", package: "@omnixa/ai/providers/openai-compatible", models: {} },
    },
  })

  test("protects legacy variants in preserve mode", async () => {
    fixture.definitions = legacyDefinition()
    fixture.saveResult = legacySaveResult()
    const host = mount({ providerID: "relay", targetPath: target.path })
    await flush()
    expect(byText(host, "span", "Keeps existing variant configuration (1)")).toBeDefined()
    byText(host, "button", "Save")!.click()
    await flush()
    expect(fixture.saves).toHaveLength(1)
    const preserve = fixture.saves[0]
    expect(preserve).toBeDefined()
    expect(JSON.stringify(preserve)).not.toContain("variants")
  })

  test("keeps the saved active credential when editing an existing provider", async () => {
    fixture.definitions = legacyDefinition()
    fixture.preview = {
      status: { providerID: "relay", phase: "ready", cachePersisted: true, generation: 1 },
      inventory: inventory(1),
      candidates: candidates(1),
      managed: [],
    }
    const host = mount({ providerID: "relay", targetPath: target.path })
    await flush()
    byText(host, "button", "Test connectivity")!.click()
    await flush()
    expect(fixture.probeCalls).toHaveLength(1)
    expect(fixture.probeCalls[0]).toMatchObject({ credential: { type: "active" } })

    setInput(inputByLabel(host, "Base URL")!, "https://relay.example/v2")
    await flush()
    byText(host, "button", "Fetch models")!.click()
    await flush()
    expect(fixture.previewCalls).toHaveLength(1)
    expect(fixture.previewCalls[0]).toMatchObject({ credential: { type: "active" } })
  })

  test("preserves non-editable or missing packages when saving an existing provider", async () => {
    for (const definition of [
      {
        name: "DeepSeek",
        package: "@omnixa/ai/providers/deepseek",
        settings: { baseURL: "https://api.deepseek.com/v1" },
        models: { chat: { name: "Chat" } },
      },
      {
        name: "Bare",
        models: { chat: { name: "Chat" } },
      },
    ]) {
      fixture.definitions = {
        targets: [target],
        definitions: [
          {
            providerID: "relay",
            source: { scope: "global", path: target.path },
            target,
            redactedPaths: [],
            inherited: [],
            connections: [],
            definition,
          },
        ],
      }
      fixture.saveResult = legacySaveResult()
      const host = mount({ providerID: "relay", targetPath: target.path })
      await flush()
      fixture.saves = []
      byText(host, "button", "Save")!.click()
      await flush()
      expect(fixture.saves).toHaveLength(1)
      expect(fixture.saves[0]?.patch.set).not.toHaveProperty("package")
      expect(host.textContent ?? "").not.toContain("Base URL is required")
      cleanups.pop()?.()
      document.body.innerHTML = ""
    }
  })

  test("only clears legacy variants on an explicit auto switch", async () => {
    fixture.definitions = legacyDefinition()
    fixture.saveResult = legacySaveResult()
    const host = mount({ providerID: "relay", targetPath: target.path })
    await flush()
    byText(host, "button", "Model overrides")!.click()
    await flush()
    const overrideDialog = document.body.querySelector('[role="dialog"]')
    expect(overrideDialog).toBeDefined()
    const thinking = [...overrideDialog!.querySelectorAll('[role="radiogroup"]')].find(
      (group) => group.getAttribute("aria-label") === "Thinking effort mode",
    )
    expect(thinking).toBeDefined()
    const auto = [...thinking!.querySelectorAll('[role="radio"]')].find((radio) => radio.textContent?.trim() === "Auto")
    expect(auto).toBeDefined()
    auto!.click()
    await flush()
    byText(overrideDialog!, "button", "Apply overrides")!.click()
    await flush()
    byText(host, "button", "Save")!.click()
    await flush()
    expect(fixture.saves).toHaveLength(1)
    const autoSwitch = fixture.saves[0]
    expect(autoSwitch).toBeDefined()
    expect(autoSwitch.patch?.unset).toEqual(
      expect.arrayContaining([
        ["models", "chat", "variants"],
        ["models", "chat", "variantsMode"],
      ]),
    )
  })
})
