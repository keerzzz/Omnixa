import { afterEach, describe, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import type { ProviderDefinitionSaveInput } from "@omnixa/client/promise"
import { ProviderDefinition } from "@omnixa/schema/provider-definition"
import { Schema } from "effect"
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
  identity: {
    providerID: "relay",
    listURL: "https://relay.example/v1/models",
    protocol: "openai" as const,
    auth: "none" as const,
    configurationDigest: "fixture",
  },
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
  probeResult: { ok: true, latencyMs: 12, httpStatus: 200 } as
    | Record<string, unknown>
    | Promise<Record<string, unknown>>,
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
    model: {
      list: () => [],
      sync: async () => {},
      invalidate: () => {},
      catalog: { get: () => [], sync: async () => {}, invalidate: () => {} },
    },
  },
}

const global = {
  models: { ready: Promise.resolve(), store: { user: [] as unknown[] }, show: () => {} },
}

const sdk = {
  scope: "local",
  api: {
    provider: {
      definition: {
        probe: async (input: unknown) => {
          fixture.probeCalls.push(input)
          return { data: await fixture.probeResult, location: { directory: "/tmp/work" } }
        },
        save: async (input: ProviderDefinitionSaveInput) => {
          fixture.saves.push(input)
          return { data: await fixture.saveResult, location: { directory: "/tmp/work" } }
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
  localStorage.clear()
})

const platform = {
  platform: "web" as const,
  openExternal() {},
  restart: async () => {},
  notify: async () => {},
}

function mount(props: Record<string, unknown> = {}, scope = "custom-provider-fixture-" + crypto.randomUUID()) {
  sdk.scope = scope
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
  test("a protocol change clears the revealed draft key and hides the next key", async () => {
    const host = mount()
    await flush()
    setInput(inputByLabel(host, "Base URL")!, "https://relay.example/v1")
    const key = inputByLabel(host, "API key")!
    setInput(key, "first-test-key")
    byText(host, "button", "Show key")!.click()
    expect(key.type).toBe("text")
    host.querySelector<HTMLInputElement>('input[type="radio"][value="responses"]')!.click()
    await flush()
    expect(key.value).toBe("")
    setInput(key, "second-test-key")
    expect(key.type).toBe("password")
    expect(fixture.previewCalls).toHaveLength(0)
    expect(fixture.probeCalls).toHaveLength(0)
    expect(fixture.saves).toHaveLength(0)
  })

  test("only resumes an interrupted new provider draft when requested and never restores its key", async () => {
    const scope = crypto.randomUUID()
    const host = mount({}, scope)
    await flush()
    setInput(inputByLabel(host, "Base URL")!, "https://relay.example/v1")
    setInput(inputByLabel(host, "API key")!, "fixture-key")
    byText(host, "button", "Add model")!.click()
    setInput(inputByLabel(host, "ID")!, "model-one")
    await flush()
    cleanups.pop()!()
    const fresh = mount({}, scope)
    await flush()
    expect(inputByLabel(fresh, "Base URL")?.value).toBe("")
    expect(inputByLabel(fresh, "ID")?.value).toBeUndefined()
    byText(fresh, "button", "Restore draft")!.click()
    await flush()
    expect(inputByLabel(fresh, "Base URL")?.value).toBe("https://relay.example/v1")
    expect(inputByLabel(fresh, "ID")?.value).toBe("model-one")
    expect(inputByLabel(fresh, "API key")?.value).toBe("")
    cleanups.pop()!()
    const discard = mount({}, scope)
    await flush()
    byText(discard, "button", "Discard draft")!.click()
    await flush()
    cleanups.pop()!()
    const empty = mount({}, scope)
    await flush()
    expect(empty.textContent).not.toContain("Restore draft")
    expect(inputByLabel(empty, "Base URL")?.value).toBe("")
  })

  test("clears the new provider draft when readback confirms a lost save response", async () => {
    const scope = crypto.randomUUID()
    const response = Promise.withResolvers<never>()
    fixture.saveResult = response.promise
    const host = mount({}, scope)
    await flush()
    setInput(inputByLabel(host, "Base URL")!, "https://relay.example/v1")
    setInput(inputByLabel(host, "API key")!, "fixture-key")
    byText(host, "button", "Add model")!.click()
    setInput(inputByLabel(host, "ID")!, "model-one")
    byText(host, "button", "Save")!.click()
    await flush()
    const request = fixture.saves[0]
    const info = legacySaveResult().info
    fixture.definitions.definitions = [
      {
        ...info,
        providerID: request.providerID,
        definition: {
          ...info.definition,
          adoption: { phase: "ready", submissionID: request.submissionID, addedModelIDs: ["model-one"] },
        },
      },
    ]
    response.reject(new Error("Response lost"))
    await flush()
    byText(host, "button", "Check saved result")!.click()
    await flush()
    expect(host.textContent).toContain("The saved result was confirmed.")
    expect(fixture.saves).toHaveLength(1)
    cleanups.pop()!()
    const fresh = mount({}, scope)
    await flush()
    expect(inputByLabel(fresh, "Base URL")?.value).toBe("")
    expect(inputByLabel(fresh, "ID")?.value).toBeUndefined()
    expect(fresh.textContent).not.toContain("Restore draft")
  })

  test("adding a manual model immediately focuses its ID", async () => {
    const host = mount()
    await flush()
    expect(byText(host, "button", "Save")!.hasAttribute("disabled")).toBe(true)
    byText(host, "button", "Add model")!.click()
    await flush()
    const ids = [...host.querySelectorAll<HTMLInputElement>("input")].filter(
      (input) => input.placeholder === "model-id",
    )
    expect(ids).toHaveLength(1)
    expect(document.activeElement).toBe(ids[0])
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
    expect(host.querySelector<HTMLInputElement>('input[type="radio"]:checked')?.value).toBe("google")
  })

  test("discovery keeps small and large lists as candidates until selected models are explicitly added", async () => {
    fixture.preview = {
      status: {
        providerID: "relay",
        identity: inventory(1).identity,
        phase: "ready",
        cachePersisted: true,
        generation: 1,
      },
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
    const ids = () =>
      [...host.querySelectorAll("input")]
        .filter((input) => input.value.startsWith("model-"))
        .map((input) => input.value)
    expect(ids()).toEqual([])
    const checkbox = host.querySelector<HTMLInputElement>('[data-component="checkbox"] input')
    expect(checkbox).not.toBeNull()
    checkbox!.click()
    await flush()
    expect(ids()).toEqual([])
    const add = byText(host, "button", "Add 1 selected model")
    expect(add).toBeDefined()
    add!.click()
    await flush()
    expect(ids()).toEqual(["model-1"])
    expect(host.querySelectorAll('[data-component="checkbox"] input')).toHaveLength(0)
    expect(host.textContent).toContain("1 model added")
    byText(host, "button", "Show discovered models")!.click()
    await flush()
    expect(host.querySelectorAll('[data-component="checkbox"] input')).toHaveLength(4)
    expect(fixture.previewCalls).toHaveLength(1)
    expect(host.textContent).not.toContain("Add 0 selected models")
    setInput(inputByLabel(host, "Name")!, "My model name")

    fixture.preview = {
      status: {
        providerID: "relay",
        identity: inventory(1).identity,
        phase: "ready",
        cachePersisted: true,
        generation: 2,
      },
      inventory: inventory(12),
      candidates: candidates(12),
      managed: [],
    }
    byText(host, "button", "Refresh model list")!.click()
    await flush()
    expect(byText(host, "p", /12 models returned/)).toBeDefined()
    const checkboxes = host.querySelectorAll('[data-component="checkbox"] input')
    expect(checkboxes).toHaveLength(12)
    expect(ids()).toEqual(["model-1"])
    expect(inputByLabel(host, "Name")?.value).toBe("My model name")
  })

  test("a protocol change keeps selected IDs for a fresh list without carrying over capabilities", async () => {
    const list = inventory(2)
    fixture.preview = {
      status: { providerID: "relay", identity: list.identity, phase: "ready", cachePersisted: true, generation: 1 },
      inventory: list,
      candidates: candidates(2),
      managed: [],
    }
    const host = mount()
    await flush()
    setInput(inputByLabel(host, "Base URL")!, "https://relay.example/v1")
    setInput(inputByLabel(host, "API key")!, "first-test-key")
    byText(host, "button", "Fetch models")!.click()
    await flush()
    byText(host, "button", "Select 2 filtered models")!.click()
    host.querySelector<HTMLInputElement>('input[type="radio"][value="responses"]')!.click()
    await flush()
    expect(inputByLabel(host, "API key")?.value).toBe("")
    expect(host.textContent).not.toContain("Add 2 selected models")
    expect(fixture.previewCalls).toHaveLength(1)
    setInput(inputByLabel(host, "API key")!, "second-test-key")
    confirmDestination(host)
    fixture.preview = {
      status: { providerID: "relay", identity: list.identity, phase: "ready", cachePersisted: true, generation: 2 },
      inventory: inventory(1),
      candidates: candidates(1),
      managed: [],
    }
    byText(host, "button", "Fetch models")!.click()
    await flush()
    expect(host.textContent).toContain("Add 1 selected model")
    expect(inputByLabel(host, "ID")?.value).toBeUndefined()
    byText(host, "button", "Add 1 selected model")!.click()
    expect(inputByLabel(host, "ID")?.value).toBe("model-1")
    expect(fixture.saves).toHaveLength(0)
  })

  test.each([1, 10, 11, 100])("selecting the last of %s candidates still needs an explicit add", async (count) => {
    const list = inventory(count)
    fixture.preview = {
      status: { providerID: "relay", identity: list.identity, phase: "ready", cachePersisted: true, generation: 1 },
      inventory: list,
      candidates: candidates(count),
      managed: [],
    }
    const host = mount()
    await flush()
    setInput(inputByLabel(host, "Base URL")!, "https://relay.example/v1")
    byText(host, "button", "Fetch models")!.click()
    await flush()
    expect(inputByLabel(host, "ID")?.value).toBeUndefined()
    expect(byText(host, "button", new RegExp("^Select " + count + " filtered model"))).toBeDefined()
    setInput(inputByLabel(host, "Search discovered models")!, "model-" + count)
    await flush()
    byText(host, "button", "Select 1 filtered model")!.click()
    await flush()
    expect(inputByLabel(host, "ID")?.value).toBeUndefined()
    byText(host, "button", "Add 1 selected model")!.click()
    await flush()
    expect(inputByLabel(host, "ID")?.value).toBe("model-" + count)
    expect(fixture.saves).toEqual([])
  })

  test("a discovery timeout and an empty retry preserve manual model IDs", async () => {
    const list = inventory(0)
    const status = { providerID: "relay", identity: list.identity, cachePersisted: false, generation: 1 }
    fixture.preview = {
      status: { ...status, phase: "failed", error: { kind: "timeout", message: "The request timed out" } },
      candidates: [],
      managed: [],
    }
    const host = mount()
    await flush()
    setInput(inputByLabel(host, "Base URL")!, "https://relay.example/v1")
    byText(host, "button", "Fetch models")!.click()
    await flush()
    expect(host.textContent).toContain("The request timed out")
    byText(host, "button", "Add manually")!.click()
    setInput(inputByLabel(host, "Model IDs")!, "relay/chat")
    byText(host, "button", "Add models")!.click()
    await flush()
    fixture.preview = {
      status: { ...status, phase: "ready", generation: 2 },
      inventory: list,
      candidates: [],
      managed: [],
    }
    byText(host, "button", "Fetch models")!.click()
    await flush()
    expect(host.textContent).toContain("This connection returned no models")
    expect(inputByLabel(host, "ID")?.value).toBe("relay/chat")
    expect(fixture.previewCalls).toHaveLength(2)
    expect(fixture.saves).toEqual([])
  })

  test("tests one model, shows the quota notice, and applies the 403 User-Agent fix", async () => {
    fixture.preview = {
      status: {
        providerID: "relay",
        identity: inventory(1).identity,
        phase: "ready",
        cachePersisted: true,
        generation: 1,
      },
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
    host.querySelector<HTMLInputElement>('[data-component="checkbox"] input')!.click()
    await flush()
    byText(host, "button", "Add 1 selected model")!.click()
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

  test("changing the key or model clears the old connection test without testing again", async () => {
    const host = mount()
    await flush()
    setInput(inputByLabel(host, "Base URL")!, "https://relay.example/v1")
    setInput(inputByLabel(host, "API key")!, "test-only-first-key")
    byText(host, "button", "Add model")!.click()
    setInput(inputByLabel(host, "ID")!, "chat")
    byText(host, "button", "Test connectivity")!.click()
    await flush()
    expect(byText(host, "span", "Connected")).toBeDefined()
    setInput(inputByLabel(host, "API key")!, "test-only-second-key")
    await flush()
    expect(byText(host, "span", "Connected")?.textContent).toBeUndefined()
    byText(host, "button", "Test connectivity")!.click()
    await flush()
    expect(byText(host, "span", "Connected")).toBeDefined()
    setInput(inputByLabel(host, "ID")!, "another-model")
    await flush()
    expect(byText(host, "span", "Connected")?.textContent).toBeUndefined()
    expect(fixture.probeCalls).toHaveLength(2)
  })

  test("a delayed connection test cannot overwrite the result for a different key", async () => {
    const first = Promise.withResolvers<Record<string, unknown>>()
    fixture.probeResult = first.promise
    const host = mount()
    await flush()
    setInput(inputByLabel(host, "Base URL")!, "https://relay.example/v1")
    setInput(inputByLabel(host, "API key")!, "test-only-first-key")
    byText(host, "button", "Add model")!.click()
    setInput(inputByLabel(host, "ID")!, "chat")
    byText(host, "button", "Test connectivity")!.click()
    await flush()
    expect(fixture.probeCalls).toHaveLength(1)
    setInput(inputByLabel(host, "API key")!, "test-only-second-key")
    await flush()
    fixture.probeResult = { ok: false, latencyMs: 8, httpStatus: 401, message: "Second key rejected" }
    byText(host, "button", "Test connectivity")?.click()
    await flush()
    first.resolve({ ok: true, latencyMs: 42, httpStatus: 200 })
    await flush()
    expect(byText(host, "span", "Connected")?.textContent).toBeUndefined()
    expect(host.textContent).toContain("Second key rejected")
    expect(fixture.probeCalls).toHaveLength(2)
    expect(fixture.probeCalls[1]).toMatchObject({ credential: { type: "key", key: "test-only-second-key" } })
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

  test.each(["Base URL", "Custom model list URL (optional)"])(
    "editing %s clears an unsaved key and keeps the model draft",
    async (field) => {
      const host = mount()
      await flush()
      setInput(inputByLabel(host, "Base URL")!, "https://relay.example/v1")
      setInput(inputByLabel(host, "API key")!, "test-only-first-key")
      byText(host, "button", "Add model")!.click()
      setInput(inputByLabel(host, "ID")!, "chat")
      setInput(inputByLabel(host, field)!, "https://second.example/v1")
      await flush()
      expect(inputByLabel(host, "API key")?.value).toBe("")
      expect(inputByLabel(host, "ID")?.value).toBe("chat")
      expect(host.textContent).toContain("The API key was cleared")
      expect(fixture.previewCalls).toEqual([])
      expect(fixture.probeCalls).toEqual([])
      expect(fixture.saves).toEqual([])
    },
  )

  test("a tenant header change clears the key but preserves the tenant and the model", async () => {
    const host = mount()
    await flush()
    setInput(inputByLabel(host, "Base URL")!, "https://relay.example/v1")
    byText(host, "button", "Add model")!.click()
    setInput(inputByLabel(host, "ID")!, "chat")
    setInput(host.querySelector<HTMLInputElement>('input[placeholder="Header-Name"]')!, "OpenAI-Project")
    const value = host.querySelector<HTMLInputElement>('input[placeholder="value"]')!
    setInput(value, "project-one")
    setInput(inputByLabel(host, "API key")!, "test-only-first-key")
    setInput(value, "project-two")
    await flush()
    expect(inputByLabel(host, "API key")?.value).toBe("")
    expect(inputByLabel(host, "ID")?.value).toBe("chat")
    expect(value.value).toBe("project-two")
    expect(fixture.previewCalls).toEqual([])
  })

  const confirmDestination = (host: ParentNode) =>
    host.querySelector<HTMLInputElement>('[role="status"] [data-component="checkbox"] input')!.click()

  test.each(["keep", "replace", "rename", "remove"])(
    "adding a second key with a redacted tenant header: %s",
    async (change) => {
      const definitions = legacyDefinition()
      const first = { type: "credential", id: "relay-first", label: "Connection 1", method: "key", active: true }
      Object.assign(definitions.definitions[0], {
        redactedPaths: [["headers", "OpenAI-Project"]],
        connections: [first],
        activeConnection: first,
      })
      fixture.definitions = definitions
      fixture.saveResult = legacySaveResult()
      const host = mount({ providerID: "relay", targetPath: target.path, addConnection: true })
      await flush()
      const name = host.querySelector<HTMLInputElement>('input[placeholder="Header-Name"]')!
      const value = host.querySelector<HTMLInputElement>('input[placeholder="Saved value · leave blank to keep"]')!
      expect(name.value).toBe("OpenAI-Project")
      expect(value.value).toBe("")
      if (change === "remove") setInput(name, "")
      if (change === "rename") setInput(name, "OpenAI-Organization")
      if (change === "replace" || change === "rename") setInput(value, "project-two")
      setInput(inputByLabel(host, "API key")!, "test-only-second-key")
      await flush()
      const save = byText(host, "button", "Save")!
      expect(host.textContent?.includes("I trust the updated destination")).toBe(change !== "keep")
      if (change !== "keep") {
        save.click()
        await flush()
        expect(fixture.saves).toEqual([])
        confirmDestination(host)
      }
      save.click()
      await flush()
      expect(fixture.saves).toHaveLength(1)
      const request = fixture.saves[0]
      expect(request.credential).toMatchObject({ type: "create", label: "Connection 2", activate: false })
      if (change === "remove" || change === "rename") {
        expect(request.patch.unset).toContainEqual(["headers", "OpenAI-Project"])
        return
      }
      expect(request.patch.unset).not.toContainEqual(["headers", "OpenAI-Project"])
      expect(request.patch.set?.headers?.["OpenAI-Project"]).toBe(change === "replace" ? "project-two" : undefined)
    },
  )

  test("a changed destination needs fresh confirmation before using stored credentials or saving", async () => {
    const definitions = legacyDefinition()
    const first = { type: "credential", id: "relay-first", label: "Connection 1", method: "key", active: true }
    Object.assign(definitions.definitions[0], { connections: [first], activeConnection: first })
    fixture.definitions = definitions
    fixture.saveResult = legacySaveResult()
    const host = mount({ providerID: "relay", targetPath: target.path })
    await flush()
    setInput(inputByLabel(host, "Base URL")!, "https://second.example/v1")
    await flush()
    const attempt = () => {
      byText(host, "button", "Fetch models")!.click()
      byText(host, "button", "Test connectivity")!.click()
      byText(host, "button", "Save")!.click()
    }
    attempt()
    await flush()
    expect([fixture.previewCalls.length, fixture.probeCalls.length, fixture.saves.length]).toEqual([0, 0, 0])
    expect(host.textContent).toContain("Connection 1")
    confirmDestination(host)
    byText(host, "button", "Test connectivity")!.click()
    await flush()
    expect(fixture.probeCalls).toHaveLength(1)
    setInput(inputByLabel(host, "Base URL")!, "https://third.example/v1")
    await flush()
    attempt()
    await flush()
    expect([fixture.previewCalls.length, fixture.probeCalls.length, fixture.saves.length]).toEqual([0, 1, 0])
    confirmDestination(host)
    byText(host, "button", "Save")!.click()
    await flush()
    expect(fixture.saves[0]?.patch.set?.settings).toMatchObject({ baseURL: "https://third.example/v1" })
  })

  test("old capability sources require explicit reimport without losing manual fields", async () => {
    const identity = {
      providerID: "relay",
      connection: { type: "credential", id: "account" },
      connectionRevision: "old",
      listURL: "https://relay.example/v1/models",
      protocol: "openai",
      auth: "bearer",
      configurationDigest: "old",
    }
    const seed = { identity, inventoryDigest: "old", observedAt: 1, metadata: { limit: { context: 900000 } } }
    const definitions = legacyDefinition()
    const definition = definitions.definitions[0]
    Object.assign(definition, { activeConnection: identity.connection })
    fixture.definitions = definitions
    Object.assign(definition.definition.models.chat, { name: "My model name", limit: { context: 12345 }, seed })
    fixture.discovery = {
      status: {
        providerID: "relay",
        identity: { ...identity, connectionRevision: "new" },
        phase: "idle",
        cachePersisted: false,
        generation: 1,
      },
      candidates: [],
      managed: [
        {
          ref: { providerID: "relay", id: "chat" },
          modelID: "chat",
          seed,
          metadata: { name: "My model name", limit: { context: 12345 } },
          origins: { name: "user", limit: { context: "user" } },
          membership: "unknown",
        },
      ],
    }
    const host = mount({ providerID: "relay", targetPath: target.path })
    await flush()
    expect(host.textContent).toContain("Capability source needs verification")
    expect(inputByLabel(host, "Context window")?.value).toBe("12345")
    expect(inputByLabel(host, "Context window")?.placeholder).not.toBe("900,000")
    expect(host.textContent).not.toContain("900,000")
    expect(fixture.previewCalls).toEqual([])
    expect(fixture.probeCalls).toEqual([])
    expect(inputByLabel(host, "Name")?.value).toBe("My model name")
    setInput(inputByLabel(host, "Base URL")!, "https://relay.example/v2")
    await flush()
    confirmDestination(host)
    const current = {
      ...identity,
      connectionRevision: "new",
      listURL: "https://relay.example/v2/models",
      configurationDigest: "new",
    }
    fixture.preview = {
      status: { providerID: "relay", identity: current, phase: "ready", cachePersisted: false, generation: 2 },
      inventory: {
        identity: current,
        complete: true,
        digest: "new",
        observedAt: 2,
        models: [{ id: "chat", metadata: { limit: { context: 64000 } } }],
      },
      candidates: [
        {
          id: "chat",
          metadata: { limit: { context: 64000 } },
          managedRefs: [{ providerID: "relay", id: "chat" }],
          membership: "present",
        },
      ],
      managed: [],
    }
    byText(host, "button", "Fetch models")!.click()
    await flush()
    expect(host.textContent).toContain("Capability source needs verification")
    const candidate = host.querySelector<HTMLInputElement>(
      'section[aria-label="Models"] [data-component="checkbox"] input',
    )!
    expect(candidate.disabled).toBe(false)
    candidate.click()
    await flush()
    byText(host, "button", "Add 1 selected model")!.click()
    await flush()
    expect(host.textContent).not.toContain("Capability source needs verification")
    expect(inputByLabel(host, "Name")?.value).toBe("My model name")
    expect(
      [...host.querySelectorAll<HTMLInputElement>("input")].filter((input) => input.placeholder === "model-id"),
    ).toHaveLength(1)
    expect(inputByLabel(host, "Context window")?.value).toBe("12345")
    fixture.saveResult = legacySaveResult()
    byText(host, "button", "Save")!.click()
    await flush()
    const saved = Schema.decodeUnknownSync(ProviderDefinition.SaveInput)(JSON.parse(JSON.stringify(fixture.saves[0])))
    expect(saved.connectionPatch?.set?.models?.chat).toMatchObject({
      seed: {
        identity: { connectionRevision: "new", configurationDigest: "new" },
        metadata: { limit: { context: 64000 } },
      },
    })
  })

  test("protects legacy variants in preserve mode", async () => {
    fixture.definitions = legacyDefinition()
    fixture.saveResult = legacySaveResult()
    const host = mount({ providerID: "relay", targetPath: target.path })
    await flush()
    expect(byText(host, "span", "Keeps existing variant configuration (1)")).toBeDefined()
    const editor = host.querySelector('[role="group"][aria-label="Model properties for chat"]')!
    byText(editor, "button", "Override with preset levels")!.click()
    await flush()
    expect(editor.textContent).toContain("Existing variant configuration")
    expect(editor.textContent).toContain("Replacement configuration")
    const previews = [...editor.querySelectorAll("pre")].map((element) => element.textContent)
    expect(JSON.parse(previews[0])).toEqual({ variants: [{ id: "low", settings: { reasoningEffort: "low" } }] })
    expect(JSON.parse(previews[1]).variants.map((variant: { id: string }) => variant.id)).toEqual([
      "low",
      "medium",
      "high",
    ])
    editor.querySelector<HTMLInputElement>('input[type="radio"][aria-label="Preserve"]')!.click()
    await flush()
    expect(fixture.saves).toHaveLength(0)
    byText(host, "button", "Save")!.click()
    await flush()
    expect(fixture.saves).toHaveLength(1)
    expect(JSON.stringify(fixture.saves[0])).not.toContain("variants")
  })

  test("a provider-specific Responses level survives a draft and a saved definition and can be removed", async () => {
    const definitions = legacyDefinition()
    definitions.definitions[0].definition.package = "@omnixa/ai/providers/openai-compatible/responses"
    definitions.definitions[0].definition.models.chat.variants = []
    fixture.definitions = structuredClone(definitions)
    fixture.saveResult = { ...legacySaveResult(), info: structuredClone(definitions.definitions[0]) }
    const props = { providerID: "relay", targetPath: target.path }
    const scope = "custom-provider-fixture-" + crypto.randomUUID()
    const host = mount(props, scope)
    await flush()
    host.querySelector<HTMLInputElement>('input[type="radio"][aria-label="Custom"]')!.click()
    byText(host, "button", "Add level")!.click()
    const entry = inputByLabel(host, "Level ID")!
    setInput(entry, "default")
    byText(host, "button", "Add")!.click()
    expect(host.textContent).toContain("Enter a valid level ID")
    setInput(entry, "max")
    byText(host, "button", "Add")!.click()
    await flush()
    cleanups.pop()!()
    const restored = mount(props, scope)
    await flush()
    expect(byText(restored, "button", "max")?.getAttribute("aria-pressed")).toBe("true")
    byText(restored, "button", "Save")!.click()
    await flush()
    const saved = fixture.saves[0]?.patch.set?.models?.chat
    expect(saved?.variants?.map((item) => item.id)).toEqual([
      "none",
      "minimal",
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
    ])
    expect(saved?.variants?.at(-1)?.settings).toEqual({
      reasoningEffort: "max",
      reasoningSummary: "auto",
      include: ["reasoning.encrypted_content"],
    })
    Object.assign(definitions.definitions[0].definition.models.chat, saved)
    cleanups.pop()!()
    fixture.definitions = definitions
    const reopened = mount(props)
    await flush()
    byText(reopened, "button", "max")!.click()
    expect(byText(reopened, "button", "max")).toBeUndefined()
    byText(reopened, "button", "Save")!.click()
    await flush()
    expect(fixture.saves[1]?.patch.set?.models?.chat?.variants?.map((item) => item.id)).toEqual([
      "none",
      "minimal",
      "low",
      "medium",
      "high",
      "xhigh",
    ])
  })

  test("custom effort edits API values without changing selection IDs or dropping incompatible mappings", async () => {
    const definitions = legacyDefinition()
    Object.assign(definitions.definitions[0].definition.models.chat, {
      variantsMode: "replace",
      variants: [{ id: "high", settings: { reasoningEffort: "deep-v2" } }],
    })
    fixture.definitions = definitions
    fixture.saveResult = { ...legacySaveResult(), info: structuredClone(definitions.definitions[0]) }
    const host = mount({ providerID: "relay", targetPath: target.path })
    await flush()
    const editor = host.querySelector('[role="group"][aria-label="Model properties for chat"]')!
    const apiValue = inputByLabel(editor, "API value for high")
    expect(apiValue).toBeDefined()
    expect(apiValue?.value).toBe("deep-v2")
    byText(editor, "button", "High")!.click()
    byText(host, "button", "Save")!.click()
    await flush()
    expect(editor.textContent).toContain("Select at least one level.")
    expect(fixture.saves).toEqual([])
    byText(editor, "button", "High")!.click()
    setInput(inputByLabel(editor, "API value for high")!, "")
    byText(host, "button", "Save")!.click()
    await flush()
    expect(editor.textContent).toContain("Every selected level needs a non-empty API value.")
    setInput(inputByLabel(editor, "API value for high")!, "deep-v2")
    byText(editor, "button", "Extra High")!.click()
    byText(host, "button", "Save")!.click()
    await flush()
    expect(fixture.saves[0]?.patch.set?.models?.chat).toMatchObject({
      variantsMode: "replace",
      variants: [
        { id: "high", settings: { reasoningEffort: "deep-v2" } },
        { id: "xhigh", settings: { reasoningEffort: "xhigh" } },
      ],
    })
    Object.assign(definitions.definitions[0].definition.models.chat, fixture.saves[0]?.patch.set?.models?.chat)
    fixture.saveResult = { ...legacySaveResult(), info: structuredClone(definitions.definitions[0]) }
    cleanups.pop()?.()
    document.body.innerHTML = ""
    const switched = mount({ providerID: "relay", targetPath: target.path })
    await flush()
    setInput(inputByLabel(switched, "Base URL")!, "https://relay.example/v1beta/models/gemini:generateContent")
    await flush()
    byText(switched, "button", "Use suggested URL and switch protocol")!.click()
    await flush()
    confirmDestination(switched)
    byText(switched, "button", "Save")!.click()
    await flush()
    expect(fixture.saves.slice(1)).toEqual([])
    expect(switched.textContent).toContain(
      "Some selected levels are incompatible with this protocol. Remove them or change the protocol.",
    )
    const incompatible = switched.querySelector('[role="group"][aria-label="Model properties for chat"]')!
    expect(inputByLabel(incompatible, "API value for high")?.value).toBeUndefined()
    expect(incompatible.querySelector("code")?.textContent).toBe("high → deep-v2")
    const unsupported = byText(incompatible, "button", "xhigh (unsupported)")!
    expect(unsupported.getAttribute("aria-pressed")).toBe("true")
    unsupported.click()
    byText(switched, "button", "Save")!.click()
    await flush()
    expect(incompatible.textContent).toContain(
      "Custom API values require Chat Completions. Restore preset values to use this protocol.",
    )
    expect(fixture.saves).toHaveLength(1)
    byText(incompatible, "button", "Restore preset API values")!.click()
    byText(switched, "button", "Save")!.click()
    await flush()
    expect(fixture.saves[1]?.patch.set?.models?.chat).toMatchObject({
      variantsMode: "replace",
      variants: [{ id: "high", settings: { thinkingConfig: { includeThoughts: true, thinkingLevel: "high" } } }],
    })
  })

  test("keeps the saved active credential when editing an existing provider", async () => {
    fixture.definitions = legacyDefinition()
    fixture.preview = {
      status: {
        providerID: "relay",
        identity: inventory(1).identity,
        phase: "ready",
        cachePersisted: true,
        generation: 1,
      },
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
    confirmDestination(host)
    byText(host, "button", "Fetch models")!.click()
    await flush()
    expect(fixture.previewCalls).toHaveLength(1)
    expect(fixture.previewCalls[0]).toMatchObject({ credential: { type: "active" } })
  })

  test("adding a key never discovers or saves with the existing default when the new key is missing", async () => {
    const definitions = legacyDefinition()
    const first = { type: "credential", id: "relay-first", label: "Connection 1", method: "key", active: true }
    Object.assign(definitions.definitions[0], { connections: [first], activeConnection: first })
    fixture.definitions = definitions
    fixture.saveResult = legacySaveResult()
    const host = mount({ providerID: "relay", targetPath: target.path, addConnection: true })
    await flush()
    byText(host, "button", "Fetch models")!.click()
    await flush()
    byText(host, "button", "Save")!.click()
    await flush()
    expect([fixture.previewCalls.length, fixture.saves.length]).toEqual([0, 0])
    expect(host.textContent).toContain("API key is required")
    setInput(inputByLabel(host, "API key")!, "test-only-second-key")
    byText(host, "button", "Save")!.click()
    await flush()
    expect(fixture.saves).toHaveLength(1)
    expect(fixture.saves[0].credential).toMatchObject({ type: "create", label: "Connection 2", activate: false })
  })

  test.each(["model list URL", "tenant"])(
    "joining a matching platform with a different %s clears the draft key",
    async (target) => {
      const definitions = legacyDefinition()
      const relay = definitions.definitions[0]
      if (target === "tenant") Object.assign(relay, { redactedPaths: [["headers", "OpenAI-Project"]] })
      if (target === "model list URL") {
        Object.assign(relay.definition, { discovery: { list: { url: "https://catalog.example/models" } } })
      }
      fixture.definitions = definitions
      const host = mount()
      await flush()
      setInput(inputByLabel(host, "Base URL")!, "https://relay.example/v1")
      setInput(inputByLabel(host, "API key")!, "test-only-other-key")
      byText(host, "button", "Add model")!.click()
      setInput(inputByLabel(host, "ID")!, "new-model")
      byText(host, "button", "Add to existing provider")!.click()
      await flush()
      expect(inputByLabel(host, "API key")?.value).toBe("")
      expect(inputByLabel(host, "ID")?.value).toBe("new-model")
      expect(host.textContent).toContain("The API key was cleared")
      setInput(inputByLabel(host, "API key")!, "test-only-renewed-key")
      byText(host, "button", "Fetch models")!.click()
      await flush()
      expect(fixture.previewCalls).toEqual([])
      expect(fixture.saves).toEqual([])
      confirmDestination(host)
      byText(host, "button", "Fetch models")!.click()
      await flush()
      expect(fixture.previewCalls).toHaveLength(1)
      expect(fixture.previewCalls[0]).toMatchObject({ credential: { type: "key", key: "test-only-renewed-key" } })
    },
  )

  test.each(["Add to existing provider", "Create separately"])(
    "same-address setup preserves an explicit %s choice",
    async (choice) => {
      const definitions = legacyDefinition()
      Object.assign(definitions.definitions[0], {
        connections: [{ type: "credential", id: "same-address-a", label: "Connection 1", method: "key", active: true }],
      })
      fixture.definitions = definitions
      fixture.saveResult = legacySaveResult()
      const host = mount()
      await flush()
      setInput(inputByLabel(host, "Base URL")!, "https://relay.example/v1")
      setInput(inputByLabel(host, "API key")!, "test-only-other-key")
      byText(host, "button", "Add model")!.click()
      setInput(inputByLabel(host, "ID")!, "new-model")
      await flush()
      expect(host.textContent).toContain(
        "Relay uses this API address. Add a connection to it or create a separate provider.",
      )
      byText(host, "button", choice)!.click()
      await flush()
      expect(inputByLabel(host, "API key")?.value).toBe("test-only-other-key")
      expect(inputByLabel(host, "ID")?.value).toBe("new-model")
      byText(host, "button", "Save")!.click()
      await flush()
      expect(fixture.saves).toHaveLength(1)
      const request = fixture.saves[0]
      expect(request.credential).toMatchObject({ type: "create", key: "test-only-other-key" })
      if (choice === "Add to existing provider") {
        expect(request.providerID).toBe("relay")
        expect(request.credential).toMatchObject({ label: "Connection 2", activate: false })
        expect(request.connectionPatch?.set?.models).toMatchObject({ "new-model": {} })
        return
      }
      expect(request.providerID).not.toBe("relay")
      expect(request.credential).toMatchObject({ label: "Connection 1" })
      expect(request.patch.set?.settings).toMatchObject({ baseURL: "https://relay.example/v1" })
      expect(request.connectionPatch?.set?.models).toMatchObject({ "new-model": {} })
    },
  )

  test("restores an existing account draft to its selected account after reopening", async () => {
    const definitions = legacyDefinition()
    const accountA = { type: "credential" as const, id: "draft-account-a" }
    const accountB = { type: "credential" as const, id: "draft-account-b" }
    Object.assign(definitions.definitions[0], {
      connections: [
        { ...accountA, label: "Account A", method: "key", active: true },
        { ...accountB, label: "Account B", method: "key", active: false },
      ],
      activeConnection: accountA,
    })
    fixture.definitions = definitions
    fixture.saveResult = legacySaveResult()
    const scope = "custom-provider-fixture-" + crypto.randomUUID()
    const host = mount({ providerID: "relay", targetPath: target.path }, scope)
    await flush()
    byText(host, "button", "Use a saved key")!.click()
    host
      .querySelector<HTMLElement>('[data-component="select-v2"][aria-label="Choose a connection"]')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }))
    await flush()
    byText(document, '[role="option"]', "Account B")!.click()
    await flush()
    expect(host.textContent).toContain("Saved key · Account B")
    setInput(inputByLabel(host, "Name")!, "Account B draft model")
    byText(host, "button", "Advanced model properties")!.click()
    await flush()
    byText(host, "button", "Pricing & Quote Validity")!.click()
    await flush()
    byText(host, "button", "Add price tier")!.click()
    setInput(inputByLabel(host, "Input ($ / 1M tokens)")!, "1.20")
    await flush()
    cleanups.pop()!()
    const restored = mount({ providerID: "relay", targetPath: target.path }, scope)
    await flush()
    expect(inputByLabel(restored, "Name")?.value).toBe("Account B draft model")
    expect(restored.textContent).toContain("Saved key · Account B")
    const advanced = byText(restored, "button", "Advanced model properties")!

    if (advanced.getAttribute("aria-expanded") !== "true") advanced.click()
    await flush()
    const pricing = byText(restored, "button", "Pricing & Quote Validity")!

    if (pricing.getAttribute("aria-expanded") !== "true") pricing.click()
    await flush()
    expect(inputByLabel(restored, "Input ($ / 1M tokens)")?.value).toBe("1.20")
    const output = inputByLabel(restored, "Output ($ / 1M tokens)")!
    expect(output.value).toBe("")
    byText(restored, "button", "Save")!.click()
    await flush()
    expect(fixture.saves).toHaveLength(0)
    setInput(output, "3.50")
    byText(restored, "button", "Save")!.click()
    await flush()
    expect(fixture.saves).toHaveLength(1)
    expect(fixture.saves[0]).toMatchObject({
      connection: accountB,
      credential: { type: "keep" },
      connectionPatch: {
        set: { models: { chat: { name: "Account B draft model", cost: { input: 1.2, output: 3.5 } } } },
      },
    })
  })

  test("recovers the only pending connection before its credential exists", async () => {
    const definitions = legacyDefinition()
    Object.assign(definitions.definitions[0].definition, {
      connections: {
        "credential:pending-b": {
          modelsMode: "explicit",
          models: { "pending-model": { name: "Pending model" } },
          adoption: {
            phase: "applying",
            submissionID: "pending-submission",
            targetDefinitionDigest: "pending-digest",
            stage: "credential",
            credentialAction: "create",
            credentialID: "pending-b",
            credentialLabel: "Pending account",
            activate: false,
            addedModelIDs: ["pending-model"],
          },
        },
      },
    })
    fixture.definitions = definitions
    fixture.saveResult = legacySaveResult()
    const host = mount({ providerID: "relay", targetPath: target.path })
    await flush()
    expect(inputByLabel(host, "ID")?.value).toBe("pending-model")
    expect(inputByLabel(host, "Connection name (optional)")?.value).toBe("Pending account")
    expect(byText(host, "button", "Continue save")).toBeDefined()
    setInput(inputByLabel(host, "API key")!, "test-only-pending-key")
    byText(host, "button", "Continue save")!.click()
    await flush()
    expect(fixture.saves).toHaveLength(1)
    expect(fixture.saves[0]).toMatchObject({
      submissionID: "pending-submission",
      connection: { type: "credential", id: "pending-b" },
      patch: {},
      credential: { type: "create", key: "test-only-pending-key", label: "Pending account", activate: false },
    })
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
      expect(host.querySelector('[aria-label="API protocol"] input[type="radio"]:checked')).toBeNull()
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
    const thinking = host.querySelector('[role="radiogroup"][aria-label="Thinking effort mode"]')
    const auto = thinking?.querySelector<HTMLInputElement>('input[type="radio"][aria-label="Auto"]')
    expect(auto?.checked).toBe(false)
    auto!.click()
    await flush()
    expect(auto?.checked).toBe(true)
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
