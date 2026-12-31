import { expect, test, type Locator, type Page } from "@playwright/test"
import type {
  ConfigEntry,
  OmnixaEvent,
  WorktreeDirectory,
  ModelGroupRead,
  ModelGroupDefinition,
  SessionMessageInfo,
} from "@omnixa/client/promise"
import type { ProviderDefinition } from "@omnixa/schema/provider-definition"
import type { ProviderDiscovery } from "@omnixa/schema/provider-discovery"
import { Schema } from "effect"
import { InvalidRequestError, ServiceUnavailableError } from "@omnixa/protocol/errors"
import { ModelGroup } from "@omnixa/schema/model-group"
import { Integration } from "@omnixa/schema/integration"
import { ModelSource } from "@omnixa/schema/model-source"
import {
  NO_PROVIDER,
  REMOTE_SERVER,
  SERVER,
  holdRoute,
  project,
  provider,
  seed,
  session,
  sessionHref,
} from "../utils/app"
import { sampleExecutionSources } from "../utils/execution-source"
import { installSseTransport } from "../utils/sse-transport"
import { expectSessionReady } from "../utils/waits"
import { openWithDirection } from "../utils/direction"
import { mockOmnixaServer, type MockServerConfig } from "../utils/mock-server"
import {
  mockRemoteServer,
  mockWorkspace,
  openDraft,
  openSession,
  openSettings,
  type WorkspaceInput,
} from "../utils/workspace"

function mutableGroupDefinition(value: typeof ModelGroup.Definition.Encoded): ModelGroupDefinition {
  return {
    ...value,
    members: value.members.map((member) => ({
      ...member,
      connections: member.connections?.map((connection) => ({ ...connection })),
    })),
  }
}

const directory = "C:/Projects/settings-demo"

const projectID = "proj_settings_demo"

const sandboxes = Array.from({ length: 12 }, (_, index) => `${directory}/workspace-${index + 1}`)

const override =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16'%3E%3Crect width='16' height='16' fill='red'/%3E%3C/svg%3E"

test.describe.configure({ mode: "parallel" })
test.use({ serviceWorkers: "block" })

// One project with 12 worktrees, each with one session, and a configured zsh shell.
function open(page: Page, input: Partial<WorkspaceInput> = {}) {
  return openSettings(page, {
    name: "Settings demo",
    directory,
    project: { icon: { color: "orange", override }, commands: { start: "echo setup" }, sandboxes },
    provider: NO_PROVIDER,
    configEntries: [
      { type: "document", path: "/home/test/.config/omnixa/omnixa.jsonc", info: { shell: "/bin/zsh" } },
      { type: "directory", path: "/home/test/.config/omnixa" },
    ],
    shells: [
      { path: "/bin/zsh", name: "zsh", acceptable: true },
      { path: "/bin/bash", name: "bash", acceptable: true },
    ],
    sessions: sandboxes.map((item, index) => ({
      id: `ses_settings_${index + 1}`,
      title: `Workspace ${index + 1} session`,
      directory: item,
    })),
    ...input,
    seed: { tabs: [], ...input.seed },
  })
}

async function openProject(page: Page, name = "Settings demo") {
  const settings = page.getByTestId("settings-screen")
  await settings.getByRole("tab", { name: "Projects", exact: true }).click()
  await settings.getByRole("button", { name, exact: true }).click()
  await expect(settings.getByRole("button", { name: "Back to projects", exact: true })).toBeVisible()
}

test("sidebar preferences hide and restore global navigation through reload", async ({ page }) => {
  const { settings } = await open(page)
  const sidebars = settings.getByRole("region", { name: "Sidebars", exact: true })
  const visible = sidebars.getByRole("switch", { name: "Show global navigation", exact: true })
  await expect(visible).toBeChecked()
  await visible.focus()
  await page.keyboard.press("Space")
  await expect(page.getByRole("navigation", { name: "Modes", exact: true })).toHaveCount(0)
  await page.reload()
  await expect(visible).not.toBeChecked()
  await page.getByRole("button", { name: "Expand navigation", exact: true }).click()
  await expect(visible).toBeChecked()
  await expect(page.getByRole("navigation", { name: "Modes", exact: true })).toBeVisible()
})

const patched = (page: Page) =>
  page.waitForRequest(
    (request) => request.method() === "PATCH" && new URL(request.url()).pathname === `/api/project/${projectID}`,
  )

test("model groups preserve member order, variants, target conflicts and selection through reload", async ({
  page,
}) => {
  const globalTarget = {
    scope: "global" as const,
    path: "/home/test/.config/omnixa/omnixa.jsonc",
    digest: "global-0",
    preferred: true,
    writable: true,
  }

  const projectTarget = {
    scope: "project" as const,
    path: `${directory}/omnixa.jsonc`,
    digest: "project-0",
    preferred: false,
    writable: true,
  }

  const connections = [
    { type: "credential" as const, id: "account-active", label: "Primary account", method: "key" as const },
    {
      type: "credential" as const,
      id: "account-backup",
      label: "Backup account",
      method: "oauth" as const,
      status: { status: "needs_auth" as const, message: "Sign in to the backup account again." },
    },
    { type: "env" as const, name: "PROVIDER_TOKEN" },
  ]

  const activations: string[] = []
  page.on("request", (request) => {
    if (request.method() === "POST" && /^\/api\/credential\/[^/]+\/activate$/.test(new URL(request.url()).pathname))
      activations.push(request.url())
  })

  type ModelGroupState = {
    global?: ModelGroupDefinition
    project?: ModelGroupDefinition
    saves: Array<typeof ModelGroup.SaveInput.Type>
    removes: Array<typeof ModelGroup.RemoveInput.Type>
  }

  const state: ModelGroupState = { saves: [], removes: [] }

  const read = (): ModelGroupRead => {
    const definitions = [
      ...(state.global
        ? [
            {
              groupID: "fast",
              definition: state.global,
              source: { scope: "global" as const, path: globalTarget.path },
              target: globalTarget,
              inherited: [],
            },
          ]
        : []),
      ...(state.project
        ? [
            {
              groupID: "fast",
              definition: state.project,
              source: { scope: "project" as const, path: projectTarget.path },
              target: projectTarget,
              inherited: [{ scope: "global" as const, path: globalTarget.path }],
            },
          ]
        : []),
    ]

    const current = definitions.at(-1)

    return {
      targets: [globalTarget, projectTarget],
      definitions,
      effective: current ? [{ groupID: current.groupID, definition: current.definition, source: current.source }] : [],
    }
  }

  const target = { server: SERVER, sessionID: "ses_model_groups", title: "Model group selection" }

  const { settings, push } = await open(page, {
    sessions: [{ id: target.sessionID, title: target.title, directory }],
    seed: { tabs: [target.sessionID] },
    provider: {
      all: [
        {
          id: "provider",
          name: "Provider",
          integrationID: "shared-provider",
          models: {
            alpha: { id: "alpha", name: "Alpha", variants: { high: {} } },
            beta: { id: "beta", name: "Beta" },
          },
        },
      ],
      connected: ["provider"],
      default: { providerID: "provider", modelID: "alpha" },
    },
    integrations: [
      { id: "shared-provider", name: "Shared provider", methods: [], connections },
      {
        id: "unrelated-provider",
        name: "Unrelated provider",
        methods: [],
        connections: [{ type: "credential", id: "unrelated-account", label: "Unrelated account", method: "key" }],
      },
    ],
    modelGroups: read,
    onModelGroupSave: (input) => {
      state.saves.push(input)

      if (state.saves.length === 2) {
        projectTarget.digest = "project-external"

        return {
          groupID: input.groupID,
          definition: { status: "conflict", target: projectTarget, message: "The project definition changed." },
        }
      }

      const target = input.target.scope === "project" ? projectTarget : globalTarget
      const authored = Schema.decodeUnknownSync(ModelGroup.Definition)(input.patch.set)
      const definition = mutableGroupDefinition(Schema.encodeSync(ModelGroup.Definition)(authored))

      if (input.target.scope === "project") state.project = definition
      else state.global = definition
      target.digest = `${input.target.scope}-${state.saves.length}`

      return { groupID: input.groupID, definition: { status: "saved", target }, readback: read() }
    },
    onModelGroupRemove: (input) => {
      state.removes.push(input)
      state.project = undefined
      projectTarget.digest = "project-removed"

      return {
        groupID: input.groupID,
        definition: { status: "saved", target: projectTarget },
        inherited: [{ scope: "global", path: globalTarget.path }],
        readback: read(),
      }
    },
  })

  await settings.getByRole("tab", { name: "Models", exact: true }).click()
  const groups = settings.getByRole("region", { name: "Model groups", exact: true })
  await groups.getByRole("button", { name: "Add model group", exact: true }).click()
  const editor = page.getByRole("dialog", { name: "Add model group", exact: true })
  await editor.getByLabel("Group ID", { exact: true }).fill("fast")
  await editor.getByLabel("Name", { exact: true }).fill("Fast route")
  await editor.getByRole("group", { name: "Add member", exact: true }).getByRole("button").click()
  await page.getByRole("option", { name: "Alpha (Provider)", exact: true }).click()
  await editor.getByRole("group", { name: "Add member", exact: true }).getByRole("button").click()
  await page.getByRole("option", { name: "Beta (Provider)", exact: true }).click()
  await editor.getByRole("button", { name: "Move Beta up", exact: true }).click()
  await expect(editor.getByRole("listitem").nth(0)).toContainText("Beta")
  await editor.getByRole("group", { name: "Variant for Alpha", exact: true }).getByRole("button").click()
  await page.getByRole("option", { name: "high", exact: true }).click()
  await editor.getByRole("group", { name: "Selection strategy", exact: true }).getByRole("button").click()
  await page.getByRole("option", { name: "Weighted", exact: true }).click()
  await editor.getByRole("group", { name: "Connection affinity", exact: true }).getByRole("button").click()
  await page.getByRole("option", { name: "Current session", exact: true }).click()
  await editor.getByLabel("Weight for Beta", { exact: true }).fill("1.25")
  await editor.getByLabel("Weight for Alpha", { exact: true }).fill("2.5")
  const alphaConnections = editor.getByRole("group", { name: "Connections for Alpha", exact: true })
  await expect(
    alphaConnections.getByRole("checkbox", { name: "Use current active connection", exact: true }),
  ).toBeChecked()
  await expect(
    editor
      .getByRole("group", { name: "Connections for Beta", exact: true })
      .getByRole("checkbox", { name: "Use current active connection", exact: true }),
  ).toBeChecked()
  await alphaConnections.getByText("Use current active connection", { exact: true }).click()
  await expect(
    alphaConnections.getByRole("checkbox", { name: "Use current active connection", exact: true }),
  ).not.toBeChecked()
  await alphaConnections.getByText("Primary account", { exact: true }).click()
  await expect(alphaConnections.getByRole("checkbox", { name: "Primary account", exact: true })).toBeChecked()
  await alphaConnections.getByText("Backup account", { exact: true }).click()
  await expect(alphaConnections.getByRole("checkbox", { name: "Backup account", exact: true })).toBeChecked()
  await alphaConnections.getByText("PROVIDER_TOKEN", { exact: true }).click()
  await expect(alphaConnections.getByRole("checkbox", { name: "PROVIDER_TOKEN", exact: true })).toBeChecked()
  await expect(alphaConnections.getByText("Sign-in required", { exact: true })).toBeVisible()
  await expect(alphaConnections.getByText("Sign in to the backup account again.", { exact: true })).toBeVisible()
  await expect(alphaConnections.getByRole("checkbox", { name: "Unrelated account", exact: true })).toHaveCount(0)
  await alphaConnections.getByLabel("Connection weight for Primary account in Alpha", { exact: true }).fill("2")
  await alphaConnections.getByLabel("Connection weight for Backup account in Alpha", { exact: true }).fill("0.5")
  await editor.getByRole("button", { name: "Save", exact: true }).click()
  await expect(editor.getByRole("status")).toHaveText("Model group saved.")

  const alphaMember = {
    id: "alpha",
    providerID: "provider",
    variant: "high",
    weight: 2.5,
    connections: [
      { ref: { type: "credential", id: "account-active" }, weight: 2 },
      { ref: { type: "credential", id: "account-backup" }, weight: 0.5 },
      { ref: { type: "env", name: "PROVIDER_TOKEN" } },
    ],
  }

  expect(state.saves[0]).toMatchObject({
    groupID: "fast",
    expectedDigest: "global-0",
    target: { scope: "global", path: globalTarget.path },
  })
  expect(state.saves[0].patch.set).toEqual({
    name: "Fast route",
    enabled: true,
    members: [{ id: "beta", providerID: "provider", weight: 1.25 }, alphaMember],
    strategy: "weight",
    affinity: "session",
  })
  expect(activations).toEqual([])
  await editor.locator("form").getByRole("button", { name: "Close", exact: true }).click()
  connections.splice(1, 1)
  await push([
    { id: "evt_group_connection_removed", type: "credential.updated", created: 2, location: { directory }, data: {} },
  ])
  await groups.getByRole("button", { name: "Edit Fast route", exact: true }).click()
  const override = page.getByRole("dialog", { name: "Edit Fast route", exact: true })
  const overrideConnections = override.getByRole("group", { name: "Connections for Alpha", exact: true })
  await expect(overrideConnections.getByRole("checkbox", { name: "account-backup", exact: true })).toBeChecked()
  await expect(overrideConnections.getByText("Missing connection", { exact: true })).toBeVisible()
  await expect(
    overrideConnections.getByLabel("Connection weight for account-backup in Alpha", { exact: true }),
  ).toHaveValue("0.5")
  await expect(
    override.getByRole("group", { name: "Selection strategy", exact: true }).getByRole("button"),
  ).toContainText("Weighted")
  await expect(
    override.getByRole("group", { name: "Connection affinity", exact: true }).getByRole("button"),
  ).toContainText("Current session")
  await override.getByRole("group", { name: "Save to", exact: true }).getByRole("button").click()
  await page.getByRole("option", { name: `Project configuration · ${projectTarget.path}`, exact: true }).click()
  await expect(override.getByLabel("Weight for Alpha", { exact: true })).toHaveValue("2.5")
  await override.getByRole("group", { name: "Selection strategy", exact: true }).getByRole("button").click()
  await page.getByRole("option", { name: "Round robin", exact: true }).click()
  await override.getByRole("group", { name: "Connection affinity", exact: true }).getByRole("button").click()
  await page.getByRole("option", { name: "No affinity", exact: true }).click()
  await override.getByLabel("Name", { exact: true }).fill("Project route")
  await override.getByRole("button", { name: "Remove Beta", exact: true }).click()
  await override.getByRole("button", { name: "Save", exact: true }).click()
  await expect(override.getByRole("status")).toHaveText("The project definition changed.")
  await expect(override.getByLabel("Name", { exact: true })).toHaveValue("Project route")
  await expect(overrideConnections.getByRole("checkbox", { name: "account-backup", exact: true })).toBeChecked()
  await override.getByRole("button", { name: "Refresh", exact: true }).click()
  await expect(override.getByRole("button", { name: "Save", exact: true })).toBeEnabled()
  await override.getByRole("button", { name: "Save", exact: true }).click()
  await expect(override.getByRole("status")).toHaveText("Model group saved.")
  expect(state.saves[2]).toMatchObject({
    expectedDigest: "project-external",
    target: { scope: "project", path: projectTarget.path },
    patch: { set: { members: [alphaMember], strategy: "rotate", affinity: "off" } },
  })
  await override.locator("form").getByRole("button", { name: "Close", exact: true }).click()
  const tab = page.locator(`[data-titlebar-tab-link][href="${sessionHref(target.sessionID)}"]`)
  await tab.click()
  await expectSessionReady(page, target)
  const model = page.locator('[data-action="composer-model"]')
  await expect(model).toBeEnabled()
  await model.click()
  await page.getByRole("menuitemradio", { name: "Project route", exact: true }).click()
  await expect(model).toContainText("Group · Project route")
  await page.reload()
  await expectSessionReady(page, target)
  await expect(model).toContainText("Group · Project route")
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  await expect(settings).toBeFocused()
  await settings.getByRole("tab", { name: "Models", exact: true }).click()
  await page
    .getByRole("region", { name: "Model groups", exact: true })
    .getByRole("button", { name: "Edit Project route", exact: true })
    .click()
  const removal = page.getByRole("dialog", { name: "Edit Project route", exact: true })
  const removalConnections = removal.getByRole("group", { name: "Connections for Alpha", exact: true })
  await expect(
    removal.getByRole("group", { name: "Selection strategy", exact: true }).getByRole("button"),
  ).toContainText("Round robin")
  await expect(
    removal.getByRole("group", { name: "Connection affinity", exact: true }).getByRole("button"),
  ).toContainText("No affinity")
  await expect(removalConnections.getByRole("checkbox", { name: "account-backup", exact: true })).toBeChecked()
  await removalConnections.getByText("Primary account", { exact: true }).click()
  await expect(removalConnections.getByRole("checkbox", { name: "Primary account", exact: true })).not.toBeChecked()
  await removalConnections.getByText("account-backup", { exact: true }).click()
  await expect(removalConnections.getByRole("checkbox", { name: "account-backup", exact: true })).toHaveCount(0)
  await removalConnections.getByText("PROVIDER_TOKEN", { exact: true }).click()
  await expect(removalConnections.getByRole("checkbox", { name: "PROVIDER_TOKEN", exact: true })).not.toBeChecked()
  await expect(
    removalConnections.getByText("No connections selected. This member has no candidates.", { exact: true }),
  ).toBeVisible()
  await removal.getByRole("group", { name: "Selection strategy", exact: true }).getByRole("button").click()
  await page.getByRole("option", { name: "In order", exact: true }).click()
  await removal.getByRole("group", { name: "Connection affinity", exact: true }).getByRole("button").click()
  await page.getByRole("option", { name: "Current turn", exact: true }).click()
  await removal.getByRole("button", { name: "Save", exact: true }).click()
  await expect(removal.getByRole("status")).toHaveText("Model group saved.")
  expect(state.saves[3].patch.set?.members).toEqual([
    { id: "alpha", providerID: "provider", variant: "high", weight: 2.5, connections: [] },
  ])
  await removal.locator("form").getByRole("button", { name: "Close", exact: true }).click()
  await page
    .getByRole("region", { name: "Model groups", exact: true })
    .getByRole("button", { name: "Edit Project route", exact: true })
    .click()
  await expect(
    removalConnections.getByRole("checkbox", { name: "Use current active connection", exact: true }),
  ).not.toBeChecked()
  await expect(
    removalConnections.getByText("No connections selected. This member has no candidates.", { exact: true }),
  ).toBeVisible()
  await removalConnections.getByText("Use current active connection", { exact: true }).click()
  await expect(
    removalConnections.getByRole("checkbox", { name: "Use current active connection", exact: true }),
  ).toBeChecked()
  await removal.getByRole("button", { name: "Save", exact: true }).click()
  await expect(removal.getByRole("status")).toHaveText("Model group saved.")
  expect(state.saves[4].patch.set?.members).toEqual([
    { id: "alpha", providerID: "provider", variant: "high", weight: 2.5 },
  ])
  await removal.getByRole("button", { name: "Remove definition", exact: true }).click()
  await expect(removal.getByRole("status")).toHaveText("Model group definition removed.")
  expect(state.removes).toHaveLength(1)
  expect(state.removes[0]).toMatchObject({
    groupID: "fast",
    expectedDigest: "project-5",
    target: { scope: "project", path: projectTarget.path },
  })
  await removal.locator("form").getByRole("button", { name: "Close", exact: true }).click()
  await tab.click()
  await expectSessionReady(page, target)
  await expect(model).toContainText("Group · Fast route")
  expect(activations).toEqual([])
})

test("model groups and direct models keep distinct picker identities", async ({ page }) => {
  await open(page, {
    seed: {
      storage: {
        "omnixa.global.dat:model": {
          user: [
            { providerID: "group", modelID: "base", visibility: "show" },
            { providerID: "group", modelID: '"route"', visibility: "show" },
          ],
          recent: [],
          variant: {},
        },
      },
    },
    sessions: [
      {
        id: "ses_model_picker_identity",
        title: "Model picker identity",
        directory,
        model: { id: "base", providerID: "group" },
      },
    ],
    provider: {
      all: [
        {
          id: "group",
          name: "Group provider",
          models: {
            base: { id: "base", name: "Base model" },
            '"route"': { id: '"route"', name: "Quoted model" },
          },
        },
      ],
      connected: ["group"],
      default: { providerID: "group", modelID: "base" },
    },
    modelGroups: {
      targets: [],
      definitions: [],
      effective: [
        {
          groupID: "route",
          definition: {
            name: "Quoted route",
            enabled: true,
            members: [{ id: '"route"', providerID: "group" }],
            strategy: "order",
            affinity: "off",
          },
        },
      ],
    },
  })

  await page.goto(sessionHref("ses_model_picker_identity"))
  const model = page.locator('[data-action="composer-model"]')
  await expect(model).toHaveText("Base model")
  await model.click()
  const menu = page.getByRole("menu")
  const direct = menu.getByRole("menuitemradio", { name: "Quoted model", exact: true })
  const group = menu.getByRole("menuitemradio", { name: "Quoted route", exact: true })
  const search = menu.getByPlaceholder("Search models")
  await expect(group).toBeVisible()
  await direct.hover()
  await expect(search).toBeFocused()
  await search.press("Enter")
  await expect(model).toHaveText("Quoted model")

  await model.click()
  await expect(direct).toHaveAttribute("aria-checked", "true")
  await expect(group).toHaveAttribute("aria-checked", "false")
  await group.click()
  await expect(model).toHaveText("Group · Quoted route")
  await model.click()
  await expect(group).toHaveAttribute("aria-checked", "true")
  await expect(direct).toHaveAttribute("aria-checked", "false")
})

test("model groups preserve dynamic strategies, connection facts and draft weights through refresh and reload", async ({
  page,
}) => {
  const observedAt = Date.now()

  const target = {
    scope: "global" as const,
    path: "/home/test/.config/omnixa/omnixa.jsonc",
    digest: "dynamic-0",
    preferred: true,
    writable: true,
  }

  const metadata: Record<"alpha" | "beta" | "gamma" | "delta", Schema.Codec.Encoded<typeof ModelSource.Metadata>> = {
    alpha: {
      quote: {
        status: "known",
        source: "provider-price-sheet",
        observedAt,
        validFrom: observedAt - 60_000,
        validUntil: observedAt + 3_600_000,
        prices: [{ input: 2, output: 8, cache: { read: 0.5, write: 3 } }],
      },
      quota: {
        status: "known",
        source: "account-usage",
        connection: { type: "credential", id: "account-active" },
        observedAt,
        freshUntil: observedAt + 3_600_000,
        plan: "Plus",
        allowed: true,
        freeModel: false,
        freePlan: false,
        credits: { balance: 12.5, expiresAt: observedAt + 7_200_000 },
        windows: [
          {
            id: "requests",
            scope: "account",
            unit: "requests",
            usedRatio: 0.25,
            remaining: 75,
            total: 100,
            resetAt: observedAt + 3_600_000,
            spanMs: 3_600_000,
          },
          {
            id: "model-tokens",
            scope: "model",
            modelIDs: ["alpha"],
            unit: "model-tokens",
            usedRatio: 0.5,
            remaining: 500,
            total: 1_000,
            resetAt: observedAt + 7_200_000,
            spanMs: 7_200_000,
          },
        ],
      },
    },
    beta: { quote: { status: "unknown" } },
    gamma: {
      quote: {
        status: "known",
        source: "expired-price-sheet",
        observedAt: observedAt - 120_000,
        validUntil: observedAt - 60_000,
        prices: [{ input: 4, output: 12, cache: { read: 1, write: 6 } }],
      },
      quota: {
        status: "known",
        source: "older-account-usage",
        connection: { type: "credential", id: "account-active" },
        observedAt: observedAt - 120_000,
        freshUntil: observedAt - 60_000,
        windows: [{ id: "requests", scope: "account", unit: "requests", usedRatio: 0.8, remaining: 20, total: 100 }],
      },
    },
    delta: {
      quote: {
        status: "free",
        source: "explicit-free-price",
        prices: [{ input: 0, output: 0, cache: { read: 0, write: 0 } }],
      },
      quota: {
        status: "unsupported",
        source: "chatgpt-shared-token",
        connection: { type: "credential", id: "account-active" },
        observedAt,
        reason: "unsupported",
        windows: [],
      },
    },
  }

  type DynamicModelGroupState = {
    definition: ModelGroupDefinition
    saves: Array<typeof ModelGroup.SaveInput.Type>
  }

  const state: DynamicModelGroupState = {
    definition: {
      name: "Dynamic route",
      enabled: true,
      strategy: "weight",
      affinity: "session",
      members: [
        {
          id: "alpha",
          providerID: "provider",
          variant: "high",
          weight: 2.5,
          connections: [
            { ref: { type: "credential", id: "account-active" }, weight: 2 },
            { ref: { type: "credential", id: "account-backup" }, weight: 0.5 },
            { ref: { type: "env", name: "PROVIDER_TOKEN" } },
          ],
        },
        { id: "beta", providerID: "provider", weight: 1.25 },
        { id: "gamma", providerID: "provider" },
        { id: "delta", providerID: "provider" },
      ],
    },
    saves: [],
  }

  const members = structuredClone(state.definition.members)
  const activations: string[] = []
  page.on("request", (request) => {
    if (request.method() === "POST" && /^\/api\/credential\/[^/]+\/activate$/.test(new URL(request.url()).pathname))
      activations.push(request.url())
  })

  const read = (): ModelGroupRead => ({
    targets: [target],
    definitions: [
      {
        groupID: "dynamic",
        definition: state.definition,
        source: { scope: "global", path: target.path },
        target,
        inherited: [],
      },
    ],
    effective: [{ groupID: "dynamic", definition: state.definition, source: { scope: "global", path: target.path } }],
  })

  const { settings, push } = await open(page, {
    provider: () => ({
      all: [
        {
          id: "provider",
          name: "Provider",
          integrationID: "shared-provider",
          models: {
            alpha: { id: "alpha", name: "Alpha", metadata: metadata.alpha, variants: { high: {} } },
            beta: { id: "beta", name: "Beta", metadata: metadata.beta },
            gamma: { id: "gamma", name: "Gamma", metadata: metadata.gamma },
            delta: { id: "delta", name: "Delta", metadata: metadata.delta },
          },
        },
      ],
      connected: ["provider"],
      default: { providerID: "provider", modelID: "alpha" },
    }),
    integrations: [
      {
        id: "shared-provider",
        name: "Shared provider",
        methods: [],
        connections: [
          { type: "credential", id: "account-active", label: "Primary account", method: "key" },
          { type: "credential", id: "account-backup", label: "Backup account", method: "oauth" },
          { type: "env", name: "PROVIDER_TOKEN" },
        ],
      },
    ],
    modelGroups: read,
    onModelGroupSave: (input) => {
      state.saves.push(input)
      state.definition = mutableGroupDefinition(
        Schema.encodeSync(ModelGroup.Definition)(Schema.decodeUnknownSync(ModelGroup.Definition)(input.patch.set)),
      )
      target.digest = `dynamic-${state.saves.length}`

      return { groupID: input.groupID, definition: { status: "saved", target }, readback: read() }
    },
  })

  await settings.getByRole("tab", { name: "Models", exact: true }).click()
  await settings
    .getByRole("region", { name: "Model groups", exact: true })
    .getByRole("button", { name: "Edit Dynamic route", exact: true })
    .click()
  const editor = page.getByRole("dialog", { name: "Edit Dynamic route", exact: true })
  const strategy = editor.getByRole("group", { name: "Selection strategy", exact: true }).getByRole("button")
  await strategy.click()
  await Promise.all(
    [
      "In order",
      "Round robin",
      "Weighted",
      "Fastest",
      "Lowest cost",
      "Smart",
      "Usage balance",
      "Quota pace",
      "Free",
      "Expiring first",
      "Drain quota",
    ].map((name) => expect(page.getByRole("option", { name, exact: true })).toBeVisible()),
  )
  await page.getByRole("option", { name: "Lowest cost", exact: true }).click()
  await expect(
    editor.getByText("Requires known input, output and cache token prices within the quote's validity period.", {
      exact: true,
    }),
  ).toBeVisible()
  const alphaQuote = editor.getByLabel("Quote for Alpha", { exact: true })
  await expect(alphaQuote.getByText("Price known", { exact: true })).toBeVisible()
  await expect(alphaQuote.getByText("provider-price-sheet", { exact: true })).toBeVisible()
  await expect(alphaQuote.getByText("Input: $2.00 / 1M tokens", { exact: true })).toBeVisible()
  await expect(alphaQuote.getByText("Output: $8.00 / 1M tokens", { exact: true })).toBeVisible()
  await expect(alphaQuote.getByText("Cache read: $0.50 / 1M tokens", { exact: true })).toBeVisible()
  await expect(alphaQuote.getByText("Cache write: $3.00 / 1M tokens", { exact: true })).toBeVisible()
  await expect(alphaQuote.getByText("Valid from", { exact: true })).toBeVisible()
  await expect(alphaQuote.getByText("Valid until", { exact: true })).toBeVisible()
  const betaQuote = editor.getByLabel("Quote for Beta", { exact: true })
  await expect(betaQuote.getByText("Price unknown", { exact: true })).toBeVisible()
  await expect(betaQuote.getByText("Free", { exact: true })).toHaveCount(0)
  await expect(
    editor.getByLabel("Quote for Gamma", { exact: true }).getByText("Quote expired", { exact: true }),
  ).toBeVisible()
  await expect(editor.getByLabel("Quote for Delta", { exact: true }).getByText("Free", { exact: true })).toBeVisible()
  await strategy.click()
  await page.getByRole("option", { name: "Fastest", exact: true }).click()
  await expect(
    editor.getByText("Requires recent time to first token and output token rate measurements for each connection.", {
      exact: true,
    }),
  ).toBeVisible()
  await strategy.click()
  await page.getByRole("option", { name: "Free", exact: true }).click()
  const primaryQuota = editor.getByLabel("Quota for Alpha · Primary account", { exact: true })
  await expect(primaryQuota.getByText("Quota known", { exact: true })).toBeVisible()
  await expect(primaryQuota.getByText("account-usage", { exact: true })).toBeVisible()
  await expect(primaryQuota.getByText("requests · Account window · requests", { exact: true })).toBeVisible()
  await expect(primaryQuota.getByText("model-tokens · Model window · model-tokens", { exact: true })).toBeVisible()
  await expect(primaryQuota.getByText("Remaining: 75 requests", { exact: true })).toBeVisible()
  await expect(primaryQuota.getByText("Remaining: 500 model-tokens", { exact: true })).toBeVisible()
  await expect(primaryQuota.getByText("Used: 25%", { exact: true })).toBeVisible()
  await expect(primaryQuota.getByText("Used: 50%", { exact: true })).toBeVisible()
  await expect(primaryQuota.getByText("Window duration: 1 h", { exact: true })).toBeVisible()
  await expect(primaryQuota.getByText("Window duration: 2 h", { exact: true })).toBeVisible()
  await expect(primaryQuota.getByText("12.5", { exact: true })).toBeVisible()
  const backupQuota = editor.getByLabel("Quota for Alpha · Backup account", { exact: true })
  await expect(backupQuota.getByText("Quota unknown", { exact: true })).toBeVisible()
  await expect(backupQuota.getByText("No quota observations for this connection.", { exact: true })).toBeVisible()
  await expect(backupQuota.getByText("account-usage", { exact: true })).toHaveCount(0)
  await expect(
    editor.getByLabel("Quota for Alpha · PROVIDER_TOKEN", { exact: true }).getByText("Quota unknown", { exact: true }),
  ).toBeVisible()
  await expect(
    editor
      .getByLabel("Quota for Beta · Current active connection", { exact: true })
      .getByText("Quota unknown", { exact: true }),
  ).toBeVisible()
  await expect(
    editor
      .getByLabel("Quota for Gamma · Current active connection", { exact: true })
      .getByText("Quota data expired", { exact: true }),
  ).toBeVisible()
  await expect(
    editor
      .getByLabel("Quota for Delta · Current active connection", { exact: true })
      .getByText("Quota lookup unsupported", { exact: true }),
  ).toBeVisible()
  await editor.getByRole("button", { name: "Save", exact: true }).click()
  await expect(editor.getByRole("status")).toHaveText("Model group saved.")
  expect(state.saves[0].patch.set).toEqual({
    name: "Dynamic route",
    enabled: true,
    members,
    strategy: "free",
    affinity: "session",
  })
  await editor.locator("form").getByRole("button", { name: "Close", exact: true }).click()
  await settings
    .getByRole("region", { name: "Model groups", exact: true })
    .getByRole("button", { name: "Edit Dynamic route", exact: true })
    .click()
  await expect(strategy).toContainText("Free")
  await strategy.click()
  await page.getByRole("option", { name: "Usage balance", exact: true }).click()
  metadata.alpha = { ...metadata.alpha, quota: { ...metadata.alpha.quota!, freshUntil: observedAt - 1 } }
  await push([
    { id: "evt_dynamic_quota_expired", type: "model.updated", created: observedAt, location: { directory }, data: {} },
  ])
  await expect(primaryQuota.getByText("Quota data expired", { exact: true })).toBeVisible()
  await expect(editor.getByLabel("Weight for Alpha", { exact: true })).toHaveValue("2.5")
  await expect(editor.getByLabel("Weight for Beta", { exact: true })).toHaveValue("1.25")
  await expect(editor.getByLabel("Connection weight for Primary account in Alpha", { exact: true })).toHaveValue("2")
  await expect(editor.getByLabel("Connection weight for Backup account in Alpha", { exact: true })).toHaveValue("0.5")
  await editor.getByRole("button", { name: "Refresh", exact: true }).click()
  await expect(strategy).toContainText("Usage balance")
  await strategy.click()
  await page.getByRole("option", { name: "Expiring first", exact: true }).click()
  await editor.getByRole("button", { name: "Save", exact: true }).click()
  await expect(editor.getByRole("status")).toHaveText("Model group saved.")
  expect(state.saves[1].patch.set).toEqual({
    name: "Dynamic route",
    enabled: true,
    members,
    strategy: "expiring",
    affinity: "session",
  })
  await editor.locator("form").getByRole("button", { name: "Close", exact: true }).click()
  await page.reload()
  await page.getByTestId("settings-screen").getByRole("tab", { name: "Models", exact: true }).click()
  await page
    .getByRole("region", { name: "Model groups", exact: true })
    .getByRole("button", { name: "Edit Dynamic route", exact: true })
    .click()
  await expect(strategy).toContainText("Expiring first")
  await expect(primaryQuota.getByText("Quota data expired", { exact: true })).toBeVisible()
  await expect(editor.getByRole("group", { name: "Variant for Alpha", exact: true }).getByRole("button")).toContainText(
    "high",
  )
  await expect(
    editor.getByRole("group", { name: "Connection affinity", exact: true }).getByRole("button"),
  ).toContainText("Current session")
  await expect(editor.getByLabel("Weight for Alpha", { exact: true })).toHaveValue("2.5")
  expect(activations).toEqual([])
})

test("provider settings pin and clear a delegated CLI model without exchanging secrets or changing the primary model", async ({
  page,
}) => {
  const saved: { selection?: { providerID: string; modelID: string; credentialID: string } | null; writes: unknown[] } =
    { selection: null, writes: [] }
  const { settings } = await open(page, {
    providerDefinitions: () => ({
      targets: [],
      delegatedModel: saved.selection,
      definitions: [
        {
          providerID: "gateway",
          source: { scope: "global" },
          definition: { name: "Gateway", models: { local: { name: "Local" } } },
          redactedPaths: [],
          inherited: [],
          delegatedModelIDs: ["local"],
          connections: [
            { type: "credential", method: "key", id: "first", label: "Account A" },
            { type: "credential", method: "key", id: "second", label: "Account B" },
          ],
        },
      ],
    }),
    onConfigUpdate: (patch) => {
      saved.writes.push(patch)
      saved.selection = patch.delegated_cli_model
    },
  })
  await settings.getByRole("tab", { name: "Providers", exact: true }).click()
  const picker = settings
    .getByRole("group", { name: "Default model for delegated CLIs", exact: true })
    .getByRole("button")
  await picker.click()
  await page.getByRole("option", { name: "Gateway · Local · Account B", exact: true }).click()
  await expect(picker).toHaveText("Gateway · Local · Account B")
  await expect
    .poll(() => saved.writes)
    .toEqual([{ delegated_cli_model: { providerID: "gateway", modelID: "local", credentialID: "second" } }])
  await settings.getByRole("button", { name: "Use CLI defaults", exact: true }).click()
  await expect(picker).toHaveText("Choose a model and account…")
  await expect.poll(() => saved.writes.at(-1)).toEqual({ delegated_cli_model: null })
})

test("provider settings distinguish an older server, an unavailable binding and an unconfirmed clear", async ({
  page,
}) => {
  const removed = { providerID: "gone", modelID: "small", credentialID: "removed-account" }
  const fixture = { advertises: false, cleared: false, attempts: 0, reads: 0 }
  const { settings } = await open(page, {
    providerDefinitions: () => {
      fixture.reads++
      return {
        targets: [],
        definitions: [],
        ...(fixture.advertises ? { delegatedModel: fixture.cleared ? null : removed } : {}),
      }
    },
    onConfigUpdate: () => {
      fixture.attempts++
      if (fixture.attempts === 2) fixture.cleared = true
    },
  })
  await settings.getByRole("tab", { name: "Providers", exact: true }).click()
  const heading = settings.getByRole("heading", { name: "Default model for delegated CLIs", exact: true })
  const refresh = settings.getByRole("button", { name: "Refresh definitions", exact: true })
  await expect(refresh).toBeEnabled()
  await expect.poll(() => fixture.reads).toBeGreaterThan(0)
  await expect(heading).toHaveCount(0)
  fixture.advertises = true
  await refresh.click()
  const unavailable = settings
    .getByRole("status")
    .filter({ hasText: "Saved model gone/small or its account is unavailable." })
  await expect(unavailable).toBeVisible()
  const clear = settings.getByRole("button", { name: "Use CLI defaults", exact: true })
  await clear.click()
  await expect(settings.getByRole("alert")).toHaveText(
    "The saved selection could not be confirmed. Refresh provider definitions.",
  )
  await expect(unavailable).toBeVisible()
  await clear.click()
  await expect(clear).toHaveCount(0)
  await expect(settings.getByRole("alert")).toHaveCount(0)
  expect(fixture.attempts).toBe(2)
})

test("provider definitions discover and import models, resume saves, and preserve overrides and picker preferences", async ({
  page,
}, testInfo) => {
  type DefinitionInfo = Schema.Codec.Encoded<typeof ProviderDefinition.Info>

  type SaveInput = typeof ProviderDefinition.SaveInput.Type

  type DiscoveryRead = Schema.Codec.Encoded<typeof ProviderDiscovery.Read>

  type PreviewInput = typeof ProviderDiscovery.PreviewInput.Type

  type RefreshInput = typeof ProviderDiscovery.RefreshInput.Type

  type DefinitionState = {
    info?: DefinitionInfo
    saves: SaveInput[]
    removed: boolean
    previews: PreviewInput[]
    refreshes: RefreshInput[]
    discovery?: DiscoveryRead
    dropNextOverrideSave: boolean
    overrideWriteCount: number
  }

  const target = {
    scope: "global" as const,
    path: "/home/test/.config/omnixa/omnixa.jsonc",
    digest: "initial",
    preferred: true,
    writable: true,
  }

  const connection = { type: "credential" as const, id: "credential-provider-test" }
  const connectionKey = "credential:credential-provider-test"
  const storedModels = () => state.info?.definition.connections?.[connectionKey]?.models
  const storedAdoption = () =>
    state.info?.definition.connections?.[connectionKey]?.adoption ?? state.info?.definition.adoption

  const state: DefinitionState = {
    saves: [],
    removed: false,
    previews: [],
    refreshes: [],
    dropNextOverrideSave: false,
    overrideWriteCount: 0,
  }

  const metadata: DiscoveryRead["candidates"][number]["metadata"] = {
    name: "Listed Model B",
    capabilities: { tools: false, input: ["text"], output: ["text"] },
    limit: { context: 64_000, output: 4096 },
    quote: { status: "unknown" },
  }

  const identity: NonNullable<DiscoveryRead["inventory"]>["identity"] = {
    providerID: "custom-provider",
    listURL: "https://api.example.com/v1/models",
    protocol: "openai",
    auth: "bearer",
    configurationDigest: "listed-definition",
  }

  const listing: DiscoveryRead = {
    status: {
      providerID: "custom-provider",
      identity,
      phase: "ready",
      cachePersisted: false,
      generation: 1,
      lastAttemptAt: 1_794_701_000_000,
      lastSuccessAt: 1_794_701_000_000,
    },
    inventory: {
      identity,
      complete: true,
      digest: "complete-list",
      observedAt: 1_794_701_000_000,
      models: [
        { id: "model-b", metadata },
        { id: "candidate-c", metadata: { name: "Candidate C", quote: { status: "unknown" } } },
      ],
    },
    candidates: [
      { id: "model-b", metadata, managedRefs: [], membership: "present" },
      {
        id: "candidate-c",
        metadata: { name: "Candidate C", quote: { status: "unknown" } },
        managedRefs: [],
        membership: "present",
      },
    ],
    managed: [],
  }

  const stale: DiscoveryRead = {
    ...listing,
    candidates: [{ id: "stale-model", metadata: { name: "Stale Model" }, managedRefs: [], membership: "present" }],
  }

  const changed = Promise.withResolvers<DiscoveryRead>()
  const canceled = Promise.withResolvers<DiscoveryRead>()
  let definitionReads = 0

  const { settings } = await open(page, {
    providerDefinitions: () => {
      definitionReads++
      return { targets: [target], definitions: state.info ? [state.info] : [] }
    },
    provider: () =>
      storedAdoption()?.phase === "ready" && !state.info?.definition.disabled
        ? {
            all: [
              {
                id: "custom-provider",
                name: "Custom Provider",
                models: {
                  "model-a": { id: "model-a", name: "Model A", release_date: "2020-01-01" },
                  "model-b": {
                    id: "model-b",
                    name: storedModels()?.["model-b"]?.name ?? "Listed Model B",
                    api: { id: "model-b" },
                    release_date: "2020-01-01",
                    metadata: {
                      ...metadata,
                      name: storedModels()?.["model-b"]?.name ?? "Listed Model B",
                    },
                    origins: {
                      name: storedModels()?.["model-b"]?.name ? "user" : state.discovery ? "live" : "seed",
                      capabilities: {
                        tools: state.discovery ? "live" : "seed",
                        input: state.discovery ? "live" : "seed",
                        output: state.discovery ? "live" : "seed",
                      },
                      limit: { context: state.discovery ? "live" : "seed", output: state.discovery ? "live" : "seed" },
                      quote: "unknown",
                    },
                  },
                },
              },
            ],
            connected: ["custom-provider"],
            default: { providerID: "custom-provider", modelID: "model-a" },
          }
        : NO_PROVIDER,
    providerDiscovery: () =>
      (state.info?.definition.connections?.[connectionKey]?.discovery?.enabled ??
        state.info?.definition.discovery?.enabled) === false
        ? { ...(state.discovery ?? listing), status: { ...(state.discovery ?? listing).status, phase: "disabled" } }
        : (state.discovery ?? {
            status: { providerID: "custom-provider", phase: "idle", cachePersisted: false, generation: 0 },
            candidates: [],
            managed: [],
          }),
    onProviderDiscoveryPreview: (input) => {
      state.previews.push(input)

      if (state.previews.length === 1) return changed.promise

      if (state.previews.length === 2) return canceled.promise

      if (state.previews.length === 3 || state.previews.length === 4)
        return {
          status: {
            providerID: "custom-provider",
            identity,
            phase: "failed",
            latencyMs: state.previews.length === 3 ? 4 : 42,
            cachePersisted: false,
            generation: 1,
            lastAttemptAt: 1_794_701_000_000,
            error:
              state.previews.length === 3
                ? { kind: "network", message: "The model directory could not be reached" }
                : {
                    kind: "network",
                    message: "The model directory returned HTTP 404",
                    httpStatus: 404,
                  },
          },
          candidates: [],
          managed: [],
        }

      if (state.previews.length === 5)
        return {
          ...listing,
          status: { ...listing.status, phase: "partial", latencyMs: 68, lastSuccessAt: undefined },
          inventory: { ...listing.inventory!, complete: false, digest: "partial-list" },
        }

      return {
        ...listing,
        status: { ...listing.status, latencyMs: 35 },
      }
    },
    onProviderDiscoveryRefresh: (input) => {
      state.refreshes.push(input)
      const failed = state.refreshes.length === 2
      state.discovery = {
        ...listing,
        status: {
          ...listing.status,
          phase: failed ? "failed" : "ready",
          cachePersisted: true,
          error: failed ? { kind: "auth", message: "The directory rejected this credential" } : undefined,
        },
        candidates: listing.candidates.map((candidate) => ({
          ...candidate,
          managedRefs: candidate.id === "model-b" ? [{ providerID: "custom-provider", id: "model-b" }] : [],
        })),
        managed: [
          {
            ref: { providerID: "custom-provider", id: "model-b" },
            modelID: "model-b",
            metadata,
            origins: {
              name: "live",
              capabilities: { tools: "live", input: "live", output: "live" },
              limit: { context: "live", output: "live" },
              quote: "unknown",
            },
            membership: "present",
            seed: storedModels()?.["model-b"]?.seed,
          },
        ],
      }

      return state.discovery
    },
    onProviderDefinitionSave: (input) => {
      state.saves.push(input)
      const partial = state.saves.length === 1
      const receipt = state.info?.definition.connections?.[connectionKey]?.adoption ?? state.info?.definition.adoption
      const isRetry = receipt?.submissionID === input.submissionID && receipt.phase === "ready"
      if (isRetry && state.info) {
        return {
          providerID: input.providerID,
          submissionID: input.submissionID,
          definition: { status: "unchanged" as const, target: { ...target } },
          credential: { status: "kept" as const },
          catalog: { status: "ready" as const },
          info: state.info,
          connection,
          addedModelIDs: [],
        }
      }
      if (!partial && state.saves.length !== 2 && input.expectedDigest !== target.digest && state.info) {
        return {
          providerID: input.providerID,
          submissionID: input.submissionID,
          definition: {
            status: "conflict",
            target: { ...target },
            message: "The configuration changed since it was read",
          },
          credential: { status: "skipped" },
          catalog: { status: "pending" },
          info: state.info,
          addedModelIDs: [],
        }
      }
      const definition: DefinitionInfo["definition"] = { ...(state.info?.definition ?? input.patch.set ?? {}) }

      if (state.saves.length === 3 && state.info)
        return {
          providerID: input.providerID,
          submissionID: input.submissionID,
          definition: {
            status: "conflict",
            target: { ...target },
            message: "The configuration changed since it was read",
          },
          credential: { status: "skipped" },
          catalog: { status: "pending" },
          info: state.info,
          addedModelIDs: [],
        }

      if (input.patch.set?.name !== undefined) Object.assign(definition, { name: input.patch.set.name })

      if (input.patch.set?.disabled !== undefined) Object.assign(definition, { disabled: input.patch.set.disabled })

      if (input.patch.set?.discovery)
        Object.assign(definition, { discovery: { ...definition.discovery, ...input.patch.set.discovery } })

      if (input.patch.set?.models)
        Object.assign(definition, { models: { ...definition.models, ...input.patch.set.models } })

      const local = { ...state.info?.definition.connections?.[connectionKey], ...input.connectionPatch?.set }
      if (input.connectionPatch?.set?.models)
        local.models = {
          ...storedModels(),
          ...Object.fromEntries(
            Object.entries(input.connectionPatch.set.models).map(([id, model]) => [
              id,
              { ...storedModels()?.[id], ...model },
            ]),
          ),
        }
      if (partial && local.models?.["model-b"]?.seed)
        local.models = {
          ...local.models,
          "model-b": {
            ...local.models["model-b"],
            seed: {
              ...local.models["model-b"].seed,
              identity: { ...local.models["model-b"].seed.identity, connection },
            },
          },
        }
      if (
        input.connectionPatch?.unset?.some(
          (path) => path[0] === "models" && path[1] === "model-b" && path[2] === "name",
        )
      )
        local.models = {
          ...local.models,
          "model-b": { modelID: "model-b", seed: local.models?.["model-b"]?.seed },
        }

      const dropAfterWrite = state.dropNextOverrideSave
      if (dropAfterWrite) {
        state.dropNextOverrideSave = false
        state.overrideWriteCount++
        target.digest = "after-override-write"
      }

      const adoption = {
        phase: partial ? ("applying" as const) : ("ready" as const),
        submissionID: input.submissionID,
        targetDefinitionDigest: "submitted",
        stage: partial ? ("credential" as const) : ("complete" as const),
        credentialAction: input.credential.type,
        credentialID: connection.id,
        activate: true,
        addedModelIDs: ["model-a", "model-b"],
      }
      const account = { ...connection, label: "Saved account", method: "key" as const, active: true }
      const sharedReceipt = partial || state.info?.definition.adoption?.submissionID === input.submissionID
      state.info = {
        providerID: input.providerID,
        source: { scope: "global", path: target.path },
        target: { ...target },
        definition: {
          ...definition,
          ...(input.connectionPatch
            ? {
                connections: {
                  ...definition.connections,
                  [connectionKey]: { ...local, ...(!sharedReceipt ? { adoption } : {}) },
                },
              }
            : {}),
          ...(sharedReceipt || !input.connectionPatch ? { adoption } : {}),
        },
        redactedPaths: [],
        inherited: [],
        connections: partial ? [] : [account],
        activeConnection: partial ? undefined : account,
      }

      if (dropAfterWrite) throw new Error("Simulated lost save response")

      return {
        providerID: input.providerID,
        submissionID: input.submissionID,
        definition: { status: "saved" as const, target: { ...target } },
        credential: {
          status: partial ? ("pending" as const) : ("created" as const),
          message: partial ? "Credential write failed" : undefined,
        },
        catalog: { status: partial ? ("pending" as const) : ("ready" as const) },
        info: state.info,
        connection,
        addedModelIDs: ["model-a", "model-b"],
      }
    },
    onProviderDefinitionRemove: (input) => {
      state.removed = true
      state.info = undefined

      return { providerID: input.providerID, definition: { status: "saved", target }, inherited: [] }
    },
  })

  await settings.getByRole("tab", { name: "Providers", exact: true }).click()
  await settings.getByRole("button", { name: "Add provider", exact: true }).click()
  await page.getByRole("button", { name: /^Custom provider/ }).click()
  const form = page.getByRole("dialog", { name: /^(Custom provider|Edit (Listed Model B|Personal Model B))$/ })
  const openAdvanced = async (dialog: Locator, title = "Advanced connection settings") => {
    const summary = dialog.locator("summary").filter({ hasText: title })
    const open = await summary.evaluate((element) => element.closest("details")?.hasAttribute("open") === true)
    if (!open) await summary.click()
  }
  await expect(form.getByRole("textbox", { name: "Base URL", exact: true })).toBeEditable()
  await expect(form.getByRole("textbox", { name: "Display name", exact: true })).toBeEditable()
  await expect(form.getByRole("textbox", { name: "Provider ID", exact: true })).toBeEditable()
  await expect(form.getByRole("group", { name: "Save to", exact: true })).toHaveCount(0)
  await expect(form.getByText("API key", { exact: true })).toHaveCount(1)
  await openAdvanced(form)
  await expect(form.getByRole("group", { name: "Save to", exact: true }).getByRole("button")).toBeEnabled()

  await form.getByRole("textbox", { name: "Provider ID", exact: true }).fill("custom-provider")
  // Verify Base URL normalization is advisory only and never silently rewrites input.
  await form.getByRole("textbox", { name: "Base URL", exact: true }).fill("https://api.example.com/v1/chat/completions")
  await expect(form.getByRole("textbox", { name: "Base URL", exact: true })).toHaveValue(
    "https://api.example.com/v1/chat/completions",
  )
  await expect(form.getByRole("button", { name: "Use suggested URL", exact: true })).toBeVisible()
  await form.getByRole("button", { name: "Use suggested URL", exact: true }).click()
  await expect(form.getByRole("textbox", { name: "Base URL", exact: true })).toHaveValue("https://api.example.com/v1")
  const protocols = form.getByRole("radiogroup", { name: "API protocol" })
  const chat = protocols.getByRole("radio", { name: "Chat Completions", exact: true })
  const responses = protocols.getByRole("radio", { name: "OpenAI Responses", exact: true })
  await expect(chat).toBeChecked()
  await chat.press("ArrowRight")
  await expect(responses).toBeChecked()
  await expect(responses).toBeFocused()
  await chat.check()
  const draftKey = form.getByLabel("API key", { exact: true })
  await draftKey.fill("test-only-key")
  await expect(draftKey).toHaveAttribute("type", "password")
  await form.getByRole("button", { name: "Show key", exact: true }).click()
  await expect(draftKey).toHaveAttribute("type", "text")
  await expect(draftKey).toHaveValue("test-only-key")
  await form.getByRole("button", { name: "Hide key", exact: true }).click()
  await expect(draftKey).toHaveAttribute("type", "password")
  expect(state.previews).toHaveLength(0)
  expect(state.saves).toHaveLength(0)
  await form.getByRole("button", { name: "Fetch models", exact: true }).click()
  await expect(form.getByRole("group", { name: "Save to", exact: true }).getByRole("button")).toBeEnabled()
  await expect(form.getByRole("button", { name: "Cancel fetch", exact: true })).toBeVisible()
  await expect.poll(() => state.previews.length).toBe(1)
  expect(state.previews[0]?.credential).toEqual({ type: "key", key: "test-only-key" })
  expect(state.previews[0]?.definition.type).toBe("new")
  await form.getByRole("textbox", { name: "Base URL", exact: true }).fill("https://api.example.com/v2")
  await expect(form.getByLabel("API key", { exact: true })).toHaveValue("")
  await expect(form.getByRole("button", { name: "Fetch models", exact: true })).toBeDisabled()
  await expect(form.getByRole("button", { name: "Cancel fetch", exact: true })).toBeHidden()
  changed.resolve(stale)
  await expect(form.getByText("Stale Model", { exact: true })).toBeHidden()
  await form.getByRole("textbox", { name: "Base URL", exact: true }).fill("https://api.example.com/v1")
  await form.getByLabel("API key", { exact: true }).fill("test-only-reentered-key")
  await expect(form.getByRole("button", { name: "Fetch models", exact: true })).toBeDisabled()
  await form.getByText("I trust the updated destination and allow requests with the selected authentication.").click()
  await form.getByRole("button", { name: "Fetch models", exact: true }).click()
  await expect.poll(() => state.previews.length).toBe(2)
  expect(state.previews[1]?.credential).toEqual({ type: "key", key: "test-only-reentered-key" })
  await form.getByRole("button", { name: "Cancel fetch", exact: true }).click()
  canceled.resolve(stale)
  await expect(form.getByText("Stale Model", { exact: true })).toBeHidden()
  await form.getByRole("button", { name: "Fetch models", exact: true }).click()
  await expect(form.getByRole("alert")).toHaveText(
    "The Omnixa server could not fetch the model list. Check its network access and the Base URL or custom model list URL, then try again.",
  )
  await expect(draftKey).toHaveValue("test-only-reentered-key")
  await expect(form.getByRole("checkbox", { name: /model-b/ })).toHaveCount(0)
  // Verify objective HTTP 404 hint and latency display.
  await form.getByRole("button", { name: "Fetch models", exact: true }).click()
  await expect(form.getByText(/42 ms/)).toBeVisible()
  await expect(
    form.getByText(
      "The endpoint returned HTTP 404. Check the Base URL or custom model list URL, or add models manually.",
      { exact: true },
    ),
  ).toBeVisible()
  await form.getByRole("button", { name: "Fetch models", exact: true }).click()
  await expect(form.getByText(/The model list was not fetched completely/)).toBeVisible()
  await expect(form.getByText(/68 ms/)).toBeVisible()
  await expect(form.getByText(/Showing the last successful model list from/)).toHaveCount(0)
  await form.getByRole("button", { name: "Refresh model list", exact: true }).click()
  await expect(form.getByText(/Model list ready/)).toBeVisible()
  await expect(form.getByRole("textbox", { name: "ID", exact: true })).toHaveCount(0)
  const initialModel = form.getByRole("checkbox", { name: "Listed Model B model-b", exact: true })
  await expect(initialModel).not.toBeChecked()
  await expect(form.getByText("64,000", { exact: true })).toBeVisible()
  await expect(form.getByText("4,096", { exact: true })).toBeVisible()
  await initialModel.focus()
  await initialModel.press("Space")
  await expect(initialModel).toBeChecked()
  await form.getByRole("button", { name: "Add 1 selected model", exact: true }).click()
  await expect(initialModel).toBeHidden()
  await expect(form.getByText("1 model added", { exact: true })).toBeVisible()
  await expect(form.getByRole("textbox", { name: "ID", exact: true })).toHaveValue("model-b")
  await expect(form.getByRole("textbox", { name: "Name", exact: true }).first()).toHaveValue("")
  await expect(form.getByRole("textbox", { name: "ID", exact: true })).toHaveCount(1)
  expect(state.saves).toHaveLength(0)
  const attributes = form.getByRole("group", { name: "Model properties for model-b", exact: true })
  const contextLimit = attributes.getByRole("textbox", { name: "Context window", exact: true })
  const outputLimit = attributes.getByRole("textbox", { name: "Max output tokens", exact: true })
  const inputs = attributes.getByRole("group", { name: "Input types", exact: true })
  const tools = attributes.getByRole("radiogroup", { name: "Tool calling", exact: true })
  await expect(attributes.getByRole("button", { name: "Edit properties", exact: true })).toHaveCount(0)
  await expect(contextLimit).toHaveAttribute("placeholder", "64,000")
  await expect(outputLimit).toHaveAttribute("placeholder", "4,096")
  await expect(tools.getByRole("radio", { name: "Auto" })).toBeChecked()
  await expect(tools.getByText("· Not supported", { exact: true })).toBeVisible()
  await expect(inputs.getByRole("button", { name: "text", exact: true })).toHaveAttribute("aria-pressed", "true")
  await form.getByRole("textbox", { name: "Name", exact: true }).fill("Draft override")
  await contextLimit.fill("12345")
  await expect(attributes.getByText("1 custom setting", { exact: true })).toBeVisible()
  await inputs.getByRole("button", { name: "image", exact: true }).click()
  await expect(inputs.getByRole("button", { name: "text", exact: true })).toHaveAttribute("aria-pressed", "true")
  await expect(inputs.getByRole("button", { name: "image", exact: true })).toHaveAttribute("aria-pressed", "true")
  await form.getByLabel("API key", { exact: true }).fill("fresh-draft-key")
  await expect(outputLimit).toHaveAttribute("placeholder", "Unknown")
  await expect(contextLimit).toHaveValue("12345")
  await expect(form.getByRole("textbox", { name: "ID", exact: true })).toHaveValue("model-b")
  await expect(form.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("Draft override")
  await attributes.getByRole("button", { name: "Restore Auto", exact: true }).click()
  await expect(form.getByRole("textbox", { name: "Name", exact: true })).toHaveValue("")
  await expect(contextLimit).toHaveValue("")
  await expect(inputs.getByRole("button", { name: "text", exact: true })).toHaveAttribute("aria-pressed", "false")
  await expect(inputs.getByRole("button", { name: "image", exact: true })).toHaveAttribute("aria-pressed", "false")
  await form.getByRole("button", { name: "Fetch models", exact: true }).click()
  await expect(form.getByText(/Model list ready/)).toBeVisible()
  const listed = form.getByRole("checkbox", { name: "Listed Model B model-b", exact: true })
  await expect(listed).not.toBeChecked()
  await listed.focus()
  await listed.press("Space")
  await expect(listed).toBeChecked()
  await form.getByRole("button", { name: "Add 1 selected model", exact: true }).click()
  expect(state.previews.at(-1)?.credential).toEqual({ type: "key", key: "fresh-draft-key" })
  await expect(form.getByRole("textbox", { name: "ID", exact: true })).toHaveCount(1)
  await openAdvanced(form)
  await form.getByRole("textbox", { name: "Display name", exact: true }).fill("Custom Provider")
  await form.getByRole("button", { name: "Add model", exact: true }).click()
  await form.getByRole("textbox", { name: "ID", exact: true }).nth(1).fill("model-a")
  await form.getByRole("textbox", { name: "Name", exact: true }).nth(1).fill("Model A")

  const manual = form.getByRole("group", { name: "Model properties for model-a", exact: true })
  await manual.getByRole("textbox", { name: "Max input tokens", exact: true }).fill("8000")
  await manual.getByRole("textbox", { name: "Max output tokens", exact: true }).fill("2048")

  for (const type of ["text", "image", "pdf"]) {
    await manual
      .getByRole("group", { name: "Input types", exact: true })
      .getByRole("button", { name: type, exact: true })
      .click()
  }

  await manual
    .getByRole("group", { name: "Output types", exact: true })
    .getByRole("button", { name: "text", exact: true })
    .click()
  await manual.getByRole("radio", { name: "Supported", exact: true }).check()
  await manual.getByRole("radio", { name: "Custom", exact: true }).check()
  const levels = manual.getByRole("group", { name: "Effort levels", exact: true })
  await levels.getByRole("button", { name: "Medium", exact: true }).press("Space")
  await expect(levels.getByRole("button", { name: "Medium", exact: true })).toHaveAttribute("aria-pressed", "false")
  await expect(levels.getByRole("button", { name: "High", exact: true })).toHaveAttribute("aria-pressed", "true")
  const addLevel = levels.getByRole("button", { name: "Add level", exact: true })
  await addLevel.click()
  const newLevel = manual.getByRole("textbox", { name: "Level ID", exact: true })
  await expect(newLevel).toBeFocused()
  await newLevel.fill("high")
  await newLevel.press("Enter")
  await expect(manual.getByText("Each level ID must be unique.")).toBeVisible()
  await newLevel.fill("  deep-v2  ")
  await newLevel.press("Enter")
  const customLevel = levels.getByRole("button", { name: "Remove level deep-v2", exact: true })
  await expect(customLevel).toBeVisible()
  await manual.getByLabel("API value for deep-v2", { exact: true }).fill("ultra")
  await addLevel.click()
  await newLevel.fill("discarded")
  await newLevel.press("Escape")
  await expect(newLevel).toHaveCount(0)
  await expect(customLevel).toBeVisible()
  await expect(attributes.getByRole("radio", { name: "Custom", exact: true })).not.toBeChecked()
  expect(state.saves).toHaveLength(0)
  await form.getByRole("button", { name: "Save", exact: true }).click()
  await expect(form.getByText("Authentication: Pending", { exact: true })).toBeVisible()
  await expect(form.getByText("Credential write failed", { exact: true })).toBeVisible()
  await openAdvanced(form)
  await expect(form.getByRole("textbox", { name: "Provider ID", exact: true })).toBeDisabled()
  expect(state.saves).toHaveLength(1)
  expect(state.saves[0]?.patch.set?.package).toBe("@omnixa/ai/providers/openai-compatible")
  expect(state.saves[0]?.target).toEqual({ scope: "global", path: target.path })
  expect(state.saves[0]?.connectionPatch?.set?.models?.["model-b"]).toEqual({
    modelID: "model-b",
    seed: { identity, inventoryDigest: "complete-list", observedAt: listing.inventory!.observedAt, metadata },
  })
  expect(state.saves[0]?.connectionPatch?.set?.models?.["model-a"]).toMatchObject({
    limit: { input: 8000, output: 2048 },
    capabilities: { input: ["text", "image", "pdf"], output: ["text"], tools: true },
    variantsMode: "replace",
    variants: [
      { id: "low", settings: { reasoningEffort: "low" } },
      { id: "high", settings: { reasoningEffort: "high" } },
      { id: "deep-v2", settings: { reasoningEffort: "ultra" } },
    ],
  })
  expect(state.saves[0]?.connectionPatch?.set?.models).not.toHaveProperty("candidate-c")
  const submissionID = state.saves[0]?.submissionID
  expect(state.info?.definition.name).toBe("Custom Provider")
  const readsBeforeClose = definitionReads
  await form.getByRole("button", { name: "Done", exact: true }).click()
  await expect.poll(() => definitionReads).toBeGreaterThan(readsBeforeClose)
  await settings.getByRole("button", { name: "Edit Custom Provider", exact: true }).click()
  await openAdvanced(form)
  await expect(form.getByRole("textbox", { name: "Provider ID", exact: true })).toHaveValue("custom-provider")
  await expect(form.getByRole("button", { name: "Continue save", exact: true })).toBeEnabled()
  await form.getByLabel("API key", { exact: true }).fill("fresh-draft-key")
  await form.getByRole("button", { name: "Continue save", exact: true }).click()
  await expect(form).toBeHidden()
  expect(state.saves).toHaveLength(2)
  expect(state.saves[1]?.submissionID).toBe(submissionID)
  expect(state.saves[1]?.patch).toEqual({})
  const savedSeed = storedModels()?.["model-b"]?.seed
  expect(savedSeed?.identity.connection).toEqual({ type: "credential", id: "credential-provider-test" })
  await settings.getByRole("tab", { name: "Models", exact: true }).click()
  const visibility = settings.getByRole("switch", { name: "Model A", exact: true })
  await expect(visibility).toBeChecked()
  await expect(settings.getByRole("switch", { name: "Listed Model B", exact: true })).toBeChecked()
  await expect(settings.getByRole("switch", { name: "Candidate C", exact: true })).toHaveCount(0)

  await visibility.focus()
  await visibility.press("Space")
  await expect(visibility).toBeChecked({ checked: false })
  await settings.getByRole("tab", { name: "Providers", exact: true }).click()
  await settings.getByRole("button", { name: "Edit Custom Provider", exact: true }).click()
  await openAdvanced(form)
  await expect(form.getByRole("textbox", { name: "Display name", exact: true })).toHaveValue("Custom Provider")
  await form.getByRole("textbox", { name: "Display name", exact: true }).fill("Edited Provider")
  await form.getByRole("button", { name: "Save", exact: true }).click()
  await expect(form.getByText("Configuration: Changed by another writer", { exact: true })).toBeVisible()
  await expect(form.getByRole("button", { name: "Save", exact: true })).toBeEnabled()
  await expect(form.getByRole("textbox", { name: "Display name", exact: true })).toHaveValue("Edited Provider")
  await form.getByRole("button", { name: "Try again", exact: true }).click()
  await expect(form.getByRole("button", { name: "Save", exact: true })).toBeEnabled()
  await form.getByRole("button", { name: "Save", exact: true }).click()
  await expect(form).toBeHidden()
  await settings.getByRole("tab", { name: "Models", exact: true }).click()
  await expect(visibility).toBeChecked({ checked: false })
  await settings.getByText("Listed Model B", { exact: true }).first().hover()
  const tooltip = page.getByRole("tooltip")
  await expect(tooltip.getByText("Price unknown", { exact: true })).toBeVisible()
  await expect(tooltip.getByText("Not supported", { exact: true })).toBeVisible()
  await page.mouse.move(1, 1)
  await settings.getByRole("tab", { name: "Providers", exact: true }).click()
  await settings.getByRole("button", { name: "Model list", exact: true }).click()
  const storedList = settings.getByRole("region", { name: "Model list", exact: true })
  await storedList.getByRole("button", { name: "Refresh model list", exact: true }).click()
  await expect(storedList.getByText("Model list ready", { exact: true })).toBeVisible()
  await storedList.getByRole("button", { name: "Refresh model list", exact: true }).click()
  await expect(storedList.getByText("The directory rejected this credential", { exact: true })).toBeVisible()
  await expect(storedList.getByText(/Showing the last successful model list from/)).toBeVisible()
  await expect(storedList.getByText("Listed Model B", { exact: true })).toBeVisible()
  await expect(settings.getByText("custom-provider · " + target.path, { exact: true })).toBeInViewport({ ratio: 1 })
  expect(state.refreshes).toHaveLength(2)
  const autoSync = storedList.getByRole("switch", { name: "Automatic sync", exact: true })
  await autoSync.focus()
  await autoSync.press("Space")
  await expect(autoSync).toBeChecked()
  expect(state.saves.at(-1)?.patch).toEqual({})
  expect(state.saves.at(-1)?.connection).toEqual(connection)
  expect(state.saves.at(-1)?.connectionPatch?.set).toEqual({ discovery: { autoSync: true } })
  expect(state.saves.at(-1)?.credential).toEqual({ type: "keep" })
  await autoSync.focus()
  await autoSync.press("Space")
  await expect(autoSync).toBeChecked({ checked: false })
  const source = storedList.getByRole("switch", { name: "Model list source", exact: true })
  await source.focus()
  await source.press("Space")
  await expect(source).toBeChecked({ checked: false })
  await expect(storedList.getByText("Model list source is off", { exact: true })).toBeVisible()
  await source.focus()
  await source.press("Space")
  await expect(source).toBeChecked()
  await settings.getByRole("tab", { name: "Models", exact: true }).click()
  await expect(visibility).toBeChecked({ checked: false })
  await expect(settings.getByRole("switch", { name: "Listed Model B", exact: true })).toBeChecked()
  await expect(settings.getByRole("switch", { name: "Candidate C", exact: true })).toHaveCount(0)
  // Inject a dropped response after server write to verify idempotent retry reuses the same submissionID.
  state.dropNextOverrideSave = true
  const savesBeforeOverride = state.saves.length
  await settings.getByRole("button", { name: "Edit Listed Model B", exact: true }).click()
  await form.getByRole("textbox", { name: "Name", exact: true }).first().fill("Personal Model B")
  await form.getByRole("textbox", { name: "Context window", exact: true }).fill("128000")
  await form.getByRole("button", { name: "Save", exact: true }).click()
  await expect(form.getByRole("button", { name: "Continue save", exact: true })).toBeVisible()
  await expect(form.getByRole("button", { name: "Check saved result", exact: true })).toBeVisible()
  const firstOverrideSubmissionID = state.saves[savesBeforeOverride]?.submissionID
  expect(firstOverrideSubmissionID).toBeTruthy()
  expect(state.overrideWriteCount).toBe(1)
  await form.getByRole("button", { name: "Continue save", exact: true }).click()
  await expect(form).toBeHidden()
  expect(state.saves).toHaveLength(savesBeforeOverride + 2)
  expect(state.saves.at(-1)?.submissionID).toBe(firstOverrideSubmissionID)
  expect(state.overrideWriteCount).toBe(1)
  await expect(settings.getByRole("button", { name: "Edit Personal Model B", exact: true })).toBeVisible()
  // Verify conflict shows explicit discard-and-reload action and preserves reload intent across a failed read.
  await settings.getByRole("button", { name: "Edit Personal Model B", exact: true }).click()
  await expect(form.getByRole("textbox", { name: "Context window", exact: true })).toHaveValue("128000")
  await form.getByRole("textbox", { name: "Name", exact: true }).first().fill("Pending conflict name")
  target.digest = "digest-external"
  const beforeConflict = state.info
  const modelBeforeConflict = storedModels()?.["model-b"]
  if (beforeConflict && modelBeforeConflict) {
    state.info = {
      ...beforeConflict,
      target: { ...target },
      definition: {
        ...beforeConflict.definition,
        connections: {
          ...beforeConflict.definition.connections,
          [connectionKey]: {
            ...beforeConflict.definition.connections?.[connectionKey],
            models: { ...storedModels(), "model-b": { ...modelBeforeConflict, limit: { context: 256000 } } },
          },
        },
      },
    }
  }
  await form.getByRole("button", { name: "Save", exact: true }).click()
  await expect(form.getByText("The configuration changed since it was read", { exact: true })).toBeVisible()
  await expect(form.getByRole("button", { name: "Discard edits and reload", exact: true })).toBeVisible()
  await expect(form.getByRole("button", { name: "Try again", exact: true })).toHaveCount(0)
  await expect(form.getByRole("textbox", { name: "Name", exact: true }).first()).toHaveValue("Pending conflict name")
  let failDefinitionReloadOnce = true
  await page.route("**/api/provider/definition*", async (route) => {
    if (failDefinitionReloadOnce && route.request().method() === "GET") {
      failDefinitionReloadOnce = false
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ message: "Temporary read failure" }),
      })
      return
    }
    await route.fallback()
  })
  await form.getByRole("button", { name: "Discard edits and reload", exact: true }).click()
  await expect(form.getByRole("alert")).toBeVisible()
  await expect(form.getByRole("button", { name: "Discard edits and reload", exact: true })).toBeVisible()
  await expect(form.getByRole("textbox", { name: "Name", exact: true }).first()).toHaveValue("Pending conflict name")
  await form.getByRole("button", { name: "Discard edits and reload", exact: true }).click()
  await page.unroute("**/api/provider/definition*")
  await expect(form.getByRole("alert")).toHaveCount(0)
  await expect(form.getByRole("textbox", { name: "Context window", exact: true })).toHaveValue("256000")
  await expect(form.getByRole("textbox", { name: "Name", exact: true }).first()).toHaveValue("Personal Model B")
  // Inject a post-save catalog sync failure once to verify recovery completes without re-submitting save.
  let failModelSyncOnce = true
  await page.route("**/api/model*", async (route) => {
    if (failModelSyncOnce && route.request().method() === "GET") {
      failModelSyncOnce = false
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ message: "Sync unavailable" }),
      })
      return
    }
    await route.fallback()
  })
  const savesBeforeRestore = state.saves.length
  await form.getByRole("button", { name: "Restore Auto", exact: true }).click()
  await form.getByRole("button", { name: "Save", exact: true }).click()
  await expect(form.getByText("The saved result was confirmed.", { exact: true })).toBeVisible()
  await expect(form.getByRole("button", { name: "Refresh model list", exact: true })).toBeVisible()
  await form.getByRole("button", { name: "Refresh model list", exact: true }).click()
  await expect(form).toBeHidden()
  await page.unroute("**/api/model*")
  expect(state.saves).toHaveLength(savesBeforeRestore + 1)
  expect(state.saves.at(-1)?.expectedDigest).toBe("digest-external")
  expect(state.saves.at(-1)?.connectionPatch?.unset).toContainEqual(["models", "model-b", "name"])
  expect(state.saves.at(-1)?.connectionPatch?.unset).toContainEqual(["models", "model-b", "limit", "context"])
  expect(state.saves.at(-1)?.connectionPatch?.unset).not.toContainEqual(["models", "model-b", "seed"])
  expect(storedModels()?.["model-b"]?.seed).toEqual(savedSeed)
  await expect(settings.getByRole("switch", { name: "Listed Model B", exact: true })).toBeChecked()
  await expect(visibility).toBeChecked({ checked: false })
  await settings.getByRole("tab", { name: "Providers", exact: true }).click()
  await settings.getByRole("button", { name: "Edit Edited Provider", exact: true }).click()
  const useAuth = form.getByRole("button", { name: "Use a saved key", exact: true })
  const addKey = form.getByRole("button", { name: "Add an API key", exact: true })
  const cancelReplace = form.getByRole("button", { name: "Cancel and keep the saved key", exact: true })
  const account = form.getByRole("group", { name: "Choose a connection", exact: true }).getByRole("button")
  await expect(form.getByText("Saved key · Saved account", { exact: true })).toBeVisible()
  await useAuth.click()
  await expect(account).toBeEnabled()
  await account.click()
  await page.getByRole("listbox").getByRole("option", { name: "Saved account", exact: true }).click()
  await expect(account).toHaveText("Saved account")
  await cancelReplace.click()
  await expect(account).toHaveCount(0)
  await expect(form.getByText("Saved key · Saved account", { exact: true })).toBeVisible()
  await useAuth.click()
  await expect(account).toHaveText("Saved account")
  await cancelReplace.click()
  await addKey.click()
  await expect(account).toHaveCount(0)
  await form.getByLabel("API key", { exact: true }).fill("discarded-switch-key")
  await cancelReplace.click()
  await expect(form.getByLabel("API key", { exact: true })).toHaveCount(0)
  await expect(form.getByRole("button", { name: "Show key", exact: true })).toHaveCount(0)
  await useAuth.click()
  await expect(account).toHaveText("Saved account")
  await expect(form.getByLabel("API key", { exact: true })).toHaveCount(0)
  await form.getByRole("button", { name: "Fetch models", exact: true }).click()
  await expect(form.getByText(/Model list ready/)).toBeVisible()
  expect(state.previews.at(-1)?.credential).toEqual({
    type: "connection",
    connection: { type: "credential", id: "credential-provider-test" },
  })
  await cancelReplace.click()
  await addKey.click()
  await expect(form.getByLabel("API key", { exact: true })).toHaveValue("")
  await form.getByLabel("API key", { exact: true }).fill(" fresh-preview-key ")
  await form.getByRole("button", { name: "Fetch models", exact: true }).click()
  await expect(form.getByText(/Model list ready/)).toBeVisible()
  expect(state.previews.at(-1)?.credential).toEqual({ type: "key", key: "fresh-preview-key" })
  expect(state.previews.at(-1)?.definition).toMatchObject({
    type: "new",
  })
  await cancelReplace.click()
  await form.getByRole("button", { name: "Done", exact: true }).click()
  await expect(form).toBeHidden()
  await settings.getByRole("button", { name: "Disable execution", exact: true }).click()
  await expect(settings.getByText("Execution disabled", { exact: true })).toBeVisible()
  await settings.getByRole("button", { name: "Allow execution", exact: true }).click()
  await expect(settings.getByText("Execution allowed", { exact: true })).toBeVisible()
  const deleteLayer = settings.getByRole("button", { name: "Delete this layer", exact: true })
  await deleteLayer.click()
  const confirmation = page.getByRole("dialog", { name: "Delete this layer", exact: true })
  await expect(confirmation).toContainText(target.path)
  await confirmation.getByRole("button", { name: "Cancel", exact: true }).click()
  expect(state.removed).toBe(false)
  await deleteLayer.click()
  await confirmation.getByRole("button", { name: "Delete", exact: true }).click()
  await expect(settings.getByText("Add a provider to save its connection and models.", { exact: true })).toBeVisible()
  expect(state.removed).toBe(true)
  await settings.getByRole("button", { name: "Add provider", exact: true }).click()
  await page.getByRole("button", { name: /^Custom provider/ }).click()
  await openAdvanced(form)
  await expect(form.getByRole("textbox", { name: "Provider ID", exact: true })).toBeEditable()
  await expect(form.getByRole("group", { name: "Model list protocol", exact: true }).getByRole("button")).toBeEnabled()
  await page.screenshot({ path: testInfo.outputPath("provider-form-en.png") })
  await form.getByRole("button", { name: "Done", exact: true }).click()
  await seed(page, { locale: "zh" })
  await page.setViewportSize({ width: 760, height: 900 })
  await page.reload()
  const localizedSettings = page.getByTestId("settings-screen")
  await expect(localizedSettings.getByRole("heading", { name: "提供商", exact: true })).toBeVisible()
  await localizedSettings.getByRole("button", { name: "添加提供商", exact: true }).click()
  await page.getByRole("button", { name: /^自定义提供商/ }).click()
  const localizedForm = page.getByRole("dialog", { name: "自定义提供商", exact: true })
  await expect(localizedForm.getByRole("textbox", { name: "显示名称", exact: true })).toBeEditable()
  await expect(localizedForm.getByRole("textbox", { name: "提供商 ID", exact: true })).toBeEditable()
  const localizedProtocols = localizedForm.getByRole("radiogroup", { name: "API 协议" })
  await expect(localizedProtocols.getByRole("radio")).toHaveCount(4)
  await localizedProtocols.getByRole("radio", { name: "Google Gemini" }).check()
  await expect(localizedProtocols.getByText("/models/{model}:streamGenerateContent")).toBeVisible()
  await localizedForm.getByRole("button", { name: "添加模型", exact: true }).click()
  await expect(localizedForm.getByRole("region", { name: "模型", exact: true })).toContainText("模型属性")
  await openAdvanced(localizedForm, "连接高级设置")
  const titlePreset = localizedForm.getByRole("group", { name: "常用预设", exact: true }).getByRole("button", {
    name: /X-Title/,
  })
  await titlePreset.click()
  await expect(titlePreset).toHaveAttribute("aria-pressed", "true")
  await expect(localizedForm.getByRole("textbox", { name: "请求头", exact: true }).first()).toHaveValue("X-Title")
  await expect(localizedForm.getByRole("textbox", { name: "值", exact: true }).first()).toHaveValue("omnixa")
  await expect(
    localizedForm.getByRole("group", { name: "模型列表协议", exact: true }).getByRole("button"),
  ).toBeEnabled()
  await expect(localizedForm.getByRole("textbox", { name: "自定义模型列表 URL（可选）", exact: true })).toBeEditable()
  await page.screenshot({ path: testInfo.outputPath("provider-form-zh-narrow.png") })
})

test("providers: account settings isolate discovery, rename, disable, detach and credential deletion", async ({
  page,
}) => {
  const target = {
    scope: "global" as const,
    path: "/home/test/.config/omnixa/omnixa.jsonc",
    preferred: true,
    writable: true,
    digest: "revision-a",
  }
  const source = { scope: target.scope, path: target.path }
  const accountA = {
    type: "credential" as const,
    id: "relay-a",
    label: "Personal",
    method: "key" as const,
    active: true,
  }
  const ref = { type: "credential" as const, id: "relay-b" }
  const accountB = { ...ref, label: "Work", method: "key" as const, active: false }
  const connections = [accountA, accountB]
  const writes: unknown[] = []
  const local = { modelsMode: "explicit" as const, models: { shared: {} }, discovery: { autoSync: true } }
  const { settings } = await open(page, {
    sessions: [{ id: "ses_work", title: "Team notes", modelBindings: { relay: ref } }],
    integrations: [{ id: "relay", name: "Relay", methods: [{ type: "key" }], connections }],
    providerDefinitions: () => ({
      targets: [target],
      delegatedModel: { providerID: "relay", modelID: "shared", credentialID: ref.id },
      definitions: [
        {
          providerID: "relay",
          source,
          target,
          definition: { name: "Relay", models: { shared: {} }, connections: { "credential:relay-b": local } },
          redactedPaths: [],
          inherited: [],
          connections,
          activeConnection: accountA,
        },
      ],
    }),
    modelGroups: {
      targets: [target],
      definitions: [
        {
          groupID: "fast",
          source,
          target,
          inherited: [],
          definition: {
            name: "Fast group",
            enabled: true,
            strategy: "smart",
            affinity: "off",
            members: [{ providerID: "relay", id: "shared", connections: [{ ref }] }],
          },
        },
      ],
      effective: [],
      defaultSelection: { type: "group", groupID: "fast" },
    },
    onCredentialUpdate: (id, label) => {
      writes.push({ id, label })
      if (id === accountB.id) accountB.label = label
    },
    onCredentialRemove: (id) => {
      writes.push({ removed: id })
      if (id === accountB.id) connections.pop()
    },
    onProviderDefinitionSave: (input) => {
      writes.push(input)
      Object.assign(local, input.connectionPatch?.set)
      target.digest = "revision-" + writes.length
      return {
        providerID: "relay",
        submissionID: input.submissionID,
        definition: { status: "saved", target },
        credential: { status: "kept" },
        catalog: { status: "ready" },
        addedModelIDs: [],
      }
    },
  })
  await settings.getByRole("tab", { name: "Providers", exact: true }).click()
  await settings.getByRole("button", { name: "Model list", exact: true }).click()
  const region = settings.getByRole("region", { name: "Model list", exact: true })
  await region.locator('[data-component="select-v2"][aria-label="Model list connection"]').click()
  await page.getByRole("option", { name: "Work", exact: true }).click()
  const auto = region.getByRole("switch", { name: "Automatic sync", exact: true })
  await expect(auto).toBeChecked()
  await auto.press("Space")
  await expect(auto).not.toBeChecked()
  const patch = { providerID: "relay", connection: ref, patch: {}, credential: { type: "keep" } }
  expect(writes).toEqual([
    expect.objectContaining({
      ...patch,
      expectedDigest: "revision-a",
      connectionPatch: { set: { discovery: { autoSync: false } } },
    }),
  ])
  const menu = settings.getByRole("button", { name: "Manage Relay connections", exact: true })
  const manage = async (label = "Team") => {
    await expect(menu).toContainText("Personal")
    await menu.click()
    await page.getByRole("menuitem", { name: "Connection settings…", exact: true }).press("ArrowRight")
    await page.getByRole("menuitem", { name: label, exact: true }).click()
    return page.getByRole("dialog", { name: "Relay · " + label, exact: true })
  }
  const first = await manage("Work")
  await first.getByRole("textbox", { name: "Connection name" }).fill("Team")
  await first.getByRole("button", { name: "Rename", exact: true }).click()
  await expect(first).toBeHidden()
  expect(writes[1]).toEqual({ id: ref.id, label: "Team" })
  for (const disabled of [true, false]) {
    const dialog = await manage()
    await dialog
      .getByRole("button", { name: disabled ? "Disable connection" : "Enable connection", exact: true })
      .click()
    await expect(dialog).toBeHidden()
    expect(writes.at(-1)).toMatchObject({ ...patch, connectionPatch: { set: { disabled } } })
  }
  const confirm = async (action: string) => {
    const dialog = await manage()
    await dialog.getByRole("button", { name: action, exact: true }).click()
    await expect(dialog).toContainText("Fast group")
    await expect(dialog).toContainText("Team notes")
    await expect(dialog).toContainText("relay/shared")
    await expect(dialog).toContainText("History is preserved")
    return dialog
  }
  for (const action of ["Remove connection", "Delete credential"]) {
    const prior = writes.length
    const cancel = await confirm(action)
    await cancel.getByRole("button", { name: "Cancel", exact: true }).click()
    await expect(cancel).toBeHidden()
    expect(writes).toHaveLength(prior)
    const dialog = await confirm(action)
    await dialog.getByRole("button", { name: "Confirm", exact: true }).click()
    await expect(dialog).toBeHidden()
    expect(writes).toHaveLength(prior + 1)
    if (action === "Remove connection")
      expect(writes.at(-1)).toMatchObject({
        ...patch,
        connectionPatch: { set: { disabled: true, modelsMode: "explicit", models: {} } },
      })
    if (action === "Delete credential") expect(writes.at(-1)).toEqual({ removed: ref.id })
  }
  await expect(menu).toContainText("Personal")
  await menu.click()
  await expect(page.getByRole("menuitemradio", { name: "Team" })).toHaveCount(0)
})

test("custom platforms keep one settings row and add separately named connections with draft protection", async ({
  page,
}) => {
  const target = {
    scope: "global" as const,
    path: "/home/test/.config/omnixa/omnixa.jsonc",
    digest: "relay-1",
    preferred: true,
    writable: true,
  }
  const account = {
    type: "credential" as const,
    id: "relay-a",
    label: "Connection 1",
    method: "key" as const,
    active: true,
  }
  const connections = [account]
  const saves: unknown[] = []
  const info: Schema.Codec.Encoded<typeof ProviderDefinition.Info> = {
    providerID: "relay",
    source: { scope: "global" as const, path: target.path },
    target,
    definition: {
      name: "Relay",
      package: "@omnixa/ai/providers/openai-compatible",
      settings: { baseURL: "https://relay.example/v1" },
      models: { shared: { name: "Shared" } },
    },
    redactedPaths: [],
    inherited: [],
    connections,
    activeConnection: account,
  }
  const { settings } = await open(page, {
    providerDefinitions: () => ({ targets: [target], definitions: [info] }),
    integrations: [{ id: "relay", name: "Relay", methods: [{ type: "key" }], connections }],
    provider: {
      all: [
        {
          id: "relay",
          name: "Relay",
          models: { shared: { id: "shared", name: "Shared", release_date: "2020-01-01" } },
        },
      ],
      connected: ["relay"],
      default: { providerID: "relay", modelID: "shared" },
    },
    modelCatalog: ({ connection }) => ({
      all: [
        {
          id: "relay",
          name: "Relay",
          models: {
            shared: {
              id: "shared",
              name: connection.type === "credential" && connection.id === "relay-b" ? "Team shared" : "Shared",
              release_date: "2020-01-01",
            },
          },
        },
      ],
      connected: ["relay"],
      default: { providerID: "relay", modelID: "shared" },
    }),
    onProviderDefinitionSave: (input) => {
      saves.push(input)
      return {
        providerID: input.providerID,
        submissionID: input.submissionID,
        definition: { status: "conflict", target },
        credential: { status: "skipped" },
        catalog: { status: "pending" },
        info,
        addedModelIDs: [],
      }
    },
  })
  await settings.getByRole("tab", { name: "Providers", exact: true }).click()
  await page.setViewportSize({ width: 390, height: 844 })
  await openWithDirection(page, "/settings?tab=providers", "rtl")
  await expect(settings.locator(".settings-provider-name").filter({ hasText: /^Relay$/ })).toHaveCount(1)
  await settings.getByRole("button", { name: "Manage Relay connections", exact: true }).click()
  await page.getByRole("menuitem", { name: "Add an API key", exact: true }).click()
  const form = page.getByRole("dialog", { name: "Custom provider", exact: true })
  await expect(form).toHaveCSS("direction", "rtl")
  await expect(form).toBeInViewport()
  await expect(form.getByLabel("API key", { exact: true })).toHaveValue("")
  await expect(form.getByLabel("Connection name (optional)", { exact: true })).toHaveValue("Connection 2")
  await expect(form.getByRole("textbox", { name: "ID", exact: true })).toHaveValue("shared")
  await form.getByLabel("Connection name (optional)", { exact: true }).fill("Second subscription")
  await form.getByLabel("API key", { exact: true }).fill("test-only-account-b")
  await form.locator("summary").filter({ hasText: "Advanced connection settings" }).click()
  await form.getByRole("textbox", { name: "Header", exact: true }).fill("X-Private")
  await form.getByRole("textbox", { name: "Value", exact: true }).fill("test-only-header-secret")
  const storedDraft = () => page.evaluate(() => Object.values(localStorage).join("\n"))
  await expect.poll(storedDraft).toContain("Second subscription")
  expect(await storedDraft()).not.toContain("test-only-account-b")
  expect(await storedDraft()).not.toContain("test-only-header-secret")
  target.digest = "relay-2"
  await page.reload()
  await settings.getByRole("button", { name: "Manage Relay connections", exact: true }).click()
  await page.getByRole("menuitem", { name: "Add an API key", exact: true }).click()
  await expect(form.getByLabel("Connection name (optional)", { exact: true })).toHaveValue("Second subscription")
  await expect(form.getByLabel("API key", { exact: true })).toHaveValue("")
  await expect(form.getByRole("textbox", { name: "ID", exact: true })).toHaveValue("shared")
  await form.locator("summary").filter({ hasText: "Advanced connection settings" }).click()
  await expect(form.getByRole("textbox", { name: "Header", exact: true })).toHaveValue("X-Private")
  await expect(form.getByRole("textbox", { name: "Value", exact: true })).toHaveValue("")
  await form.getByRole("textbox", { name: "Header", exact: true }).fill("")
  await form.getByLabel("API key", { exact: true }).fill("test-only-account-b")
  await page.keyboard.press("Escape")
  const discard = page.getByRole("dialog", { name: "Discard unsaved changes?", exact: true })
  await expect(discard).toBeVisible()
  await discard.getByRole("button", { name: "Keep editing", exact: true }).click()
  await expect(form.getByLabel("Connection name (optional)", { exact: true })).toHaveValue("Second subscription")
  await form.getByRole("button", { name: "Save", exact: true }).click()
  await expect.poll(() => saves.length).toBe(1)
  expect(saves[0]).toMatchObject({
    providerID: "relay",
    expectedDigest: "relay-1",
    credential: { type: "create", label: "Second subscription", activate: false },
    connectionPatch: { set: { modelsMode: "explicit", models: { shared: {} } } },
  })
  await form.getByRole("button", { name: "Done", exact: true }).click()
  await discard.getByRole("button", { name: "Discard changes", exact: true }).click()
  await expect(form).toBeHidden()
  await expect(settings.getByRole("button", { name: "Manage Relay connections", exact: true })).toContainText(
    "Connection 1",
  )
  expect(saves).toHaveLength(1)
  connections.push({ type: "credential", id: "relay-b", label: "Second subscription", method: "key", active: false })
  Object.assign(info, {
    definition: {
      ...info.definition,
      connections: { "credential:relay-b": { modelsMode: "explicit", models: { shared: { name: "Team shared" } } } },
    },
  })
  await page.reload()
  await settings.getByRole("button", { name: "Providers", exact: true }).click()
  await page.getByRole("menuitemradio", { name: "Models", exact: true }).click()
  await settings.getByRole("searchbox", { name: "Search models", exact: true }).fill("Second subscription")
  await settings.getByRole("button", { name: "Edit Team shared", exact: true }).click()
  const modelEditor = page.getByRole("dialog", { name: "Edit Team shared", exact: true })
  await modelEditor.getByRole("textbox", { name: "Name", exact: true }).fill("Team model")
  await modelEditor.getByRole("radio", { name: "Custom", exact: true }).click()
  const apiValue = modelEditor.getByRole("textbox", { name: "API value for high", exact: true })
  await expect(apiValue).toHaveCSS("direction", "ltr")
  await apiValue.fill("deep-v2")
  await apiValue.press("Tab")
  await expect(apiValue).toHaveValue("deep-v2")
  await expect(modelEditor).toHaveCSS("direction", "rtl")
  await modelEditor.getByRole("button", { name: "Save", exact: true }).click()
  await expect.poll(() => saves.length).toBe(2)
  expect(saves[1]).toMatchObject({
    connection: { type: "credential", id: "relay-b" },
    connectionPatch: { set: { models: { shared: { name: "Team model" } } } },
  })
})

test("settings has its own route and returns through app history", async ({ page }) => {
  const { settings } = await open(page)
  const home = page.getByRole("button", { name: "Home", exact: true })
  await expect(page).toHaveURL("/settings")
  await expect(home).toHaveAttribute("aria-pressed", "false")
  await settings.getByRole("button", { name: "Back to app", exact: true }).click()
  await expect(page).toHaveURL("/")
  await expect(home).toHaveAttribute("aria-pressed", "true")
  await page.keyboard.press("Control+]")
  await expect(page).toHaveURL("/settings")
  await expect(home).toHaveAttribute("aria-pressed", "false")
  await home.click()
  await expect(page).toHaveURL("/")
  await expect(settings).toBeHidden()
})

test("Ctrl+, opens settings as soon as the app loads", async ({ page }) => {
  await mockWorkspace(page, {
    name: "Settings demo",
    directory,
    provider: NO_PROVIDER,
    sessions: [],
    seed: { tabs: [] },
  })
  await page.goto("/")
  await expect(page.getByRole("complementary", { name: "Projects", exact: true })).toBeVisible()
  await page.keyboard.press("Control+,")
  await expect(page.getByTestId("settings-screen")).toBeVisible()
  await expect(page).toHaveURL("/settings")
})

test("a settings page survives refresh", async ({ page }) => {
  const { settings } = await open(page)
  const appearance = settings.getByRole("tab", { name: "Appearance", exact: true })
  await appearance.click()
  await expect(page).toHaveURL("/settings?tab=appearance")
  await page.reload()
  await expect(appearance).toHaveAttribute("aria-selected", "true")
  await expect(page).toHaveURL("/settings?tab=appearance")
})

test("another server's settings page survives refresh", async ({ page }) => {
  await mockRemoteServer(page, { directory: "/remote/settings-demo" })
  const { settings } = await open(page)

  const url = (value: URL) =>
    value.pathname === "/settings" &&
    value.searchParams.get("server") === REMOTE_SERVER &&
    value.searchParams.get("tab") === "providers"

  await page.goto(`/settings?server=${encodeURIComponent(REMOTE_SERVER)}&tab=providers`)
  await expect(settings.getByRole("heading", { name: "Providers", exact: true })).toBeVisible()
  await expect(page).toHaveURL(url)
  await page.reload()
  await expect(settings.getByRole("heading", { name: "Providers", exact: true })).toBeVisible()
  await expect(page).toHaveURL(url)
})

test("single-server settings expose scoped pages without a server picker", async ({ page }) => {
  const { settings } = await open(page)
  await expect(settings.getByRole("tab", { name: "Server", exact: true })).toBeVisible()
  await expect(settings.getByRole("tab", { name: "Servers", exact: true })).toHaveCount(0)

  for (const name of ["Projects", "Worktrees", "Providers", "Models", "Extensions"]) {
    await settings.getByRole("tab", { name, exact: true }).click()
    await expect(settings.getByRole("tab", { name, exact: true })).toHaveAttribute("aria-selected", "true")
    await expect(settings.locator('[data-action="settings-server-select"]')).toHaveCount(0)
  }

  await settings.getByRole("tab", { name: "Server", exact: true }).click()
  await expect(settings.getByText("Terminal shell", { exact: true })).toBeVisible()
  await settings.getByText("zsh", { exact: true }).click()

  const updated = page.waitForRequest(
    (request) => request.method() === "PATCH" && new URL(request.url()).pathname === "/api/experimental/config",
  )

  await page.getByRole("option", { name: "bash", exact: true }).click()
  expect((await updated).postDataJSON()).toEqual({ shell: "bash" })
})

test("project list menus rename, close, edit, add, and stay inside the scrollport", async ({ page }) => {
  const projects = ["rebase", "dinocms", "omnixa", "Playground"].map((name, index) =>
    project({ id: `project-${index}`, directory: `/projects/${name}`, name }),
  )

  const { settings } = await open(page, {
    name: "rebase",
    directory: "/projects/rebase",
    project: { id: "project-0" },
    projects,
    sessions: [],
    fileList: () => [],
    seed: { projects: { local: projects.map((item) => ({ worktree: item.worktree, expanded: true })) } },
  })

  await settings.getByRole("tab", { name: "Projects", exact: true }).click()
  const panel = settings.getByRole("tabpanel")
  const list = panel.getByRole("list")
  await expect(list.getByRole("listitem")).toHaveCount(4)
  const card = list.getByRole("listitem").filter({ hasText: "rebase" })
  const more = card.getByRole("button", { name: "More options", exact: true })
  await more.click()
  const menu = page.getByRole("menu")
  await expect(menu.getByRole("menuitem")).toHaveText(["Edit", "Rename", "Clear notifications", "Close"])
  await menu.getByRole("menuitem", { name: "Edit", exact: true }).click()
  await expect(panel.getByRole("heading", { name: "rebase", exact: true })).toBeVisible()
  await settings.getByRole("button", { name: "Back to projects", exact: true }).click()

  await page.setViewportSize({ width: 600, height: 720 })
  await expect(page.locator(".mode-navigation")).toHaveCSS("width", "0px")
  // Each project card stays fully inside every horizontal clip ancestor.
  await expect
    .poll(() =>
      card.evaluate((row) => {
        const bounds = row.getBoundingClientRect()
        const clips = []

        for (let parent = row.parentElement; parent; parent = parent.parentElement) {
          if (getComputedStyle(parent).overflowX === "visible") continue
          const clip = parent.getBoundingClientRect()
          clips.push(bounds.left - clip.left, clip.right - bounds.right)
        }

        return Math.min(...clips)
      }),
    )
    .toBeGreaterThanOrEqual(4)
  await expect.poll(() => panel.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)
  await page.setViewportSize({ width: 1280, height: 720 })

  await list
    .getByRole("listitem")
    .filter({ hasText: "dinocms" })
    .getByRole("button", { name: "More options", exact: true })
    .click()
  await page.getByRole("menuitem", { name: "Close", exact: true }).click()
  await expect(panel.getByRole("button", { name: "dinocms", exact: true })).toHaveCount(0)

  await more.click()
  await menu.getByRole("menuitem", { name: "Rename", exact: true }).click()
  const rename = panel.getByRole("textbox", { name: "Rename", exact: true })
  await expect(rename).toBeFocused()
  await rename.fill("Renamed project")

  const renamed = page.waitForRequest(
    (request) => request.method() === "PATCH" && new URL(request.url()).pathname === "/api/project/project-0",
  )

  await rename.press("Enter")
  expect((await renamed).postDataJSON()).toEqual({ name: "Renamed project" })
  await expect(panel.getByRole("button", { name: "Renamed project", exact: true })).toBeVisible()

  await panel.getByRole("button", { name: "Add project", exact: true }).click()
  const picker = page.getByRole("dialog", { name: "Open project", exact: true })
  await picker.getByRole("combobox").fill("/projects/added")
  await picker.getByRole("combobox").press("Enter")
  const select = picker.getByRole("button", { name: "Select folder", exact: true })
  await expect(select).toBeEnabled()
  await select.click()
  await expect(picker).toBeHidden()
  await expect(panel.getByRole("heading", { name: "added", exact: true })).toBeVisible()
})

test("project settings open as a nested view that keeps its route", async ({ page }) => {
  const { settings } = await open(page)
  await openProject(page)
  await expect(settings.getByRole("tab", { name: "General", exact: true })).toBeVisible()
  await expect(settings.getByRole("tab", { name: "Extensions", exact: true })).toBeVisible()
  await expect(settings.getByRole("tab", { name: "Scripts", exact: true })).toHaveCount(0)
  const menu = page.getByRole("menu")
  await settings.locator(".settings-tab-header").getByRole("button", { name: "More options", exact: true }).click()
  await expect(menu.getByRole("menuitem")).toHaveText(["Clear notifications", "Close"])
  // Escape must reach the menu, not the settings screen behind it.
  await expect.poll(() => menu.evaluate((element) => element.contains(document.activeElement))).toBe(true)
  await page.keyboard.press("Escape")
  await expect(menu).toBeHidden()
  await expect(settings.getByRole("button", { name: "Back to projects", exact: true })).toBeVisible()

  await settings.getByRole("tab", { name: "Worktrees", exact: true }).click()
  await expect(settings.getByRole("heading", { name: "Worktrees", exact: true })).toBeVisible()

  const route = (url: URL) =>
    url.pathname === "/settings" &&
    url.searchParams.get("server") === SERVER &&
    url.searchParams.get("project") === directory &&
    url.searchParams.get("tab") === "workspaces"

  await expect(page).toHaveURL(route)
  await page.reload()
  await expect(settings.getByRole("heading", { name: "Worktrees", exact: true })).toBeVisible()
  await expect(page).toHaveURL(route)
  await page.keyboard.press("Escape")
  await expect(settings.getByRole("heading", { name: "Projects", exact: true })).toBeVisible()
})

for (const field of [
  {
    name: "color",
    label: "",
    initial: "orange",
    next: "blue",
    patches: [{ icon: { color: "blue", override: "" } }, { icon: { color: "orange", override: "" } }],
  },
  {
    name: "name",
    label: "Project name",
    initial: "Settings demo",
    next: "Renamed project",
    patches: [{ name: "Renamed project" }, { name: "Settings demo" }],
  },
  {
    name: "startup script",
    label: "Worktree startup script",
    initial: "echo setup",
    next: "bun install",
    patches: [{ commands: { start: "bun install" } }, { commands: { start: "echo setup" } }],
  },
]) {
  test(`project autosave keeps the final ${field.name} when reverting during a save`, async ({ page }) => {
    const { settings } = await open(page, {
      project: { icon: { color: "orange" }, commands: { start: "echo setup" }, sandboxes },
    })

    await openProject(page)
    const hold = await holdRoute(page, (url) => url.pathname === `/api/project/${projectID}`, { method: "PATCH" })

    const edit = async (value: string) => {
      if (field.name === "color") {
        await settings.getByRole("button", { name: `Select ${value} color`, exact: true }).click()

        return
      }

      const input = settings.getByRole("textbox", { name: field.label, exact: true })
      await input.fill(value)
      await input.blur()
    }

    await edit(field.next)
    await hold.arrived
    await edit(field.initial)
    expect(hold.requests.map((request) => request.postDataJSON())).toEqual([field.patches[0]])
    hold.release()
    await expect.poll(() => hold.requests.map((request) => request.postDataJSON())).toEqual(field.patches)
    await expect(settings.locator('[aria-busy="true"]')).toHaveCount(0)

    await settings.getByRole("tab", { name: "Worktrees", exact: true }).click()
    await settings.getByRole("tab", { name: "General", exact: true }).click()

    if (field.name === "color") {
      await expect(settings.getByRole("button", { name: "Select orange color", exact: true })).toHaveAttribute(
        "aria-pressed",
        "true",
      )

      return
    }

    await expect(settings.getByRole("textbox", { name: field.label, exact: true })).toHaveValue(field.initial)
  })
}

test("clearing project fields sends explicit removal values", async ({ page }) => {
  const { settings } = await open(page)
  await openProject(page)
  const startup = settings.getByRole("textbox", { name: "Worktree startup script", exact: true })
  await expect(startup).toHaveValue("echo setup")
  const icon = settings.getByRole("button", { name: "Project icon", exact: true })
  await expect(icon.locator("img")).toHaveCount(1)
  const color = settings.getByRole("button", { name: "Select orange color", exact: true })

  for (const step of [
    {
      act: async () => {
        await startup.clear()
        await startup.blur()
      },
      patch: { commands: { start: "" } },
    },
    { act: () => icon.click(), patch: { icon: { color: "orange", override: "" } } },
    {
      act: async () => {
        await expect(color).toHaveAttribute("aria-pressed", "true")
        await color.click()
      },
      patch: { icon: { color: "", override: "" } },
    },
  ]) {
    const saved = patched(page)
    await step.act()
    expect((await saved).postDataJSON()).toEqual(step.patch)
    await expect(settings.locator('[aria-busy="true"]')).toHaveCount(0)
  }
})

test("the new session shortcut waits for a shortcut recording, then leaves settings", async ({ page }) => {
  const { settings } = await open(page, {
    seed: { storage: { "omnixa.global.dat:layout": { home: { sessionMode: "coding" } } } },
  })
  await settings.getByRole("tab", { name: "Shortcuts", exact: true }).click()
  const binding = settings.locator('[data-keybind-id="tab.new"]')
  await binding.click()
  await expect(binding).toHaveText("Press keys")
  await page.keyboard.press("Control+t")
  await expect(binding).toHaveText("Ctrl+T")
  await expect(page).toHaveURL("/settings?tab=shortcuts")
  await expect(page.locator("[data-titlebar-tab]")).toHaveCount(0)

  await page.keyboard.press("Control+t")
  await expect(page).toHaveURL(/\/new-session\?draftId=.+$/)
  await expect(settings).toBeHidden()
  await expect(page.locator('[data-component="composer-editor"]')).toBeEditable()
  await expect(page.locator('[data-titlebar-tab][data-active="true"]')).toHaveCount(1)
})

test.describe("pages open before slow data", () => {
  test("worktrees", async ({ page }) => {
    const { settings } = await open(page)
    const inventory = await holdRoute(page, (url) => url.pathname === "/api/worktree", { method: "GET" })

    const sessions = await holdRoute(
      page,
      (url) => url.pathname === "/api/session" && url.searchParams.has("directory"),
    )

    await settings.getByRole("tab", { name: "Worktrees", exact: true }).click()
    await inventory.arrived
    await expect(settings.getByRole("heading", { name: "Worktrees", exact: true })).toBeVisible()
    await expect(settings.getByRole("button", { name: "Back to app" })).toBeVisible()
    await expect(settings.getByText("No worktrees", { exact: true })).toHaveCount(0)

    inventory.release()
    await expect(settings.getByText(sandboxes[0]!, { exact: true })).toBeVisible()
    await expect(settings.getByText("12 worktrees", { exact: true })).toBeVisible()
    // Home already listed this session; it renders while the directory reads are still held.
    await sessions.arrived
    await expect(settings.getByText("Workspace 1 session", { exact: true })).toBeVisible()
    sessions.release()

    const refresh = await holdRoute(page, (url) => url.pathname === "/api/worktree", { method: "GET" })
    await settings.getByRole("tab", { name: "Preferences", exact: true }).click()
    await settings.getByRole("tab", { name: "Worktrees", exact: true }).click()
    await expect(settings.getByText("Workspace 1 session", { exact: true })).toBeVisible()
    refresh.release()
  })

  test("extensions", async ({ page }) => {
    const { settings } = await open(page, { mcp: [{ name: "demo-mcp", status: { status: "connected" } }] })
    const mcp = await holdRoute(page, (url) => url.pathname === "/api/mcp")
    await settings.getByRole("tab", { name: "Extensions", exact: true }).click()
    await mcp.arrived
    await expect(settings.getByRole("heading", { name: "Extensions", exact: true })).toBeVisible()
    await expect(settings.getByRole("button", { name: "Back to app" })).toBeVisible()
    mcp.release()
    await settings.getByRole("tab", { name: "MCPs", exact: true }).click()
    await expect(settings.getByRole("switch", { name: "demo-mcp" })).toBeChecked()
  })

  test("about identifies Omnixa, its repository, maintainers and upstream", async ({ page }) => {
    const { settings } = await open(page)
    await settings.getByRole("tab", { name: "About", exact: true }).click()
    await expect(settings.getByText("Released under the MIT License", { exact: true })).toBeVisible()
    await expect(settings.getByRole("link", { name: "keerzzz/Omnixa", exact: true })).toHaveAttribute(
      "href",
      "https://github.com/keerzzz/Omnixa",
    )
    await expect(settings.getByRole("link", { name: "keerzzz", exact: true })).toHaveAttribute(
      "href",
      "https://github.com/keerzzz",
    )
    await expect(settings.getByRole("link", { name: "View project contributors", exact: true })).toHaveAttribute(
      "href",
      "https://github.com/keerzzz/Omnixa/graphs/contributors",
    )
    await expect(settings.getByRole("link", { name: "OpenCode", exact: true })).toHaveAttribute(
      "href",
      "https://github.com/anomalyco/opencode",
    )
    await expect(settings.getByRole("button", { name: "Third-party notices", exact: true })).toBeVisible()
    await expect(settings.getByRole("button", { name: "Back to app" })).toBeVisible()
  })
})

test("worktrees follow inventory events, wait for session counts, and delete by project", async ({ page }) => {
  const empty = `${directory}/empty-workspace`
  const discovered = `${directory}/discovered-workspace`

  const inventory: WorktreeDirectory[] = [
    { directory },
    ...[...sandboxes, empty].map((item) => ({ directory: item, strategy: "git" })),
  ]

  const view = await open(page, {
    project: { sandboxes: [...sandboxes, empty] },
    worktrees: () => inventory,
    onWorktreeRemove: (body) => {
      inventory.splice(
        inventory.findIndex((item) => item.directory === body.directory),
        1,
      )
    },
  })

  const settings = view.settings

  // Holding every directory would fill the request budget; hold only the worktree without sessions.
  const sessions = await holdRoute(
    page,
    (url) => url.pathname === "/api/session" && url.searchParams.get("directory") === empty,
  )

  await settings.getByRole("tab", { name: "Worktrees", exact: true }).click()
  const row = settings.locator(".settings-workspaces-row").filter({ has: page.getByLabel(empty, { exact: true }) })
  await expect(row).toContainText("Loading messages")
  await settings.getByRole("button", { name: "More options", exact: true }).click()
  await expect(page.getByRole("menuitem", { name: "Delete worktrees without sessions", exact: true })).toHaveCount(0)
  await page.keyboard.press("Escape")
  sessions.release()
  await expect(row).toContainText("0 sessions")

  const listed = page.waitForResponse(
    (response) => new URL(response.url()).pathname === "/api/worktree" && response.request().method() === "GET",
  )

  const read = page.waitForResponse((response) => {
    const url = new URL(response.url())

    return url.pathname === "/api/session" && url.searchParams.get("directory") === discovered
  })

  // Home never listed this session, so only the new worktree's directory read can show it.
  view.sessions.push(session({ id: "ses_discovered", directory: discovered, title: "Discovered session", projectID }))
  inventory.push({ directory: discovered, strategy: "git" })
  // SAFETY: a worktree.updated event carries only the project ID, which is all the app reads from it.
  await view.push([
    { id: "evt_settings_worktree_updated", created: Date.now(), type: "worktree.updated", data: { projectID } },
  ] as OmnixaEvent[])
  expect((await listed).ok()).toBe(true)
  await expect(settings.getByText(discovered, { exact: true })).toBeVisible()
  expect((await read).ok()).toBe(true)
  await expect(settings.getByText("Discovered session", { exact: true })).toBeVisible()

  await openProject(page)
  await settings.getByRole("tab", { name: "Worktrees", exact: true }).click()
  await settings.getByRole("button", { name: "Delete “workspace-1”?", exact: true }).click()

  const deleting = page.waitForRequest(
    (request) => new URL(request.url()).pathname === "/api/worktree" && request.method() === "DELETE",
  )

  await page
    .getByRole("dialog", { name: "Delete “workspace-1”?", exact: true })
    .getByRole("button", { name: "Delete worktree", exact: true })
    .click()
  const request = await deleting
  expect(new URL(request.url()).searchParams.has("location[directory]")).toBe(false)
  expect(request.postDataJSON()).toEqual({ projectID, directory: sandboxes[0], force: true })
  await expect(settings.getByText("13 worktrees", { exact: true })).toBeVisible()
  await settings.getByRole("button", { name: "Back to projects", exact: true }).click()
  await settings.getByRole("tab", { name: "Worktrees", exact: true }).click()
  await expect(settings.getByText("13 worktrees", { exact: true })).toBeVisible()
  await expect(settings.getByLabel(sandboxes[0]!, { exact: true })).toHaveCount(0)
})

test.describe("worktrees prefetch", () => {
  const other = project({ id: "proj_other", directory: "/repo/other", name: "Other project" })

  for (const interaction of ["hover", "focus"] as const) {
    test(`project Worktrees ${interaction} prefetches only its inventory and reuses the request`, async ({ page }) => {
      const { settings } = await open(page)
      await page.route(
        (url) => url.pathname === "/api/project",
        (route) => route.fulfill({ json: [project({ id: projectID, directory, sandboxes }), other] }),
      )
      const refreshes: string[] = []
      const sessions: string[] = []
      page.on("request", (request) => {
        const url = new URL(request.url())

        if (url.pathname === "/api/worktree/refresh") refreshes.push(request.postDataJSON().projectID)

        if (url.pathname === "/api/session" && url.searchParams.has("directory"))
          sessions.push(url.searchParams.get("directory")!)
      })
      await openProject(page)
      const inventory = await holdRoute(page, (url) => url.pathname === "/api/worktree", { method: "GET" })
      const calls = () => inventory.requests.map((request) => new URL(request.url()).searchParams.get("projectID"))
      const worktrees = settings.getByRole("tab", { name: "Worktrees", exact: true })
      await expect(worktrees).toBeEnabled()
      await worktrees[interaction]()
      await inventory.arrived
      await expect(worktrees).toHaveAttribute("aria-selected", "false")
      expect(calls()).toEqual([projectID])
      expect(sessions).toEqual([])

      if (interaction === "hover") {
        const finished = page.waitForEvent(
          "requestfinished",
          (request) => new URL(request.url()).pathname === "/api/worktree",
        )

        inventory.release()
        await finished
      }

      await worktrees.click()
      await expect(worktrees).toHaveAttribute("aria-selected", "true")
      inventory.release()
      await expect(settings.getByText("12 worktrees", { exact: true })).toBeVisible()
      expect(calls()).toEqual([projectID])
      expect(refreshes).toEqual([projectID])
      await expect.poll(() => sessions.toSorted()).toEqual(sandboxes.toSorted())
    })
  }

  test("server Worktrees hover only prefetches metadata", async ({ page }) => {
    const { settings } = await open(page)

    const calls = { projects: 0, worktrees: new Array<string>(), refreshes: new Array<string>() }

    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/worktree/refresh")
        calls.refreshes.push(request.postDataJSON().projectID)
    })
    await page.route(
      (url) => url.pathname === "/api/project",
      async (route) => {
        calls.projects += 1
        await route.fulfill({ json: [project({ id: projectID, directory, sandboxes }), other] })
      },
    )
    await page.route(
      (url) => url.pathname === "/api/worktree",
      async (route) => {
        const requested = new URL(route.request().url()).searchParams.get("projectID") ?? ""
        calls.worktrees.push(requested)

        if (requested === other.id) return route.fulfill({ json: [{ directory: other.worktree }] })
        await route.fallback()
      },
    )
    const worktrees = settings.getByRole("tab", { name: "Worktrees", exact: true })

    const fetched = page.waitForEvent(
      "requestfinished",
      (request) => new URL(request.url()).pathname === "/api/project",
    )

    await worktrees.hover()
    await fetched
    await worktrees.focus()
    await expect(worktrees).toHaveAttribute("aria-selected", "false")
    expect(calls).toEqual({ projects: 1, worktrees: [], refreshes: [] })

    await worktrees.click()
    await expect(settings.getByText("12 worktrees", { exact: true })).toBeVisible()
    expect(calls.projects).toBe(1)
    expect(calls.worktrees.toSorted()).toEqual([projectID, other.id].toSorted())
    expect(calls.refreshes).toEqual([])
  })
})

const lsp: ConfigEntry[] = [
  {
    type: "document",
    path: "/config/omnixa.json",
    info: { lsp: { typescript: { command: ["typescript-language-server", "--stdio"], extensions: [".ts", ".tsx"] } } },
  },
  {
    type: "document",
    path: `${directory}/omnixa.jsonc`,
    info: { lsp: { typescript: { disabled: true }, rust: { command: ["rust-analyzer"], extensions: [".rs"] } } },
  },
]

for (const row of ["configured", "disabled", "failure"] as const) {
  test(`project LSPs: ${row}`, async ({ page }) => {
    const { settings } = await open(page)
    await openProject(page)
    await settings.getByRole("tab", { name: "Extensions", exact: true }).click()
    const state = { fail: row === "failure" }
    const gate = Promise.withResolvers<void>()
    await page.route(
      (url) => url.pathname === "/api/config",
      async (route) => {
        await gate.promise

        if (state.fail) return route.fulfill({ status: 404, json: {} })
        await route.fulfill({ json: row === "disabled" ? [{ type: "document", info: { lsp: false } }] : lsp })
      },
    )
    const requested = page.waitForRequest((request) => new URL(request.url()).pathname === "/api/config")
    await settings.getByRole("tab", { name: "LSPs", exact: true }).click()
    expect(new URL((await requested).url()).searchParams.get("location[directory]")).toBe(directory)
    const panel = settings.getByRole("tabpanel", { name: "LSPs", exact: true })
    await expect(panel.getByText("Loading", { exact: true })).toBeVisible()
    gate.resolve()

    if (row === "disabled") {
      await expect(panel.getByText("Language servers disabled", { exact: true })).toBeVisible()
      await expect(panel.locator(".project-settings-extension-row")).toHaveCount(0)

      return
    }

    if (row === "failure") {
      await expect(panel.getByText("Could not load language server configuration", { exact: true })).toBeVisible()
      state.fail = false
      await panel.getByRole("button", { name: "Retry", exact: true }).click()
    }

    const rows = panel.locator(".project-settings-extension-row")
    await expect(rows.filter({ hasText: "typescript" })).toContainText("Disabled in config")
    await expect(rows.filter({ hasText: "typescript" })).toContainText(".ts, .tsx")
    await expect(rows.filter({ hasText: "rust" })).toContainText("Enabled in config")
    await expect(panel.getByRole("switch")).toHaveCount(0)
  })
}

for (const row of [
  {
    name: "custom IDs with zero-priced models remain connected",
    cost: { input: 0, output: 0 },
    metadata: { quote: { status: "free" } },
    connections: [],
    tag: "Config",
  },
  {
    name: "custom IDs with unknown prices keep their API key connections",
    cost: undefined,
    metadata: { quote: { status: "unknown" } },
    connections: [{ type: "credential", id: "cred_v1", label: "API key", method: "key" }],
    tag: "API key",
  },
  {
    name: "custom IDs with paid models keep their OAuth accounts",
    cost: { input: 3, output: 1 },
    metadata: undefined,
    connections: [{ type: "credential", id: "cred_account", label: "Gateway account", method: "oauth" }],
    tag: "Account",
  },
]) {
  test(`providers: ${row.name}`, async ({ page }) => {
    const { settings } = await open(page, {
      provider: {
        all: ["omnixa", "omnixa-go"].map((id) => ({
          id,
          integrationID: "gateway-auth",
          name: `Local ${id} gateway`,
          models: {
            "custom-model": {
              id: "custom-model",
              name: "Custom model",
              cost: row.cost,
              metadata: row.metadata,
            },
          },
        })),
        connected: ["omnixa", "omnixa-go"],
        default: {},
      },
      integrations: [
        {
          id: "gateway-auth",
          name: "Gateway authentication",
          methods: [
            { id: "gateway-oauth", type: "oauth", label: "Gateway account" },
            { type: "key", label: "API key" },
          ],
          connections: row.connections,
        },
        { id: "anthropic", name: "Anthropic", methods: [{ type: "key" }], connections: [] },
      ],
    })

    await settings.getByRole("tab", { name: "Providers", exact: true }).click()
    await expect(settings.getByRole("heading", { name: "Popular providers" })).toBeVisible()
    const connected = settings.locator('[data-component="connected-providers-section"]')

    await expect(connected.locator(".settings-provider-name")).toHaveText([
      "Local omnixa gateway",
      "Local omnixa-go gateway",
    ])
    await expect(connected.locator(".settings-provider-main").getByText(row.tag, { exact: true })).toHaveCount(2)
    const popularSection = settings.getByRole("region", { name: "Popular providers", exact: true })
    await expect(popularSection.locator(".settings-provider-name")).toHaveText(["Anthropic"])
    await expect(popularSection.getByRole("tablist", { name: "Provider categories", exact: true })).toHaveCount(0)
  })
}

for (const method of ["key", "oauth"] as const) {
  test(`providers: ${method} authentication retries catalog refresh without reconnecting or first-run onboarding`, async ({
    page,
  }) => {
    const state = {
      connected: false,
      fail: true,
      connects: new Array<{ integrationID: string; body: unknown }>(),
      reads: new Array<string>(),
    }
    const connections: Array<{ type: "credential"; id: string; label: string; method: "key"; active: boolean }> = []
    const { settings } = await open(page, {
      provider: () => ({
        all: [
          {
            id: "omnixa",
            name: "Local gateway",
            models: { local: { id: "local", name: "Local model", cost: { input: 0, output: 0 } } },
          },
          ...(state.connected
            ? [
                {
                  id: "cloud-models",
                  integrationID: "anthropic",
                  name: "Cloud models",
                  models: {
                    cloud: { id: "cloud", name: "Cloud model" },
                    hidden: { id: "hidden", name: "Previously hidden cloud model" },
                  },
                },
              ]
            : []),
        ],
        connected: state.connected ? ["omnixa", "cloud-models"] : ["omnixa"],
        default: {},
      }),
      integrations: [
        {
          id: "anthropic",
          name: "Anthropic",
          methods:
            method === "oauth"
              ? [{ id: "provider-oauth", type: "oauth", label: "Provider account" }]
              : [{ type: "key" }],
          connections,
        },
      ],
      seed: {
        storage: {
          "omnixa.global.dat:model": {
            user: [{ providerID: "cloud-models", modelID: "hidden", visibility: "hide", favorite: true }],
            recent: [{ providerID: "cloud-models", modelID: "hidden" }],
            variant: { "cloud-models/hidden": "high" },
          },
        },
      },
      onConnectKey: (input) => {
        state.connects.push(input)
        state.connected = true
        connections.push({ type: "credential", id: "cloud-key", label: "Cloud key", method: "key", active: true })
      },
      onIntegrationOAuth: (input) => {
        state.connects.push(input)

        return { url: "https://auth.example.test/authorize" }
      },
    })
    await settings.getByRole("tab", { name: "Providers", exact: true }).click()
    await expect(settings.getByText("Local gateway", { exact: true })).toBeVisible()
    await page.route(
      (url) => ["/api/integration", "/api/provider", "/api/model"].includes(url.pathname),
      async (route) => {
        const url = new URL(route.request().url())
        state.reads.push(url.pathname + (url.searchParams.has("scope[providerID]") ? "?scope" : ""))

        if (state.fail && new URL(route.request().url()).pathname === "/api/model")
          return route.fulfill({
            status: 400,
            json: { _tag: "InvalidRequestError", message: "Model catalog unavailable" },
          })
        await route.fallback()
      },
    )
    await page.route(
      (url) => url.pathname === "/api/integration/anthropic/connect/oauth/con_mock_1",
      async (route) => {
        state.connected = true
        await route.fulfill({
          json: {
            location: { directory },
            data: { status: "complete", time: { created: 1, expires: 2 } },
          },
        })
      },
    )
    await settings.locator(".settings-provider-row").filter({ hasText: "Anthropic" }).getByRole("button").click()
    const connection = page.getByRole("dialog", { name: "Connect Anthropic", exact: true })

    if (method === "key") {
      await connection.getByRole("textbox", { name: "Account label (optional)", exact: true }).fill("Work account")
      await connection.locator('[data-input="provider-api-key"]').fill("keeper-key")
      await connection.getByRole("button", { name: "Continue", exact: true }).click()
    }

    await expect(connection.getByRole("alert")).toContainText("Connected, but could not refresh providers and models:")
    expect(state.connects).toHaveLength(1)
    expect(state.connects[0]?.integrationID).toBe("anthropic")
    expect(state.connects[0]?.body).toMatchObject(
      method === "oauth" ? { methodID: "provider-oauth" } : { key: "keeper-key", label: "Work account" },
    )
    if (method === "key") {
      const submission = state.connects[0]?.body
      expect(submission).toMatchObject({ submissionID: expect.any(String) })
      await page.getByRole("button", { name: "Close", exact: true }).click()
      await expect(connection).toHaveCount(0)
      await settings.getByRole("button", { name: "Manage Cloud models accounts", exact: true }).click()
      await page.getByRole("menuitem", { name: "Add account", exact: true }).click()
      await expect(connection.getByRole("alert")).toContainText(
        "Connected, but could not refresh providers and models:",
      )
      await expect(connection.locator('[data-input="provider-api-key"]')).toHaveCount(0)
      expect(state.connects).toHaveLength(1)
    }
    state.fail = false
    if (method === "key") {
      const restore = await page.evaluateHandle(() => {
        const storage = Object.getOwnPropertyDescriptor(Storage.prototype, "setItem")
        if (!storage) throw new Error("Storage setItem descriptor is unavailable")
        Object.defineProperty(Storage.prototype, "setItem", {
          ...storage,
          value: function (key: string, value: string) {
            if (key.includes("provider-key-anthropic.v1") && value === "{}")
              throw new DOMException("Receipt cleanup failed", "QuotaExceededError")
            storage.value.call(this, key, value)
          },
        })
        return () => {
          Object.defineProperty(Storage.prototype, "setItem", storage)
        }
      })
      try {
        const readsBeforeRetry = state.reads.filter((path) => path === "/api/model").length
        await connection.getByRole("button", { name: "Try again", exact: true }).click()
        await expect(connection.getByRole("alert")).toContainText("Persistent storage is unavailable")
        expect(state.reads.filter((path) => path === "/api/model")).toHaveLength(readsBeforeRetry + 1)
        await expect(connection.locator('[data-input="provider-api-key"]')).toHaveCount(0)
        expect(state.connects).toHaveLength(1)
      } finally {
        await restore.evaluate((restore) => restore())
      }
      await page.getByRole("button", { name: "Close", exact: true }).click()
      await settings.getByRole("button", { name: "Manage Cloud models accounts", exact: true }).click()
      await page.getByRole("menuitem", { name: "Add account", exact: true }).click()
    }
    if (method === "oauth") await connection.getByRole("button", { name: "Try again", exact: true }).click()
    await expect(page.getByRole("dialog")).toHaveCount(0)
    expect(state.connects).toHaveLength(1)
    if (method === "oauth") expect(state.reads.filter((path) => path === "/api/model")).toHaveLength(2)
    await expect(settings.getByText("Cloud models", { exact: true })).toBeVisible()
    await settings.getByRole("tab", { name: "Models", exact: true }).click()
    const model = settings
      .locator('[data-component="settings-row"]')
      .filter({ has: page.getByRole("switch", { name: "Cloud model", exact: true }) })
    await expect(model.locator('[data-slot="settings-row-title"]')).toBeVisible()
    await expect(model.getByRole("switch")).toBeEnabled()
    await expect(model.getByRole("switch")).toBeChecked()
    const hidden = settings.getByRole("switch", { name: "Previously hidden cloud model", exact: true })
    await expect(hidden).not.toBeChecked()
    await page.reload()
    await expect(hidden).not.toBeChecked()
    expect(
      await page.evaluate(() => JSON.parse(localStorage.getItem("omnixa.global.dat:model") ?? "{}")),
    ).toMatchObject({
      user: expect.arrayContaining([
        { providerID: "cloud-models", modelID: "hidden", visibility: "hide", favorite: true },
      ]),
      recent: [{ providerID: "cloud-models", modelID: "hidden" }],
      variant: { "cloud-models/hidden": "high" },
    })
  })
}

test("providers: an uncertain Key submission can explicitly start a new connection without deleting the saved account", async ({
  page,
}) => {
  const requests: Integration.KeyInput[] = []
  const saved = new Map<string, Integration.KeyInput>()
  const connections: Array<{ type: "credential"; id: string; label: string; method: "key"; active: boolean }> = []
  const { settings } = await open(page, {
    provider: () => ({
      all: [
        { id: "omnixa", name: "Local gateway", models: { local: { id: "local", name: "Local model" } } },
        ...(connections.length
          ? [{ id: "anthropic", name: "Anthropic", models: { cloud: { id: "cloud", name: "Cloud model" } } }]
          : []),
      ],
      connected: connections.length ? ["omnixa", "anthropic"] : ["omnixa"],
      default: {},
    }),
    integrations: [{ id: "anthropic", name: "Anthropic", methods: [{ type: "key" }], connections }],
    onConnectKey: (input) => {
      const body = Schema.decodeUnknownSync(Integration.KeyInput)(input.body)
      requests.push(body)
      const previous = saved.get(body.submissionID)
      if (previous && previous.key !== body.key)
        return {
          status: 400,
          body: Schema.encodeSync(InvalidRequestError)(
            new InvalidRequestError({
              kind: "integration_submission",
              message: "This submission already saved a different API key",
            }),
          ),
        }
      if (!previous) {
        saved.set(body.submissionID, body)
        connections.push({
          type: "credential",
          id: "account-" + saved.size,
          label: body.label!,
          method: "key",
          active: saved.size === 1,
        })
      }
      if (saved.size === 1)
        return {
          status: 503,
          body: Schema.encodeSync(ServiceUnavailableError)(
            new ServiceUnavailableError({
              service: "integration.connect.key",
              message: "The connection response was lost",
            }),
          ),
        }
      return {
        status: 200,
        body: {
          location: { directory },
          data: {
            submissionID: body.submissionID,
            connection: { type: "credential", id: "account-2" },
            stage: "complete",
          },
        },
      }
    },
  })
  await settings.getByRole("tab", { name: "Providers", exact: true }).click()
  await settings.locator(".settings-provider-row").filter({ hasText: "Anthropic" }).getByRole("button").click()
  const connection = page.getByRole("dialog", { name: "Connect Anthropic", exact: true })
  const key = connection.locator('[data-input="provider-api-key"]')
  const accountLabel = connection.getByRole("textbox", { name: "Account label (optional)", exact: true })
  await expect(accountLabel).toHaveValue("")
  await expect(accountLabel).toHaveAttribute("placeholder", "Account 1")
  await key.fill("keeper-account-a")
  await connection.getByRole("button", { name: "Continue", exact: true }).click()
  await expect(connection.getByRole("alert")).toHaveText("Authorization failed: UnexpectedStatus: 503")
  expect(requests).toHaveLength(1)
  expect(requests[0].label).toBe("Account 1")
  expect(connections.map((item) => item.id)).toEqual(["account-1"])
  await connection.getByRole("button", { name: "Try again", exact: true }).click()
  await expect(key).toHaveValue("")
  await expect(accountLabel).toHaveValue("Account 1")
  await expect(accountLabel).toBeDisabled()
  await key.fill("keeper-account-b")
  await connection.getByRole("button", { name: "Continue", exact: true }).click()
  await expect(connection.getByRole("alert")).toContainText("This submission already saved a different API key")
  expect(requests.map((item) => item.submissionID)).toEqual([requests[0].submissionID, requests[0].submissionID])
  expect(connections.map((item) => item.id)).toEqual(["account-1"])
  await expect(
    connection.getByText(
      "The previous connection may already be saved. Starting again keeps it and begins a new submission.",
      { exact: true },
    ),
  ).toBeVisible()
  await connection.getByRole("button", { name: "Start a new connection", exact: true }).click()
  await expect(key).toHaveValue("")
  await expect(key).toBeEnabled()
  await expect(accountLabel).toBeEnabled()
  await expect(accountLabel).toHaveValue("")
  await expect(accountLabel).toHaveAttribute("placeholder", "Account 2")
  expect(requests).toHaveLength(2)
  expect(connections.map((item) => item.id)).toEqual(["account-1"])
  await key.fill("keeper-account-b")
  await connection.getByRole("button", { name: "Continue", exact: true }).click()
  await expect(connection).toHaveCount(0)
  expect(requests).toHaveLength(3)
  expect(requests[2].submissionID).not.toBe(requests[0].submissionID)
  expect(saved.size).toBe(2)
  expect(connections).toEqual([
    { type: "credential", id: "account-1", label: "Account 1", method: "key", active: true },
    { type: "credential", id: "account-2", label: "Account 2", method: "key", active: false },
  ])
  await settings.getByRole("button", { name: "Manage Anthropic accounts", exact: true }).click()
  await expect(page.getByRole("menuitemradio", { name: "Account 1", exact: true })).toBeChecked()
  await expect(page.getByRole("menuitemradio", { name: "Account 2", exact: true })).not.toBeChecked()
})

for (const method of ["key", "code"] as const) {
  test(`providers: ${method} authentication owns one pending submission across method changes`, async ({ page }) => {
    const pending = Promise.withResolvers<void>()
    const started = Promise.withResolvers<void>()
    const state = {
      connected: false,
      keys: new Array<{ integrationID: string; body: unknown }>(),
      starts: new Array<{ integrationID: string; directory: string; body: unknown }>(),
      completes: new Array<{ integrationID: string; attemptID: string; directory: string; body: unknown }>(),
      canceled: new Array<string>(),
    }
    page.on("request", (request) => {
      if (request.method() === "DELETE" && /\/connect\/oauth\//.test(new URL(request.url()).pathname))
        state.canceled.push(new URL(request.url()).pathname.split("/").at(-1)!)
    })
    const { settings } = await open(page, {
      provider: () => ({
        all: [
          { id: "omnixa", name: "Local gateway", models: { local: { id: "local", name: "Local model" } } },
          ...(state.connected
            ? [{ id: "anthropic", name: "Anthropic", models: { cloud: { id: "cloud", name: "Cloud model" } } }]
            : []),
        ],
        connected: state.connected ? ["omnixa", "anthropic"] : ["omnixa"],
        default: {},
      }),
      integrations: [
        {
          id: "anthropic",
          name: "Anthropic",
          methods: [
            { type: "key", label: "API key" },
            { id: "manual-code", type: "oauth", label: "Manual account" },
            { id: "another-account", type: "oauth", label: "Another account" },
          ],
          connections: [],
        },
      ],
      onConnectKey: async (input) => {
        state.keys.push(input)
        state.connected = true
        started.resolve()
        await pending.promise
      },
      onIntegrationOAuth: (input) => {
        state.starts.push(input)

        return { url: "https://auth.example.test/authorize", mode: "code" }
      },
      onIntegrationOAuthComplete: async (input) => {
        state.completes.push(input)
        state.connected = true

        if (method === "code" && state.completes.length === 1) {
          started.resolve()
          await pending.promise
        }
      },
    })
    await settings.getByRole("tab", { name: "Providers", exact: true }).click()
    await settings.locator(".settings-provider-row").filter({ hasText: "Anthropic" }).getByRole("button").click()
    const connection = page.getByRole("dialog", { name: "Connect Anthropic", exact: true })
    await connection
      .getByRole("button", { name: method === "key" ? "API key Browser" : "Manual account", exact: true })
      .click()
    const input = connection.getByLabel(method === "key" ? "Anthropic API key" : "Manual account authorization code", {
      exact: true,
    })
    await input.fill("first-secret")
    const firstPath =
      method === "key"
        ? "/api/integration/anthropic/connect/key"
        : "/api/integration/anthropic/connect/oauth/con_mock_1/complete"
    const replied = page.waitForResponse(
      (response) => response.request().method() === "POST" && new URL(response.url()).pathname === firstPath,
    )
    await connection.getByRole("button", { name: "Continue", exact: true }).dblclick()
    await started.promise
    await expect(input).toBeDisabled()
    await expect(connection.getByRole("button", { name: "Continue", exact: true })).toBeDisabled()
    expect(method === "key" ? state.keys : state.completes).toHaveLength(1)

    await connection.getByRole("button", { name: "Navigate back", exact: true }).click()
    await connection.getByRole("button", { name: "Another account", exact: true }).click()
    const current = connection.getByLabel("Another account authorization code", { exact: true })
    await expect(current).toBeEnabled()
    await current.fill("current-secret")
    pending.resolve()
    await replied
    await expect(current).toHaveValue("current-secret")
    await expect(current).toBeEnabled()

    // Completing the selected attempt proves the late response did not finish the replacement flow.
    const currentAttempt = method === "key" ? "con_mock_1" : "con_mock_2"
    const completed = page.waitForRequest(
      (request) =>
        request.method() === "POST" &&
        new URL(request.url()).pathname === `/api/integration/anthropic/connect/oauth/${currentAttempt}/complete`,
    )
    await connection.getByRole("button", { name: "Continue", exact: true }).click()
    expect((await completed).postDataJSON()).toEqual({ code: "current-secret" })
    await expect(page.getByRole("dialog")).toHaveCount(0)
    expect(state.keys).toEqual(
      method === "key"
        ? [
            {
              integrationID: "anthropic",
              body: { key: "first-secret", label: "Account 1", submissionID: expect.stringMatching(/\S/) },
            },
          ]
        : [],
    )
    expect(state.starts.map((entry) => entry.body)).toEqual(
      method === "key"
        ? [{ methodID: "another-account" }]
        : [{ methodID: "manual-code" }, { methodID: "another-account" }],
    )
    expect(state.starts.every((entry) => entry.directory === directory)).toBe(true)
    expect(state.completes.map((entry) => ({ attemptID: entry.attemptID, body: entry.body }))).toEqual(
      method === "key"
        ? [{ attemptID: "con_mock_1", body: { code: "current-secret" } }]
        : [
            { attemptID: "con_mock_1", body: { code: "first-secret" } },
            { attemptID: "con_mock_2", body: { code: "current-secret" } },
          ],
    )
    expect(state.completes.every((entry) => entry.integrationID === "anthropic" && entry.directory === directory)).toBe(
      true,
    )
    expect(state.canceled).toEqual(method === "code" ? ["con_mock_1"] : [])
    await expect(settings.getByText("Anthropic", { exact: true })).toBeVisible()
  })
}

test("providers: transient manual-code completion errors retry the same OAuth attempt without reconnecting", async ({
  page,
}) => {
  const state = {
    connected: false,
    starts: new Array<{ integrationID: string; directory: string; body: unknown }>(),
    completes: new Array<{ integrationID: string; attemptID: string; directory: string; body: unknown }>(),
  }
  const { settings } = await open(page, {
    provider: () => ({
      all: [
        { id: "omnixa", name: "Local gateway", models: { local: { id: "local", name: "Local model" } } },
        ...(state.connected
          ? [{ id: "anthropic", name: "Anthropic", models: { cloud: { id: "cloud", name: "Cloud model" } } }]
          : []),
      ],
      connected: state.connected ? ["omnixa", "anthropic"] : ["omnixa"],
      default: {},
    }),
    integrations: [
      {
        id: "anthropic",
        name: "Anthropic",
        methods: [{ id: "manual-code", type: "oauth", label: "Manual account" }],
        connections: [],
      },
    ],
    onIntegrationOAuth: (input) => {
      state.starts.push(input)

      return { url: "https://auth.example.test/authorize", mode: "code" }
    },
    onIntegrationOAuthComplete: (input) => {
      state.completes.push(input)

      if (state.completes.length === 1)
        return { status: 503, body: { message: "Code completion temporarily unavailable" } }
      state.connected = true
      return undefined
    },
  })
  await settings.getByRole("tab", { name: "Providers", exact: true }).click()
  await settings.locator(".settings-provider-row").filter({ hasText: "Anthropic" }).getByRole("button").click()
  const connection = page.getByRole("dialog", { name: "Connect Anthropic", exact: true })
  const input = connection.getByLabel("Manual account authorization code", { exact: true })
  await input.fill("first-code")
  await connection.getByRole("button", { name: "Continue", exact: true }).click()
  await expect(connection.getByRole("alert")).toHaveText("UnexpectedStatus: 503")
  await expect(input).toHaveValue("first-code")
  await expect(input).toBeEnabled()
  await input.fill("accepted-code")
  await connection.getByRole("button", { name: "Continue", exact: true }).click()
  await expect(page.getByRole("dialog")).toHaveCount(0)
  expect(state.starts).toEqual([{ integrationID: "anthropic", directory, body: { methodID: "manual-code" } }])
  expect(state.completes).toEqual([
    { integrationID: "anthropic", attemptID: "con_mock_1", directory, body: { code: "first-code" } },
    { integrationID: "anthropic", attemptID: "con_mock_1", directory, body: { code: "accepted-code" } },
  ])
  await expect(settings.getByText("Anthropic", { exact: true })).toBeVisible()
})

test("providers: terminal manual-code failure cannot connect through a repeated completion acknowledgement", async ({
  page,
}) => {
  const state = {
    starts: new Array<{ integrationID: string; directory: string; body: unknown }>(),
    callbacks: new Array<{ integrationID: string; attemptID: string; directory: string; body: unknown }>(),
    completes: new Array<{ attemptID: string; body: unknown }>(),
    statuses: new Array<string>(),
    credentials: new Array<{ integrationID: string; attemptID: string }>(),
  }
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname.match(
      /^\/api\/integration\/anthropic\/connect\/oauth\/([^/]+)(\/complete)?$/,
    )

    if (!path) return
    if (request.method() === "GET" && !path[2]) state.statuses.push(path[1])
    if (request.method() === "POST" && path[2])
      state.completes.push({ attemptID: path[1], body: request.postDataJSON() })
  })
  const { settings } = await open(page, {
    provider: () => ({
      all: [
        { id: "omnixa", name: "Local gateway", models: { local: { id: "local", name: "Local model" } } },
        ...(state.credentials.length
          ? [{ id: "anthropic", name: "Anthropic", models: { cloud: { id: "cloud", name: "Cloud model" } } }]
          : []),
      ],
      connected: state.credentials.length ? ["omnixa", "anthropic"] : ["omnixa"],
      default: {},
    }),
    integrations: [
      {
        id: "anthropic",
        name: "Anthropic",
        methods: [{ id: "manual-code", type: "oauth", label: "Manual account" }],
        connections: [],
      },
    ],
    onIntegrationOAuth: (input) => {
      state.starts.push(input)

      return { url: "https://auth.example.test/authorize", mode: "code" }
    },
    onIntegrationOAuthComplete: (input) => {
      state.callbacks.push(input)

      if (input.attemptID === "con_mock_1")
        return {
          status: 400,
          body: { _tag: "InvalidRequestError", message: "Authentication failed", kind: "integration_authorization" },
          failed: "Provider rejected authorization code",
        }
      state.credentials.push({ integrationID: input.integrationID, attemptID: input.attemptID })
      return undefined
    },
  })
  await settings.getByRole("tab", { name: "Providers", exact: true }).click()
  await expect(settings.getByText("Local gateway", { exact: true })).toBeVisible()
  await settings.locator(".settings-provider-row").filter({ hasText: "Anthropic" }).getByRole("button").click()
  const connection = page.getByRole("dialog", { name: "Connect Anthropic", exact: true })
  const input = connection.getByLabel("Manual account authorization code", { exact: true })
  await input.fill("rejected-code")
  const failed = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/api/integration/anthropic/connect/oauth/con_mock_1/complete",
  )
  await connection.getByRole("button", { name: "Continue", exact: true }).click()
  expect((await failed).status()).toBe(400)
  await expect(connection.getByRole("alert")).toHaveText("Authentication failed")
  await expect(input).toBeEnabled()
  expect(state.credentials).toEqual([])
  await input.fill("ignored-code")
  const acknowledged = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/api/integration/anthropic/connect/oauth/con_mock_1/complete",
  )
  await connection.getByRole("button", { name: "Continue", exact: true }).click()
  expect((await acknowledged).status()).toBe(204)
  expect(state.callbacks).toEqual([
    { integrationID: "anthropic", attemptID: "con_mock_1", directory, body: { code: "rejected-code" } },
  ])
  expect(state.credentials).toEqual([])
  await expect.poll(() => state.statuses).toEqual(["con_mock_1"])
  await expect(connection.getByRole("alert")).toHaveText("Authorization failed: Provider rejected authorization code")
  await expect(
    settings.locator('[data-component="connected-providers-section"]').getByText("Anthropic", { exact: true }),
  ).toHaveCount(0)
  await connection.getByRole("button", { name: "Try again", exact: true }).click()
  await expect(input).toHaveValue("")
  await input.fill("accepted-code")
  await connection.getByRole("button", { name: "Continue", exact: true }).click()
  await expect(page.getByRole("dialog")).toHaveCount(0)
  expect(state.starts).toEqual([
    { integrationID: "anthropic", directory, body: { methodID: "manual-code" } },
    { integrationID: "anthropic", directory, body: { methodID: "manual-code" } },
  ])
  expect(state.completes).toEqual([
    { attemptID: "con_mock_1", body: { code: "rejected-code" } },
    { attemptID: "con_mock_1", body: { code: "ignored-code" } },
    { attemptID: "con_mock_2", body: { code: "accepted-code" } },
  ])
  expect(state.callbacks).toEqual([
    { integrationID: "anthropic", attemptID: "con_mock_1", directory, body: { code: "rejected-code" } },
    { integrationID: "anthropic", attemptID: "con_mock_2", directory, body: { code: "accepted-code" } },
  ])
  expect(state.credentials).toEqual([{ integrationID: "anthropic", attemptID: "con_mock_2" }])
  expect(state.statuses).toEqual(["con_mock_1", "con_mock_2"])
  await expect(
    settings.locator('[data-component="connected-providers-section"]').getByText("Anthropic", { exact: true }),
  ).toBeVisible()
})

test("providers: official catalog groups into 6 featured cards with category pills and widens custom dialog", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 860 })
  const integrations: Array<{
    id: string
    name: string
    methods: Array<{ type: "key" }>
    connections: Array<{ type: "credential"; id: string; label: string; method: "key" }>
  }> = [
    { id: "archived-relay", name: "Archived relay", methods: [{ type: "key" }], connections: [] },
    { id: "pending-relay", name: "Pending relay", methods: [{ type: "key" }], connections: [] },
    { id: "acme-official", name: "Acme Official", methods: [{ type: "key" }], connections: [] },
    { id: "ollama-cloud", name: "Ollama Cloud", methods: [{ type: "key" }], connections: [] },
    { id: "ollama", name: "Ollama", methods: [{ type: "key" }], connections: [] },
    { id: "groq", name: "Groq", methods: [{ type: "key" }], connections: [] },
    { id: "amazon-bedrock", name: "Amazon Bedrock", methods: [{ type: "key" }], connections: [] },
    { id: "deepseek", name: "DeepSeek", methods: [{ type: "key" }], connections: [] },
    { id: "vercel", name: "Vercel", methods: [{ type: "key" }], connections: [] },
    { id: "openrouter", name: "OpenRouter", methods: [{ type: "key" }], connections: [] },
    { id: "google", name: "Google", methods: [{ type: "key" }], connections: [] },
    { id: "openai", name: "OpenAI", methods: [{ type: "key" }], connections: [] },
    { id: "github-copilot", name: "GitHub Copilot", methods: [{ type: "key" }], connections: [] },
    { id: "anthropic", name: "Anthropic", methods: [{ type: "key" }], connections: [] },
  ]
  const { settings, push } = await open(page, {
    provider: {
      all: [],
      connected: [],
      default: {},
    },
    providerDefinitions: {
      targets: [],
      definitions: [
        {
          providerID: "archived-relay",
          source: { scope: "global", path: "/home/test/omnixa.jsonc" },
          definition: { name: "Archived relay", disabled: true },
          redactedPaths: [],
          inherited: [],
          connections: [],
        },
        {
          providerID: "pending-relay",
          source: { scope: "global", path: "/home/test/omnixa.jsonc" },
          definition: {
            name: "Pending relay",
            adoption: {
              phase: "draft",
              submissionID: "sub_pending_1",
              targetDefinitionDigest: "digest_1",
              stage: "credential",
              credentialAction: "create",
              activate: true,
              addedModelIDs: [],
            },
          },
          redactedPaths: [],
          inherited: [],
          connections: [],
        },
      ],
    },
    integrations,
  })

  await settings.getByRole("tab", { name: "Providers", exact: true }).click()
  const popularSection = settings.getByRole("region", { name: "Popular providers", exact: true })
  const tablist = popularSection.getByRole("tablist", { name: "Provider categories", exact: true })
  await expect(tablist).toBeVisible()

  // Defaults to the 6 featured cards in canonical order.
  const featuredTab = tablist.getByRole("tab", { name: /Featured/ })
  await expect(featuredTab).toHaveAttribute("aria-selected", "true")
  await expect(popularSection.locator(".settings-provider-name")).toHaveText([
    "Anthropic",
    "GitHub Copilot",
    "OpenAI",
    "Google",
    "OpenRouter",
    "Vercel",
  ])

  // Keyboard navigation switches to Direct models in unified tiered order.
  await featuredTab.focus()
  await featuredTab.press("ArrowRight")
  const directTab = tablist.getByRole("tab", { name: /Direct models/ })
  await expect(directTab).toHaveAttribute("aria-selected", "true")
  await expect(popularSection.locator(".settings-provider-name")).toHaveText([
    "Anthropic",
    "OpenAI",
    "Google",
    "DeepSeek",
  ])

  // Cloud includes hosted Ollama Cloud; Local keeps only local Ollama.
  await tablist.getByRole("tab", { name: /Cloud/ }).click()
  await expect(popularSection.locator(".settings-provider-name")).toHaveText([
    "GitHub Copilot",
    "Amazon Bedrock",
    "Ollama Cloud",
  ])

  // Disabled and pending-adoption custom definitions stay out of official cards while unknown official integrations remain in More.
  await tablist.getByRole("tab", { name: /More/ }).click()
  await expect(popularSection.locator(".settings-provider-name")).toHaveText(["Acme Official"])
  await tablist.getByRole("tab", { name: /All/ }).click()
  await expect(popularSection.getByText("Archived relay", { exact: true })).toHaveCount(0)
  await expect(popularSection.getByText("Pending relay", { exact: true })).toHaveCount(0)

  // Live catalog refresh preserves focus on an unchanged tab and restores focus to the fallback tab on removal.
  const localTab = tablist.getByRole("tab", { name: /Local/ })
  await localTab.click()
  await expect(localTab).toBeFocused()
  await expect(popularSection.locator(".settings-provider-name")).toHaveText(["Ollama"])
  integrations.push({ id: "xai", name: "xAI", methods: [{ type: "key" }], connections: [] })
  await push([
    { id: "evt_catalog_add", created: Date.now(), type: "integration.updated", location: { directory }, data: {} },
  ])
  await expect(directTab).toContainText("5")
  await expect(localTab).toBeFocused()
  await page.keyboard.press("End")
  await expect(tablist.getByRole("tab", { name: /All/ })).toHaveAttribute("aria-selected", "true")

  await localTab.click()
  await expect(localTab).toBeFocused()
  await popularSection.locator(".settings-provider-row").filter({ hasText: "Ollama" }).getByRole("button").click()
  await expect(page.getByRole("dialog", { name: "Connect Ollama", exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Close", exact: true }).click()
  await expect(page.getByRole("dialog")).toHaveCount(0)

  await localTab.click()
  await expect(localTab).toBeFocused()
  integrations.splice(
    integrations.findIndex((item) => item.id === "ollama"),
    1,
  )
  await push([
    { id: "evt_catalog_remove", created: Date.now(), type: "integration.updated", location: { directory }, data: {} },
  ])
  await expect(localTab).toHaveCount(0)
  await expect(featuredTab).toHaveAttribute("aria-selected", "true")
  await expect(featuredTab).toBeFocused()

  // Re-adding the removed category must keep the fallback tab selected and focused instead of snapping back.
  integrations.push({ id: "ollama", name: "Ollama", methods: [{ type: "key" }], connections: [] })
  await push([
    { id: "evt_catalog_readd", created: Date.now(), type: "integration.updated", location: { directory }, data: {} },
  ])
  await expect(localTab).toBeVisible()
  await expect(featuredTab).toHaveAttribute("aria-selected", "true")
  await expect(featuredTab).toBeFocused()

  // A popular integration with a stored credential must stay excluded rather than re-entering via fallbackPopular.
  const openaiEntry = integrations.find((item) => item.id === "openai")
  if (openaiEntry) {
    openaiEntry.connections = [{ type: "credential", id: "cred_openai", label: "OpenAI key", method: "key" }]
  }
  await push([
    { id: "evt_openai_cred", created: Date.now(), type: "integration.updated", location: { directory }, data: {} },
  ])
  await expect(popularSection.getByText("OpenAI", { exact: true })).toHaveCount(0)
  await tablist.getByRole("tab", { name: /All/ }).click()
  await expect(popularSection.getByText("OpenAI", { exact: true })).toHaveCount(0)

  // Show more providers uses the same unified catalog ordering and widens the _custom container.
  await popularSection.getByRole("button", { name: "Show more providers", exact: true }).click()
  const picker = page.getByRole("dialog", { name: "Connect provider", exact: true })
  await expect(picker).toBeVisible()
  const pickerButtons = picker.locator("[data-provider-id]")
  await expect(pickerButtons).toHaveCount(15)
  const orderedIDs = await pickerButtons.evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute("data-provider-id")),
  )
  expect(orderedIDs).toEqual([
    "anthropic",
    "github-copilot",
    "google",
    "openrouter",
    "vercel",
    "_custom",
    "deepseek",
    "xai",
    "amazon-bedrock",
    "ollama-cloud",
    "groq",
    "ollama",
    "acme-official",
    "archived-relay",
    "pending-relay",
  ])

  const pickerBox = await picker.boundingBox()
  expect(pickerBox?.width ?? 0).toBeLessThanOrEqual(650)

  await picker.locator('[data-provider-id="_custom"]').click()
  const customDialog = page.getByRole("dialog", { name: "Custom provider", exact: true })
  await expect(customDialog).toBeVisible()
  await expect(customDialog.getByRole("textbox", { name: "Base URL", exact: true })).toBeVisible()
  const protocols = customDialog.getByRole("radiogroup", { name: "API protocol" })
  await expect(protocols.getByRole("radio")).toHaveCount(4)
  for (const name of ["Chat Completions", "OpenAI Responses", "Anthropic Messages", "Google Gemini"]) {
    await expect(protocols.getByRole("radio", { name, exact: true })).toBeVisible()
  }
  const customBox = await customDialog.boundingBox()
  expect(customBox?.width ?? 0).toBeGreaterThan(700)
  expect(customBox?.height ?? 0).toBeGreaterThan(560)
})

test("providers: collapsing the entire category bar commits Featured fallback and cold definition reads withhold unclassified drafts", async ({
  page,
}) => {
  const path = "/home/test/.config/omnixa/omnixa.jsonc"
  const target = { scope: "global" as const, path, digest: "fixture", preferred: true, writable: true }
  const integrations = [
    { id: "anthropic", name: "Anthropic", methods: [{ type: "key" as const }], connections: [] },
    { id: "openai", name: "Work relay", methods: [{ type: "key" as const }], connections: [] },
    { id: "pending-relay", name: "Pending relay", methods: [{ type: "key" as const }], connections: [] },
    { id: "fixture-official", name: "Unknown official", methods: [{ type: "key" as const }], connections: [] },
  ]
  const { settings, push } = await open(page, {
    provider: { all: [], connected: [], default: {} },
    integrations,
    providerDefinitions: () => ({
      targets: [target],
      definitions: [
        {
          providerID: "openai",
          source: { scope: "global", path },
          target,
          definition: {
            name: "Work relay",
            adoption: {
              phase: "draft",
              stage: "credential",
              submissionID: "draft-openai-1",
              credentialAction: "create",
              activate: true,
              addedModelIDs: [],
              targetDefinitionDigest: "fixture",
            },
          },
          redactedPaths: [],
          inherited: [],
          connections: [],
        },
        {
          providerID: "pending-relay",
          source: { scope: "global", path },
          target,
          definition: {
            name: "Pending relay",
            adoption: {
              phase: "draft",
              stage: "credential",
              submissionID: "draft-cold-1",
              credentialAction: "create",
              activate: true,
              addedModelIDs: [],
              targetDefinitionDigest: "fixture",
            },
          },
          redactedPaths: [],
          inherited: [],
          connections: [],
        },
      ],
    }),
  })
  let failDefinitions = true
  const definitionStatuses: number[] = []
  page.on("response", (response) => {
    if (new URL(response.url()).pathname === "/api/provider/definition" && response.request().method() === "GET") {
      definitionStatuses.push(response.status())
    }
  })
  await page.route("**/api/provider/definition*", async (route) => {
    if (!failDefinitions || route.request().method() !== "GET") return route.fallback()
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify(
        Schema.encodeSync(ServiceUnavailableError)(
          new ServiceUnavailableError({ message: "Temporary read failure", service: "provider.definition" }),
        ),
      ),
    })
  })
  const hold = await holdRoute(page, (url) => url.pathname === "/api/provider/definition", { method: "GET" })
  const region = settings.getByRole("region", { name: "Popular providers", exact: true })
  const tablist = region.getByRole("tablist", { name: "Provider categories", exact: true })
  const cards = region.locator(".settings-provider-name")
  const workRelayConnect = region
    .locator(".settings-provider-row")
    .filter({ hasText: "Work relay" })
    .getByRole("button")
  const anthropicConnect = region.locator(".settings-provider-row").filter({ hasText: "Anthropic" }).getByRole("button")
  try {
    await settings.getByRole("tab", { name: "Providers", exact: true }).click()
    await hold.arrived
    // Known built-in cards render while Connect stays disabled until definitions determine suspended drafts.
    await expect(cards).toHaveText(["Anthropic", "Work relay"])
    await expect(workRelayConnect).toBeDisabled()
    await expect(anthropicConnect).toBeDisabled()
    await expect(tablist).toHaveCount(0)
    await expect(region.getByText("Pending relay", { exact: true })).toHaveCount(0)
  } finally {
    hold.release()
  }

  // A 503 failure must keep ordinary Connect disabled and preserve Refresh definitions until a usable list loads.
  await expect(settings.getByRole("alert")).toBeVisible()
  await expect(workRelayConnect).toBeDisabled()
  await expect(anthropicConnect).toBeDisabled()
  await expect(region.getByText("Pending relay", { exact: true })).toHaveCount(0)

  failDefinitions = false
  await settings.getByRole("button", { name: "Refresh definitions", exact: true }).click()

  // Once definitions resolve, both drafts stay in Saved provider definitions and normal Connect buttons enable.
  await expect(settings.getByRole("button", { name: "Edit Work relay", exact: true })).toBeVisible()
  await expect(settings.getByRole("button", { name: "Edit Pending relay", exact: true })).toBeVisible()
  await expect(settings.getByRole("alert")).toHaveCount(0)
  expect(definitionStatuses).toEqual([503, 200])
  await page.unroute("**/api/provider/definition*")
  await expect(region.getByText("Work relay", { exact: true })).toHaveCount(0)
  await expect(anthropicConnect).toBeEnabled()
  const moreTab = tablist.getByRole("tab", { name: /^More/ })
  await moreTab.click()
  await expect(cards).toHaveText(["Unknown official"])
  await expect(region.getByText("Pending relay", { exact: true })).toHaveCount(0)

  // Removing the last non-featured provider hides the entire tablist and commits Featured so its return does not snap away.
  const showMore = region.getByRole("button", { name: "Show more providers", exact: true })
  await showMore.focus()
  await expect(showMore).toBeFocused()
  integrations.splice(
    integrations.findIndex((item) => item.id === "fixture-official"),
    1,
  )
  await push([
    {
      id: "evt_collapse_all_tabs",
      created: Date.now(),
      type: "integration.updated",
      location: { directory },
      data: {},
    },
  ])
  await expect(tablist).toHaveCount(0)
  await expect(cards).toHaveText(["Anthropic"])

  integrations.push({ id: "fixture-official", name: "Unknown official", methods: [{ type: "key" }], connections: [] })
  await push([
    { id: "evt_restore_tabs", created: Date.now(), type: "integration.updated", location: { directory }, data: {} },
  ])
  await expect(moreTab).toBeVisible()
  await expect(showMore).toBeFocused()
  await expect(tablist.getByRole("tab", { name: /^Featured/ })).toHaveAttribute("aria-selected", "true")
  await expect(cards).toHaveText(["Anthropic"])
})

test("providers: an initially empty connectable catalog lands on Featured 6 when official providers arrive", async ({
  page,
}) => {
  const integrations: Array<{
    id: string
    name: string
    methods: Array<{ type: "key" }>
    connections: Array<{ type: "credential"; id: string; label: string; method: "key" }>
  }> = [
    {
      id: "existing-only",
      name: "Existing",
      methods: [{ type: "key" }],
      connections: [{ type: "credential", id: "cred_existing", label: "Key", method: "key" }],
    },
  ]
  const { settings, push } = await open(page, {
    provider: {
      all: [{ id: "existing-only", name: "Existing", models: { m: { id: "m", name: "Model" } } }],
      connected: ["existing-only"],
      default: {},
    },
    integrations,
  })
  await settings.getByRole("tab", { name: "Providers", exact: true }).click()
  // Wait for the initial integration snapshot to finish loading before checking the empty connectable catalog.
  await expect(settings.getByRole("button", { name: "Manage Existing accounts", exact: true })).toBeVisible()
  const region = settings.getByRole("region", { name: "Popular providers", exact: true })
  const tablist = region.getByRole("tablist", { name: "Provider categories", exact: true })
  const cards = region.locator(".settings-provider-name")
  await expect(cards).toHaveCount(0)
  await expect(tablist).toHaveCount(0)

  integrations.push(
    { id: "anthropic", name: "Anthropic", methods: [{ type: "key" }], connections: [] },
    { id: "github-copilot", name: "GitHub Copilot", methods: [{ type: "key" }], connections: [] },
    { id: "openai", name: "OpenAI", methods: [{ type: "key" }], connections: [] },
    { id: "google", name: "Google", methods: [{ type: "key" }], connections: [] },
    { id: "openrouter", name: "OpenRouter", methods: [{ type: "key" }], connections: [] },
    { id: "vercel", name: "Vercel", methods: [{ type: "key" }], connections: [] },
    { id: "deepseek", name: "DeepSeek", methods: [{ type: "key" }], connections: [] },
    { id: "ollama", name: "Ollama", methods: [{ type: "key" }], connections: [] },
  )
  await push([
    { id: "evt_first_catalog", created: Date.now(), type: "integration.updated", location: { directory }, data: {} },
  ])
  await expect(tablist.getByRole("tab", { name: /^Featured/ })).toHaveAttribute("aria-selected", "true")
  await expect(cards).toHaveText(["Anthropic", "GitHub Copilot", "OpenAI", "Google", "OpenRouter", "Vercel"])
})

test("the add server dialog keeps focus above fullscreen settings", async ({ page }) => {
  await mockRemoteServer(page, { directory: "/remote/settings-demo" })
  const { settings } = await open(page)
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await settings.locator('[data-component="settings-nav-group-header"]').filter({ hasText: "Servers" }).hover()
  await settings.getByRole("button", { name: "Add server" }).click()

  const editor = page.getByRole("dialog", { name: "Add server" })
  await expect(editor.getByLabel("Pairing link", { exact: true })).toBeFocused()
  await expect(editor.getByPlaceholder("password")).toHaveCount(0)
  await editor.getByRole("button", { name: "Use password", exact: true }).click()
  await expect(editor.getByPlaceholder("username")).toHaveCount(0)
  const name = editor.getByPlaceholder("Localhost", { exact: true })
  await name.click()
  await name.fill("Remote")
  await page.keyboard.press("Tab")
  await expect(editor.getByPlaceholder("password")).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(editor).toBeHidden()
  await expect(settings).toBeVisible()
})

test("the add server dialog pairs from a one-time link and explains a spent one", async ({ page }) => {
  const paired = "http://127.0.0.1:4098"
  await mockRemoteServer(page, { directory: "/remote/settings-demo" })
  await mockOmnixaServer(page, {
    server: paired,
    directory: "/remote/paired",
    project: project({ id: "proj_paired", directory: "/remote/paired" }),
    provider: NO_PROVIDER,
    sessions: [],
    pageMessages: () => ({ items: [] }),
    password: "session-token",
    pairing: { code: "one-time-code", token: "session-token" },
  })
  const { settings } = await open(page)
  const link = `${paired}/auth/connect/one-time-code`

  const addServer = async () => {
    await settings.locator('[data-component="settings-nav-group-header"]').filter({ hasText: "Servers" }).hover()
    await settings.getByRole("button", { name: "Add server" }).click()
    const editor = page.getByRole("dialog", { name: "Add server" })
    await editor.getByLabel("Pairing link", { exact: true }).fill(link)
    await editor.getByRole("button", { name: "Add server", exact: true }).click()

    return editor
  }

  const added = await addServer()
  await expect(added).toBeHidden()
  await expect(settings.getByText(paired, { exact: true })).toBeVisible()
  await settings.getByRole("button", { name: "Back to settings" }).click()

  const spent = await addServer()
  await expect(spent.getByRole("alert")).toHaveText(
    "This pairing link expired or was already used. Run omnixa pair to get a new one.",
  )
})

test("a pairing code with several addresses keeps the first one that works with its token", async ({ page }) => {
  // Both addresses reach one server. The second spends the code first, so the first answers 401, and the token works on
  // it as on every address of that server.
  const first = "http://127.0.0.1:4098"
  const second = "http://127.0.0.1:4099"
  await mockRemoteServer(page, { directory: "/remote/settings-demo" })

  for (const [server, pairing] of [
    [first, { code: "spent-by-the-other-address", token: "session-token" }],
    [second, { code: "one-time-code", token: "session-token" }],
  ] as const) {
    await mockOmnixaServer(page, {
      server,
      directory: "/remote/paired",
      project: project({ id: "proj_paired", directory: "/remote/paired" }),
      provider: NO_PROVIDER,
      sessions: [],
      pageMessages: () => ({ items: [] }),
      password: "session-token",
      pairing,
    })
  }

  const { settings } = await open(page)
  await settings.locator('[data-component="settings-nav-group-header"]').filter({ hasText: "Servers" }).hover()
  await settings.getByRole("button", { name: "Add server" }).click()
  const editor = page.getByRole("dialog", { name: "Add server" })
  await editor
    .getByLabel("Pairing link", { exact: true })
    .fill(JSON.stringify({ code: "one-time-code", urls: [first, second] }))
  await editor.getByRole("button", { name: "Add server", exact: true }).click()

  await expect(editor).toBeHidden()
  await expect(settings.getByText(first, { exact: true })).toBeVisible()
  await expect(settings.getByText(second, { exact: true })).toHaveCount(0)
})

test("legacy vertical-tab settings keep one navigation and the existing Home layout", async ({ page }) => {
  const { settings } = await open(page, { seed: { settings: { appearance: { tabLayout: "vertical" } } } })

  await expect(settings.locator('[data-action="settings-tab-layout"]')).toHaveCount(0)
  await expect(page.locator('[data-slot="vertical-tabs-sidebar"]')).toHaveCount(0)
  await expect(page.locator('[data-slot="titlebar-v2"]')).toBeVisible()
  await page.reload()
  await expect(settings).toBeVisible()
  await expect(page.locator('[data-slot="vertical-tabs-sidebar"]')).toHaveCount(0)
  await expect(page.locator('[data-slot="titlebar-v2"]')).toBeVisible()
})

for (const viewport of [
  { name: "desktop", width: 1280, height: 720, bottom: false },
  { name: "mobile", width: 390, height: 844, bottom: true },
]) {
  test(`settings layout (${viewport.name}): every page scrolls inside its panel with room below`, async ({ page }) => {
    const { settings } = await open(page)
    await page.setViewportSize(viewport)
    const panel = settings.locator(".settings-content > .settings-panel:visible")
    const main = page.getByRole("main")

    if (viewport.bottom) {
      const toggle = settings.locator('[data-action="settings-mobile-titlebar-bottom"]')
      await toggle.locator('[data-slot="switch-control"]').click()
      await expect(toggle.getByRole("switch")).toBeChecked()
    }

    // Wheel over the outer gutter must not move the entire settings screen.
    await main.hover({ position: { x: 1, y: 200 } })
    await page.mouse.wheel(0, 10000)
    await expect(main).toHaveJSProperty("scrollTop", 0)

    const pages = [
      "Preferences",
      "Appearance",
      "Notifications",
      "Shortcuts",
      "Projects",
      "Worktrees",
      "Providers",
      "Models",
      "Extensions",
      "Server",
      "About",
    ]

    for (const [index, name] of pages.entries()) {
      if (viewport.width >= 816) await settings.getByRole("tab", { name, exact: true }).click()

      if (viewport.width < 816) {
        await settings.getByRole("button", { name: pages[Math.max(0, index - 1)], exact: true }).click()
        await page.getByRole("menuitemradio", { name, exact: true }).click()
      }

      if (name === "About") await expect(panel.getByText("Released under the MIT License")).toBeVisible()

      if (name !== "About")
        await expect(
          panel.getByRole("heading", { name: name === "Shortcuts" ? "Keyboard shortcuts" : name, exact: true }),
        ).toBeVisible()

      if (name === "Worktrees") {
        const last = settings.getByText("Workspace 12 session", { exact: true })
        await last.scrollIntoViewIfNeeded()
        await expect(last).toBeInViewport()

        if (!viewport.bottom) await expect(settings.getByRole("button", { name: "Back to app" })).toBeInViewport()
      }

      await panel.hover()
      await page.mouse.wheel(0, 10000)
      await expect
        .poll(() => panel.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop))
        .toBeLessThanOrEqual(1)
      await expect
        .poll(
          () =>
            panel.evaluate((element) => {
              const body = element.querySelector(".settings-tab-body, .settings-about-content")!

              return element.getBoundingClientRect().bottom - body.lastElementChild!.getBoundingClientRect().bottom
            }),
          { message: `${name} bottom clearance` },
        )
        .toBeGreaterThanOrEqual(viewport.bottom ? 119.5 : 79.5)
      await expect(main).toHaveJSProperty("scrollTop", 0)
      await expect
        .poll(() => main.evaluate((element) => element.scrollWidth - element.clientWidth))
        .toBeLessThanOrEqual(1)
    }
  })
}

test("extension center on web honors persisted localStorage enable state", async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem(
      "omnixa.web.gui-extensions.v1",
      JSON.stringify([{ id: "assistant-kb", enabled: false }]),
    )
  })
  const { settings } = await open(page)
  await settings.getByRole("tab", { name: "Extension center", exact: true }).click()
  const panel = settings.locator(".settings-content > .settings-panel:visible")
  await expect(panel.getByRole("heading", { name: "Extension center", exact: true })).toBeVisible()
  await expect(panel.locator('[data-component="settings-row"]').filter({ hasText: "assistant-kb" })).toContainText(
    "Disabled",
  )
  await expect(panel.locator('[data-component="settings-row"]').filter({ hasText: "assistant-memory" })).toContainText(
    "Active",
  )
})

test("routing: dedicated tab renders read-only default selection, visual orchestration cards, positive weight sliders, non-blocking quota hints, drain RateLimit notice, and empty candidates", async ({
  page,
}) => {
  const target = {
    scope: "global" as const,
    path: "/home/test/.config/omnixa/omnixa.jsonc",
    digest: "routing-0",
    preferred: true,
    writable: true,
  }

  const definitions: Record<string, ModelGroupDefinition> = {
    primary: {
      name: "Primary route",
      enabled: true,
      strategy: "weight",
      affinity: "session",
      members: [
        { id: "alpha", providerID: "provider", weight: 2.5 },
        { id: "beta", providerID: "provider", weight: 1.25, connections: [] },
      ],
    },
    drain: {
      name: "Drain route",
      enabled: true,
      strategy: "drain",
      affinity: "turn",
      members: [{ id: "alpha", providerID: "provider" }],
    },
  }

  const saves: Array<typeof ModelGroup.SaveInput.Type> = []

  const read = (): ModelGroupRead => ({
    targets: [target],
    defaultSelection: { type: "group", groupID: "primary" },
    definitions: Object.entries(definitions).map(([groupID, definition]) => ({
      groupID,
      definition,
      source: { scope: "global", path: target.path },
      target,
      inherited: [],
    })),
    effective: Object.entries(definitions).map(([groupID, definition]) => ({
      groupID,
      definition,
      source: { scope: "global", path: target.path },
    })),
  })

  await open(page, {
    provider: {
      all: [
        {
          id: "provider",
          name: "Provider",
          integrationID: "shared-provider",
          models: {
            alpha: { id: "alpha", name: "Alpha" },
            beta: { id: "beta", name: "Beta" },
          },
        },
      ],
      connected: ["provider"],
      default: { providerID: "provider", modelID: "alpha" },
    },
    integrations: [
      {
        id: "shared-provider",
        name: "Shared provider",
        methods: [],
        connections: [{ type: "credential", id: "acct-1", label: "Primary key", method: "key" }],
      },
    ],
    modelGroups: read,
    onModelGroupSave: (input) => {
      saves.push(input)
      definitions[input.groupID] = mutableGroupDefinition(
        Schema.encodeSync(ModelGroup.Definition)(Schema.decodeUnknownSync(ModelGroup.Definition)(input.patch.set)),
      )
      target.digest = `routing-${saves.length}`

      return { groupID: input.groupID, definition: { status: "saved", target }, readback: read() }
    },
  })

  // Direct URL opens the dedicated Routing tab.
  await page.goto("/settings?tab=routing")
  const settings = page.getByTestId("settings-screen")
  await expect(settings.getByRole("tab", { name: "Routing", exact: true })).toHaveAttribute("aria-selected", "true")
  await expect(settings.getByRole("heading", { name: "Routing", exact: true })).toBeVisible()

  // Read-only defaultSelection card with no write button.
  const defaultRegion = settings.getByRole("region", { name: "Default selection", exact: true })
  await expect(defaultRegion).toContainText("Group · Primary route")
  await expect(defaultRegion.getByText("Read-only", { exact: true })).toBeVisible()
  await expect(settings.getByRole("button", { name: /set as default/i })).toHaveCount(0)

  // Visual orchestration cards display shares, explicit empty candidates, and drain RateLimit note.
  const groupsRegion = settings.getByRole("region", { name: "Model groups", exact: true })
  await expect(groupsRegion.getByText("67% weight share", { exact: true })).toBeVisible()
  await expect(groupsRegion.getByText("33% weight share", { exact: true })).toBeVisible()
  await expect(groupsRegion.getByText("No candidates", { exact: true })).toBeVisible()
  await expect(
    groupsRegion.getByText(
      "Drain quota does not automatically switch candidates when a provider returns a RateLimit error.",
      { exact: true },
    ),
  ).toBeVisible()

  // Mobile navigation menu exposes Routing and Models provides a direct bridge to Routing.
  await page.setViewportSize({ width: 390, height: 844 })
  await settings.getByRole("button", { name: "Routing", exact: true }).click()
  await page.getByRole("menuitemradio", { name: "Models", exact: true }).click()
  await expect(settings.getByRole("heading", { name: "Models", exact: true })).toBeVisible()
  await settings.getByRole("button", { name: "Open routing", exact: true }).click()
  await expect(settings.getByRole("heading", { name: "Routing", exact: true })).toBeVisible()
  await page.setViewportSize({ width: 1280, height: 900 })

  // Weight slider enforces strictly positive min > 0 and preserves connections: [] verbatim on save.
  await groupsRegion.getByRole("button", { name: "Edit Primary route", exact: true }).click()
  const primaryDialog = page.getByRole("dialog", { name: "Edit Primary route", exact: true })
  const alphaSlider = primaryDialog.getByRole("slider", { name: "Weight slider for Alpha", exact: true })
  expect(Number(await alphaSlider.getAttribute("min"))).toBeGreaterThan(0)
  await alphaSlider.fill("3.75")
  await expect(primaryDialog.getByLabel("Weight for Alpha", { exact: true })).toHaveValue("3.75")
  await expect(primaryDialog.getByText("75% weight share", { exact: true })).toBeVisible()
  await primaryDialog.getByRole("button", { name: "Save", exact: true }).click()
  await expect(primaryDialog.getByRole("status")).toHaveText("Model group saved.")
  expect(saves[0].patch.set?.members).toEqual([
    { id: "alpha", providerID: "provider", weight: 3.75 },
    { id: "beta", providerID: "provider", weight: 1.25, connections: [] },
  ])
  await primaryDialog.locator("form").getByRole("button", { name: "Close", exact: true }).click()

  // Missing quota observations under drain show a non-blocking note and still allow saving.
  await groupsRegion.getByRole("button", { name: "Edit Drain route", exact: true }).click()
  const drainDialog = page.getByRole("dialog", { name: "Edit Drain route", exact: true })
  await expect(
    drainDialog.getByText(
      "Drain quota does not automatically switch candidates when a provider returns a RateLimit error.",
      { exact: true },
    ),
  ).toBeVisible()
  await expect(drainDialog.getByRole("note")).toContainText("You can still save this group")
  await drainDialog.getByLabel("Name", { exact: true }).fill("Drain route updated")
  await expect(drainDialog.getByRole("button", { name: "Save", exact: true })).toBeEnabled()
  await drainDialog.getByRole("button", { name: "Save", exact: true }).click()
  await expect(drainDialog.getByRole("status")).toHaveText("Model group saved.")
  expect(saves[1].patch.set?.name).toBe("Drain route updated")
  expect(saves[1].patch.set?.strategy).toBe("drain")
  await drainDialog.locator("form").getByRole("button", { name: "Close", exact: true }).click()
})

test("routing: multi-server settings routes server-scoped routing and guards root routing URL", async ({ page }) => {
  const remoteTarget = {
    scope: "global" as const,
    path: "/remote/.config/omnixa/omnixa.jsonc",
    digest: "remote-routing-0",
    preferred: true,
    writable: true,
  }

  await mockOmnixaServer(page, {
    server: REMOTE_SERVER,
    directory: "/remote/settings-demo",
    project: project({ id: "proj_remote_routing", directory: "/remote/settings-demo", name: "Remote demo" }),
    provider: {
      all: [
        {
          id: "remote-provider",
          name: "Remote provider",
          models: { "remote-model": { id: "remote-model", name: "Remote Model" } },
        },
      ],
      connected: ["remote-provider"],
      default: { providerID: "remote-provider", modelID: "remote-model" },
    },
    sessions: [],
    pageMessages: () => ({ items: [] }),
    modelGroups: {
      targets: [remoteTarget],
      defaultSelection: { providerID: "remote-provider", id: "remote-model", variant: "fast" },
      definitions: [
        {
          groupID: "build",
          definition: {
            name: "Build route",
            enabled: true,
            strategy: "order",
            affinity: "turn",
            members: [{ id: "remote-model", providerID: "remote-provider" }],
          },
          source: { scope: "global", path: remoteTarget.path },
          target: remoteTarget,
          inherited: [],
        },
      ],
      effective: [
        {
          groupID: "build",
          definition: {
            name: "Build route",
            enabled: true,
            strategy: "order",
            affinity: "turn",
            members: [{ id: "remote-model", providerID: "remote-provider" }],
          },
          source: { scope: "global", path: remoteTarget.path },
        },
      ],
    },
  })

  await open(page, {
    seed: {
      servers: [{ url: REMOTE_SERVER, name: "Build server" }],
      projects: {
        local: [{ worktree: directory, expanded: true }],
        [REMOTE_SERVER]: [{ worktree: "/remote/settings-demo", expanded: true }],
      },
    },
  })

  // In multi-server mode, root /settings?tab=routing redirects back to Preferences.
  await page.goto("/settings?tab=routing")
  const settings = page.getByTestId("settings-screen")
  await expect(settings.getByRole("heading", { name: "Preferences", exact: true })).toBeVisible()

  // Settings search navigates directly to the remote server's Routing page.
  const search = settings.getByRole("combobox", { name: "Search", exact: true })
  await search.fill("routing")
  const results = settings.getByRole("listbox", { name: "Settings results", exact: true })
  await expect(results.getByRole("option")).toHaveCount(2)
  await results.getByRole("option", { name: "Routing, Build server", exact: true }).click()
  await expect(settings.getByRole("tab", { name: "Routing", exact: true })).toHaveAttribute("aria-selected", "true")
  await expect(settings.getByRole("region", { name: "Default selection", exact: true })).toContainText(
    "Remote Model (remote-provider) · fast",
  )
  await expect(settings.getByRole("region", { name: "Model groups", exact: true })).toContainText("Build route")

  // Direct server-scoped URL restores the remote Routing page on reload.
  await page.reload()
  await expect(settings.getByRole("tab", { name: "Routing", exact: true })).toHaveAttribute("aria-selected", "true")
  await expect(settings.getByRole("region", { name: "Model groups", exact: true })).toContainText("Build route")
})

test("routing: preserves small positive weights, marks only effective default layer, validates quota connection and clock expiry, and shows connection weight shares", async ({
  page,
}) => {
  await page.clock.install()
  const now = await page.evaluate(() => Date.now())

  const globalTarget = {
    scope: "global" as const,
    path: "/home/test/.config/omnixa/omnixa.jsonc",
    digest: "routing-global-0",
    preferred: false,
    writable: true,
  }
  const projectTarget = {
    scope: "project" as const,
    path: `${directory}/omnixa.jsonc`,
    digest: "routing-project-0",
    preferred: true,
    writable: true,
  }

  let projectDefinition: ModelGroupDefinition = {
    name: "Project tiny weights",
    enabled: true,
    strategy: "weight",
    affinity: "turn",
    members: [
      {
        id: "alpha",
        providerID: "provider",
        weight: 0.005,
        connections: [
          { ref: { type: "credential", id: "acct-a" }, weight: 0.002 },
          { ref: { type: "credential", id: "acct-b" }, weight: 0.006 },
        ],
      },
    ],
  }
  const quotaGroup: ModelGroupDefinition = {
    name: "Quota check",
    enabled: true,
    strategy: "usage",
    affinity: "turn",
    members: [
      { id: "other-account", providerID: "provider" },
      {
        id: "future-obs",
        providerID: "provider",
        connections: [{ ref: { type: "credential", id: "acct-a" } }],
      },
    ],
  }
  const expiringGroup: ModelGroupDefinition = {
    name: "Expiring only",
    enabled: true,
    strategy: "usage",
    affinity: "turn",
    members: [
      {
        id: "expiring-obs",
        providerID: "provider",
        connections: [{ ref: { type: "credential", id: "acct-a" } }],
      },
    ],
  }

  const saves: Array<typeof ModelGroup.SaveInput.Type> = []

  const read = (): ModelGroupRead => ({
    targets: [globalTarget, projectTarget],
    defaultSelection: { type: "group", groupID: "shared" },
    definitions: [
      {
        groupID: "shared",
        source: { scope: "global", path: globalTarget.path },
        target: globalTarget,
        inherited: [],
        definition: {
          name: "Global overridden",
          enabled: false,
          strategy: "order",
          affinity: "turn",
          members: [{ id: "alpha", providerID: "provider" }],
        },
      },
      {
        groupID: "shared",
        source: { scope: "project", path: projectTarget.path },
        target: projectTarget,
        inherited: [{ scope: "global", path: globalTarget.path }],
        definition: projectDefinition,
      },
      {
        groupID: "quota-check",
        source: { scope: "project", path: projectTarget.path },
        target: projectTarget,
        inherited: [],
        definition: quotaGroup,
      },
      {
        groupID: "expiring-only",
        source: { scope: "project", path: projectTarget.path },
        target: projectTarget,
        inherited: [],
        definition: expiringGroup,
      },
    ],
    effective: [
      {
        groupID: "shared",
        source: { scope: "project", path: projectTarget.path },
        definition: projectDefinition,
      },
      {
        groupID: "quota-check",
        source: { scope: "project", path: projectTarget.path },
        definition: quotaGroup,
      },
      {
        groupID: "expiring-only",
        source: { scope: "project", path: projectTarget.path },
        definition: expiringGroup,
      },
    ],
  })

  await open(page, {
    provider: {
      all: [
        {
          id: "provider",
          name: "Provider",
          integrationID: "shared-provider",
          models: {
            alpha: { id: "alpha", name: "Alpha" },
            "other-account": {
              id: "other-account",
              name: "Other Account Model",
              metadata: {
                quota: {
                  status: "known",
                  source: "acct-b-api",
                  connection: { type: "credential", id: "acct-b" },
                  observedAt: now - 5_000,
                  freshUntil: now + 3_600_000,
                  windows: [],
                },
              },
            },
            "future-obs": {
              id: "future-obs",
              name: "Future Model",
              metadata: {
                quota: {
                  status: "known",
                  source: "acct-a-api",
                  connection: { type: "credential", id: "acct-a" },
                  observedAt: now + 600_000,
                  freshUntil: now + 3_600_000,
                  windows: [],
                },
              },
            },
            "expiring-obs": {
              id: "expiring-obs",
              name: "Expiring Model",
              metadata: {
                quota: {
                  status: "known",
                  source: "acct-a-api",
                  connection: { type: "credential", id: "acct-a" },
                  observedAt: now - 5_000,
                  freshUntil: now + 60_000,
                  windows: [],
                },
              },
            },
          },
        },
      ],
      connected: ["provider"],
      default: { providerID: "provider", modelID: "alpha" },
    },
    integrations: [
      {
        id: "shared-provider",
        name: "Shared provider",
        methods: [],
        connections: [
          { type: "credential", id: "acct-a", label: "Account A", method: "key" },
          { type: "credential", id: "acct-b", label: "Account B", method: "key" },
        ],
      },
    ],
    modelGroups: read,
    onModelGroupSave: (input) => {
      saves.push(input)
      if (input.groupID === "shared") {
        projectDefinition = mutableGroupDefinition(
          Schema.encodeSync(ModelGroup.Definition)(Schema.decodeUnknownSync(ModelGroup.Definition)(input.patch.set)),
        )
      }
      projectTarget.digest = `routing-project-${saves.length}`

      return { groupID: input.groupID, definition: { status: "saved", target: projectTarget }, readback: read() }
    },
  })

  await page.goto("/settings?tab=routing")
  const settings = page.getByTestId("settings-screen")
  const defaultRegion = settings.getByRole("region", { name: "Default selection", exact: true })
  await expect(defaultRegion).toContainText("Group · Project tiny weights")
  await expect(defaultRegion).toContainText("Change the default in configuration")

  // Both global and project definitions remain manageable, but only the effective project card carries Default.
  const groupsRegion = settings.getByRole("region", { name: "Model groups", exact: true })
  const globalCard = groupsRegion.locator("article").filter({ hasText: "Global overridden" })
  const projectCard = groupsRegion.locator("article").filter({ hasText: "Project tiny weights" })
  await expect(globalCard).toBeVisible()
  await expect(projectCard).toBeVisible()
  await expect(globalCard.getByText("Default", { exact: true })).toHaveCount(0)
  await expect(projectCard.getByText("Default", { exact: true })).toBeVisible()

  // Renaming a group with existing tiny positive weights (0.005 / 0.002) saves cleanly without rangeUnderflow.
  await projectCard.getByRole("button", { name: "Edit Project tiny weights", exact: true }).click()
  const tinyDialog = page.getByRole("dialog", { name: "Edit Project tiny weights", exact: true })
  await expect(tinyDialog.getByText("25% connection weight share", { exact: true })).toBeVisible()
  await expect(tinyDialog.getByText("75% connection weight share", { exact: true })).toBeVisible()
  await tinyDialog.getByLabel("Name", { exact: true }).fill("Project tiny renamed")
  await tinyDialog.getByRole("button", { name: "Save", exact: true }).click()
  await expect(tinyDialog.getByRole("status")).toHaveText("Model group saved.")
  expect(saves).toHaveLength(1)
  expect(saves[0].patch.set?.members).toEqual([
    {
      id: "alpha",
      providerID: "provider",
      weight: 0.005,
      connections: [
        { ref: { type: "credential", id: "acct-a" }, weight: 0.002 },
        { ref: { type: "credential", id: "acct-b" }, weight: 0.006 },
      ],
    },
  ])

  // Adjusting connection sliders updates connection weight shares (1:3 -> 1:4 = 20% / 80%).
  await tinyDialog
    .getByRole("slider", { name: "Connection weight slider for Account A in Alpha", exact: true })
    .fill("1")
  await tinyDialog
    .getByRole("slider", { name: "Connection weight slider for Account B in Alpha", exact: true })
    .fill("4")
  await expect(tinyDialog.getByText("20% connection weight share", { exact: true })).toBeVisible()
  await expect(tinyDialog.getByText("80% connection weight share", { exact: true })).toBeVisible()
  await tinyDialog.locator("form").getByRole("button", { name: "Close", exact: true }).click()

  // Quota check: mismatched active account B and future observedAt show Quota unknown + non-blocking hint.
  await groupsRegion.getByRole("button", { name: "Edit Quota check", exact: true }).click()
  const quotaDialog = page.getByRole("dialog", { name: "Edit Quota check", exact: true })
  await expect(quotaDialog.getByRole("note")).toContainText("You can still save this group")
  await expect(
    quotaDialog
      .getByLabel("Quota for Other Account Model · Current active connection", { exact: true })
      .getByText("Quota unknown", { exact: true }),
  ).toBeVisible()
  await expect(
    quotaDialog
      .getByLabel("Quota for Future Model · Account A", { exact: true })
      .getByText("Quota unknown", { exact: true }),
  ).toBeVisible()
  await quotaDialog.getByLabel("Name", { exact: true }).fill("Quota check saved")
  await quotaDialog.getByRole("button", { name: "Save", exact: true }).click()
  await expect(quotaDialog.getByRole("status")).toHaveText("Model group saved.")
  expect(saves).toHaveLength(2)
  await quotaDialog.locator("form").getByRole("button", { name: "Close", exact: true }).click()

  // Fresh quota starts with Quota known and no missing hint; advancing browser clock 180s past freshUntil
  // updates both the detail and missing-quota hint without any model.updated event.
  await groupsRegion.getByRole("button", { name: "Edit Expiring only", exact: true }).click()
  const expiringDialog = page.getByRole("dialog", { name: "Edit Expiring only", exact: true })
  const expiringQuota = expiringDialog.getByLabel("Quota for Expiring Model · Account A", { exact: true })
  await expect(expiringQuota.getByText("Quota known", { exact: true })).toBeVisible()
  await expect(expiringDialog.getByRole("note")).toHaveCount(0)

  await page.clock.fastForward(180_000)
  await expect(expiringQuota.getByText("Quota data expired", { exact: true })).toBeVisible()
  await expect(expiringDialog.getByRole("note")).toContainText("You can still save this group")
  await expiringDialog.locator("form").getByRole("button", { name: "Close", exact: true }).click()
})

test("routing: rejects untagged quota for an identified active account, badges only the winning virtual layer, and never borrows overridden names", async ({
  page,
}) => {
  const now = Date.now()
  const globalTarget = {
    scope: "global" as const,
    path: "/home/test/.config/omnixa/omnixa.jsonc",
    digest: "identity-global-0",
    preferred: true,
    writable: true,
  }
  const projectTarget = {
    scope: "project" as const,
    path: `${directory}/omnixa.jsonc`,
    digest: "identity-project-0",
    preferred: true,
    writable: true,
  }

  // Case 1 & 2: Two pathless virtual layers + untagged fresh quota on an identified active account.
  const virtualSource = { scope: "virtual" as const }
  const retiredVirtualDef: ModelGroupDefinition = {
    name: "Retired virtual",
    enabled: false,
    strategy: "usage",
    affinity: "turn",
    members: [{ id: "alpha", providerID: "provider" }],
  }
  const winningVirtualDef: ModelGroupDefinition = {
    name: "Winning virtual",
    enabled: true,
    strategy: "usage",
    affinity: "turn",
    members: [{ id: "alpha", providerID: "provider", connections: [{ ref: { type: "credential", id: "acct-a" } }] }],
  }

  let scenario: "virtual" | "unnamed" = "virtual"
  const unnamedProjectDef: ModelGroupDefinition = {
    name: "",
    enabled: true,
    strategy: "order",
    affinity: "turn",
    members: [{ id: "alpha", providerID: "provider" }],
  }

  const read = (): ModelGroupRead => {
    if (scenario === "virtual") {
      return {
        targets: [globalTarget],
        defaultSelection: { type: "group", groupID: "route" },
        definitions: [
          { groupID: "route", source: virtualSource, inherited: [], definition: retiredVirtualDef },
          {
            groupID: "route",
            source: { ...virtualSource },
            target: globalTarget,
            inherited: [virtualSource],
            definition: winningVirtualDef,
          },
        ],
        effective: [{ groupID: "route", source: { ...virtualSource }, definition: winningVirtualDef }],
      }
    }

    return {
      targets: [globalTarget, projectTarget],
      defaultSelection: { type: "group", groupID: "route" },
      definitions: [
        {
          groupID: "route",
          source: { scope: "global", path: globalTarget.path },
          target: globalTarget,
          inherited: [],
          definition: { ...retiredVirtualDef, name: "Retired global" },
        },
        {
          groupID: "route",
          source: { scope: "project", path: projectTarget.path },
          target: projectTarget,
          inherited: [{ scope: "global", path: globalTarget.path }],
          definition: unnamedProjectDef,
        },
      ],
      effective: [
        { groupID: "route", source: { scope: "project", path: projectTarget.path }, definition: unnamedProjectDef },
      ],
    }
  }

  await open(page, {
    provider: {
      all: [
        {
          id: "provider",
          name: "Provider",
          integrationID: "shared-provider",
          models: {
            alpha: {
              id: "alpha",
              name: "Alpha",
              metadata: {
                quota: {
                  status: "known",
                  source: "unscoped-account-observation",
                  observedAt: now - 1_000,
                  freshUntil: now + 3_600_000,
                  windows: [{ id: "wallet", scope: "account", unit: "requests", remaining: 45, total: 50 }],
                },
              },
            },
          },
        },
      ],
      connected: ["provider"],
      default: { providerID: "provider", modelID: "alpha" },
    },
    integrations: [
      {
        id: "shared-provider",
        name: "Shared provider",
        methods: [],
        connections: [
          { type: "credential", id: "acct-a", label: "Account A", method: "key" },
          { type: "credential", id: "acct-b", label: "Account B", method: "key" },
        ],
      },
    ],
    modelGroups: read,
  })

  await page.goto("/settings?tab=routing")
  const settings = page.getByTestId("settings-screen")
  const groupsRegion = settings.getByRole("region", { name: "Model groups", exact: true })
  const retiredCard = groupsRegion.locator("article").filter({ hasText: "Retired virtual" })
  const winningCard = groupsRegion.locator("article").filter({ hasText: "Winning virtual" })
  await expect(retiredCard).toBeVisible()
  await expect(winningCard).toBeVisible()
  await expect(retiredCard.getByText("Default", { exact: true })).toHaveCount(0)
  await expect(winningCard.getByText("Default", { exact: true })).toBeVisible()

  // Filtering down to the retired virtual layer still never promotes it to Default.
  const search = settings.getByRole("searchbox", { name: "Search model groups", exact: true })
  await search.fill("Retired virtual")
  await expect(retiredCard).toBeVisible()
  await expect(winningCard).toHaveCount(0)
  await expect(retiredCard.getByText("Default", { exact: true })).toHaveCount(0)
  await search.clear()

  // Untagged quota remains Quota unknown with missing hint both for explicit Account A and implicit active connection (Account A).
  await winningCard.getByRole("button", { name: "Edit Winning virtual", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Edit Winning virtual", exact: true })
  await expect(
    dialog.getByLabel("Quota for Alpha · Account A", { exact: true }).getByText("Quota unknown", { exact: true }),
  ).toBeVisible()
  await expect(dialog.getByRole("note")).toBeVisible()
  await dialog.getByText("Use current active connection", { exact: true }).click()
  const activeQuota = dialog.getByLabel("Quota for Alpha · Current active connection", { exact: true })
  await expect(activeQuota.getByText("Quota unknown", { exact: true })).toBeVisible()
  await expect(activeQuota.getByText("Quota known", { exact: true })).toHaveCount(0)
  await expect(dialog.getByRole("note")).toBeVisible()
  await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeEnabled()
  await dialog.locator("form").getByRole("button", { name: "Close", exact: true }).click()

  // Case 3: Unnamed effective project layer falls back to groupID ("route") instead of borrowing "Retired global".
  scenario = "unnamed"
  await page.reload()
  const defaultRegion = settings.getByRole("region", { name: "Default selection", exact: true })
  await expect(defaultRegion).toContainText("Group · route")
  await expect(defaultRegion).not.toContainText("Retired global")
  const globalCard = groupsRegion.locator("article").filter({ hasText: "Retired global" })
  const projectCard = groupsRegion.locator("article").filter({ hasText: "Default" })
  await expect(globalCard.getByText("Default", { exact: true })).toHaveCount(0)
  await expect(projectCard.locator("h4")).toHaveText("route")
})

test("routing: pending integrations and expiry never assign untagged quota details to the active account", async ({
  page,
}) => {
  const start = Date.now()
  await page.clock.install({ time: new Date(start) })
  const target = {
    scope: "global" as const,
    path: "/home/test/.config/omnixa/omnixa.jsonc",
    digest: "ownership-0",
    preferred: true,
    writable: true,
  }
  const groupDef: ModelGroupDefinition = {
    name: "Ownership check",
    enabled: true,
    strategy: "usage",
    affinity: "turn",
    members: [
      { id: "alpha", providerID: "provider" },
      { id: "beta", providerID: "provider", connections: [{ ref: { type: "credential", id: "acct-a" } }] },
    ],
  }
  const read = (): ModelGroupRead => ({
    targets: [target],
    defaultSelection: { type: "group", groupID: "ownership" },
    definitions: [
      {
        groupID: "ownership",
        source: { scope: "global", path: target.path },
        target,
        inherited: [],
        definition: groupDef,
      },
    ],
    effective: [{ groupID: "ownership", source: { scope: "global", path: target.path }, definition: groupDef }],
  })

  await mockWorkspace(page, {
    name: "Quota ownership",
    directory,
    sessions: [],
    seed: { tabs: [] },
    provider: {
      all: [
        {
          id: "provider",
          name: "Provider",
          integrationID: "shared-provider",
          models: {
            alpha: {
              id: "alpha",
              name: "Alpha",
              metadata: {
                quota: {
                  status: "known",
                  source: "UNATTRIBUTED-SOURCE",
                  observedAt: start - 1_000,
                  freshUntil: start + 120_000,
                  windows: [{ id: "wallet", scope: "account", unit: "requests", remaining: 45, total: 50 }],
                },
              },
            },
            beta: {
              id: "beta",
              name: "Beta",
              metadata: {
                quota: {
                  status: "known",
                  source: "TAGGED-SOURCE",
                  connection: { type: "credential", id: "acct-a" },
                  observedAt: start - 1_000,
                  freshUntil: start + 3_600_000,
                  windows: [{ id: "wallet", scope: "account", unit: "requests", remaining: 10, total: 50 }],
                },
              },
            },
          },
        },
      ],
      connected: ["provider"],
      default: { providerID: "provider", modelID: "alpha" },
    },
    integrations: [
      {
        id: "shared-provider",
        name: "Shared provider",
        methods: [{ type: "key" }],
        connections: [{ type: "credential", id: "acct-a", label: "Account A", method: "key" }],
      },
    ],
    modelGroups: read,
  })

  const hold = await holdRoute(page, (url) => url.pathname === "/api/integration", { method: "GET" })
  try {
    await page.goto("/settings?tab=routing")
    const settings = page.getByTestId("settings-screen")
    const groupsRegion = settings.getByRole("region", { name: "Model groups", exact: true })
    await groupsRegion.getByRole("button", { name: "Edit Ownership check", exact: true }).click()
    const dialog = page.getByRole("dialog", { name: "Edit Ownership check", exact: true })
    await hold.arrived

    // While /api/integration is pending, Beta's tagged quota already renders, but Alpha's untagged quota stays unknown.
    await expect(dialog.getByLabel(/^Quota for Beta · /).getByText("TAGGED-SOURCE", { exact: true })).toBeVisible()
    const activeQuota = dialog.getByLabel("Quota for Alpha · Current active connection", { exact: true })
    await expect(activeQuota.getByText("Quota unknown", { exact: true })).toBeVisible()
    await expect(activeQuota.getByText("Quota known", { exact: true })).toHaveCount(0)
    await expect(activeQuota).not.toContainText("UNATTRIBUTED-SOURCE")
    await expect(dialog.getByRole("note")).toBeVisible()

    hold.release()
    await expect(dialog.getByLabel("Quota for Beta · Account A", { exact: true })).toBeVisible()
    await expect(activeQuota.getByText("Quota unknown", { exact: true })).toBeVisible()
    await expect(activeQuota).not.toContainText("UNATTRIBUTED-SOURCE")

    // Advancing clock past freshUntil never assigns untagged details to Account A.
    await page.clock.fastForward(180_000)
    await expect(activeQuota.getByText("Quota unknown", { exact: true })).toBeVisible()
    await expect(activeQuota).not.toContainText("UNATTRIBUTED-SOURCE")
    await expect(activeQuota).not.toContainText("Remaining: 45 requests")
    await expect(dialog.getByRole("note")).toBeVisible()
    await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeEnabled()
  } finally {
    hold.release()
  }
})

test("Extensions Execution Sources toggles showInComposer via POST /api/execution-source/preferences without altering bound session", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const preferenceWrites: Array<{ showInComposer: boolean }> = []
  const enabledWrites: Array<{ sourceID: string; enabled: boolean }> = []
  const transport = await installSseTransport(page, { server: SERVER })

  await openSession(page, {
    name: "Execution Source Settings Toggle",
    sessions: [
      {
        id: "ses_exec_settings",
        title: "Execution Source Settings Toggle",
        model: { providerID: "omnixa", id: "omnixa-default" },
      },
    ],
    provider: provider({ id: "omnixa-default", name: "Omnixa Default" }),
    executionSources: () => sampleExecutionSources(),
    executionSourcePreferences: () => ({ showInComposer: true }),
    onExecutionSourcePreferencesUpdate: (prefs) => void preferenceWrites.push(prefs),
    onExecutionSourceEnabledUpdate: (update) => void enabledWrites.push(update),
  })
  await transport.waitForConnection()

  const modelTrigger = page.locator('[data-action="composer-model"]')
  await modelTrigger.click()
  await page.locator('[data-execution-source-tab="claude-code"]').click()
  await page.locator('[data-execution-source-model="claude-opus-4-6"]').click()
  await expect(modelTrigger).toContainText("Claude · Claude Opus 4.6")

  await page.getByRole("button", { name: "Settings", exact: true }).click()
  await page.getByRole("tab", { name: "Extensions", exact: true }).click()
  await page.getByRole("tab", { name: "Execution sources", exact: true }).click()
  const showSwitch = page.getByRole("switch", { name: "Show external execution sources in composer" })
  await expect(showSwitch).toBeChecked()
  await showSwitch.focus()
  await page.keyboard.press("Space")
  await expect.poll(() => preferenceWrites).toEqual([{ showInComposer: false }])

  const codexSwitch = page.getByRole("switch", { name: "Codex" })
  await expect(codexSwitch).toBeChecked()
  await codexSwitch.focus()
  await page.keyboard.press("Space")
  await expect.poll(() => enabledWrites).toEqual([{ sourceID: "codex", enabled: false }])

  await page.getByRole("button", { name: "Back to app" }).click()
  await expect(modelTrigger).toContainText("Claude · Claude Opus 4.6")
  await modelTrigger.click()
  await expect(page.locator('[data-execution-source-tab="claude-code"]')).toHaveCount(0)
  await expect(page.locator('[data-action="return-to-omnixa"]')).toBeVisible()
  await page.locator('[data-action="return-to-omnixa"]').click()
  await expect(modelTrigger).toContainText("Omnixa Default")
})

test("CLI discovery uses the active project only on explicit action and keeps stale models selectable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const calls: Array<{ sourceID: string; instanceID: string; directory: string }> = []
  const entries = sampleExecutionSources()
  const source = {
    ...entries[1],
    id: "opencode",
    name: "OpenCode",
    contributionID: "builtin:opencode",
    localID: "opencode",
    protocolVersion: "ACP 1",
    models: [],
    snapshots: entries[1].instances.map((instance) => ({
      instanceID: instance.id,
      status: "not_checked" as const,
      models: [],
    })),
  }
  const workspace = await openSession(page, {
    name: "CLI discovery",
    executionSources: [entries[0], source],
    discoverExecutionSource(input) {
      calls.push(input)
      const work = input.instanceID === "work-profile"
      return {
        instanceID: input.instanceID,
        status: calls.length > 2 ? "stale" : "ready",
        cliVersion: "2.5.1",
        succeededAt: 1700000000000,
        ...(calls.length > 2 ? { error: "timeout" as const } : {}),
        models: [
          {
            id: work ? "work/only" : "fixture/wire",
            name: work ? "Work only" : "Wire",
            modelProvider: work ? "work" : "fixture",
            isDefault: true,
          },
        ],
      }
    },
  })
  const trigger = page.locator('[data-action="composer-model"]')
  await trigger.click()
  await page.locator('[data-execution-source-tab="opencode"]').click()
  await expect(page.getByText("No catalog yet. Check settings.")).toBeVisible()
  await expect(page.locator('[data-execution-source-model="default"]')).toHaveCount(0)
  await page.keyboard.press("Escape")
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  await page.getByRole("tab", { name: "Extensions", exact: true }).click()
  await page.getByRole("tab", { name: "Execution sources", exact: true }).click()
  const row = page.locator('[data-execution-source-setting="opencode"]')
  await expect(row).toContainText("Not checked")
  expect(calls).toEqual([])
  const discover = page.getByRole("button", { name: "Discover supported CLIs" })
  await discover.click()
  await expect(row).toContainText("CLI 2.5.1")
  await expect(row).toContainText("Models: 1")
  expect(calls.map((call) => call.directory)).toEqual([workspace.directory, workspace.directory])
  expect(calls.map((call) => call.instanceID).sort()).toEqual(["native-default", "work-profile"])
  await discover.click()
  await expect(row).toContainText("Using an outdated catalog")
  await expect(row).toContainText("Discovery timed out")
  await page.getByRole("button", { name: "Back to app" }).click()
  await trigger.click()
  await page.locator('[data-execution-source-tab="opencode"]').click()
  await expect(page.locator('[data-execution-source-model="default"]')).toContainText("Follow OpenCode default")
  await expect(page.locator('[data-execution-source-model="fixture/wire"]')).toContainText("fixture · fixture/wire")
  await expect(page.locator('[data-execution-source-model="work/only"]')).toHaveCount(0)
  await page.locator('[data-execution-source-instance="work-profile"]').click()
  await expect(page.locator('[data-execution-source-model="fixture/wire"]')).toHaveCount(0)
  await page.locator('[data-execution-source-model="work/only"]').click()
  await expect(trigger).toContainText("OpenCode · Work only")
  await trigger.click()
  await page.locator('[data-execution-source-model="default"]').click()
  await expect(trigger).toContainText("OpenCode · default")
  expect(calls).toHaveLength(4)
})

test("CLI discovery on another server leaves disabled sources off and skips OpenCode without a project", async ({
  page,
}) => {
  const calls: string[] = []
  const enabledWrites: Array<{ sourceID: string; enabled: boolean }> = []
  const entries = sampleExecutionSources()
  const sources = ["agy", "opencode"].map((id) => ({
    ...entries[1],
    id,
    name: id === "agy" ? "Antigravity CLI" : "OpenCode",
    capabilities: {
      ...entries[1].capabilities,
      streaming: "supported" as const,
    },
    contributionID: `builtin:${id}`,
    localID: id,
    enabled: false,
    instances: [entries[1].instances[0]],
    models: [],
    snapshots: [{ instanceID: "native-default", status: "not_checked" as const, models: [] }],
  }))
  await mockRemoteServer(page, {
    executionSources: [
      ...sources,
      {
        ...entries[1],
        id: "preview",
        contributionID: "fixture:preview",
        localID: "preview",
        pluginID: "fixture",
        name: "Preview CLI",
        enabled: false,
        capabilities: { ...entries[1].capabilities, streaming: "unverified" },
      },
    ],
    onExecutionSourceEnabledUpdate: (update) => void enabledWrites.push(update),
    discoverExecutionSource(input) {
      calls.push(input.sourceID)
      return { instanceID: input.instanceID, status: "failed", error: "configuration_required", models: [] }
    },
  })
  const { settings } = await open(page)
  await page.goto(`/settings?server=${encodeURIComponent(REMOTE_SERVER)}&tab=extensions`)
  await settings.getByRole("tab", { name: "Execution sources", exact: true }).click()
  await expect(settings.getByText(new URL(REMOTE_SERVER).host, { exact: true }).last()).toBeVisible()
  await expect(settings.getByText("Open a workspace on this server to discover OpenCode models.")).toBeVisible()
  expect(calls).toEqual([])
  await settings.getByRole("button", { name: "Discover supported CLIs" }).click()
  await expect(settings.getByText(/Sign in or configure the CLI on this server/)).toBeVisible()
  const antigravity = settings.getByRole("switch", { name: "Antigravity CLI" })
  await expect(antigravity).not.toBeChecked()
  await expect(antigravity).toBeEnabled()
  await expect(settings.getByRole("switch", { name: "Preview CLI" })).toBeDisabled()
  await expect(settings.getByText("Catalog only. Streaming has not been verified for this CLI.")).toBeVisible()
  expect(calls).toEqual(["agy"])
  expect(enabledWrites).toEqual([])
  await antigravity.focus()
  await page.keyboard.press("Space")
  await expect(antigravity).toBeChecked()
  expect(enabledWrites).toEqual([{ sourceID: "agy", enabled: true }])
})

for (const mode of [
  "future",
  "legacy-default",
  "current",
  "missing-model",
  "missing-variant",
  "stale-confirmation",
] as const) {
  test("provider connection binding confirms " + mode + " once while preserving the target draft", async ({ page }) => {
    const accountA = { type: "credential", id: "binding-a" } as const
    const accountB = { type: "credential", id: "binding-b" } as const
    const writes: Parameters<NonNullable<MockServerConfig["onSessionSelection"]>>[0][] = []
    const activations: string[] = []
    page.on("request", (request) => {
      if (request.method() === "POST" && /\/api\/credential\/[^/]+\/activate$/.test(new URL(request.url()).pathname))
        activations.push(request.url())
    })
    const messages: SessionMessageInfo[] =
      mode === "current"
        ? [
            { id: "msg_binding_anchor", type: "user", text: "Current task", time: { created: 1 } },
            {
              id: "msg_binding_assistant",
              type: "assistant",
              content: [],
              agent: "build",
              model: { providerID: "omnixa", id: "shared" },
              cost: 0,
              tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
              time: { created: 2 },
              attempts: [
                {
                  ordinal: 0,
                  attemptID: "binding-attempt",
                  agent: "build",
                  selection: { providerID: "omnixa", id: "shared", connection: accountA },
                  model: { providerID: "omnixa", id: "shared" },
                  apiModelID: "shared",
                  connection: accountA,
                  connectionAlias: "Account A at dispatch",
                  resultAnchorInputID: "msg_binding_anchor",
                  step: 1,
                  quote: { status: "unknown" },
                  goalRefs: [],
                  transition: "initial",
                  started: 2,
                  observations: [],
                },
              ],
            },
          ]
        : []
    const workspace = await openSession(page, {
      name: "ProviderBinding",
      directory,
      provider: provider({
        id: "shared",
        name: "Shared model",
        sourceRevision: "binding-source-a",
        variants: mode === "missing-variant" ? { high: {} } : {},
      }),
      modelCatalog: (scope) =>
        provider(
          scope.connection.type === "credential" && scope.connection.id === accountB.id
            ? {
                id: mode === "missing-model" ? "b-only" : "shared",
                name: mode === "missing-model" ? "B only" : "Shared model",
                sourceRevision: "binding-source-b",
                variants: {},
              }
            : {
                id: "shared",
                name: "Shared model",
                sourceRevision: "binding-source-a",
                variants: mode === "missing-variant" ? { high: {} } : {},
              },
        ),
      integrations: [
        {
          id: "omnixa",
          name: "Omnixa",
          methods: [{ type: "key" }],
          connections: [
            { ...accountA, label: "Account A", method: "key", active: true },
            { ...accountB, label: "Account B", method: "key", active: false },
          ],
        },
      ],
      sessions: [
        {
          id: "ses_binding_target",
          title: "Binding target",
          selectionRevision: 7,
          model: {
            providerID: "omnixa",
            id: "shared",
            connection: accountA,
            ...(mode === "missing-variant"
              ? { variant: "high" }
              : mode === "legacy-default"
                ? { variant: "default" }
                : {}),
          },
          modelBindings: { omnixa: accountA },
        },
        {
          id: "ses_binding_other",
          title: "Other binding",
          selectionRevision: 7,
          model: { providerID: "omnixa", id: "shared", connection: accountA },
          modelBindings: { omnixa: accountA },
        },
      ],
      pageMessages: (sessionID) => ({ items: sessionID === "ses_binding_target" ? messages : [] }),
      sessionStatus: mode === "current" ? { ses_binding_target: { type: "running" } } : {},
      onSessionSelection: (input) => {
        writes.push(input)
        if (mode === "stale-confirmation")
          return new InvalidRequestError({ kind: "selection_conflict", message: "Selection changed in another window" })
        return undefined
      },
    })
    await workspace.editor.fill("Keep my unfinished draft")
    await page.getByRole("button", { name: "Settings", exact: true }).click()
    const settings = page.getByTestId("settings-screen")
    await settings.getByRole("tab", { name: "Providers", exact: true }).click()
    await expect(settings.getByText("Future input connection · Account A", { exact: true })).toBeVisible()
    if (mode === "current")
      await expect(settings.getByText("Current work connection · Account A at dispatch", { exact: true })).toBeVisible()
    const use = settings.getByRole("button", { name: "Use for this session", exact: true })
    await use.click()
    const binding = page.getByRole("dialog", { name: "Use for this session", exact: true })
    await expect(binding).toContainText("Apply to Binding target in " + directory)
    await binding.getByRole("button", { name: /^Connection/ }).click()
    await page.getByRole("option", { name: "Account B", exact: true }).click()
    const confirm = binding.getByRole("button", { name: "Confirm", exact: true })
    if (mode === "missing-model") {
      await expect(
        binding.getByText("This connection does not offer the selected model. Choose a supported model to continue.", {
          exact: true,
        }),
      ).toBeVisible()
      await expect(confirm).toBeDisabled()
      await binding.getByRole("button", { name: /^Model for this connection/ }).click()
      await page.getByRole("option", { name: "B only", exact: true }).click()
    }
    if (mode === "missing-variant") {
      await expect(binding.getByRole("alert")).toHaveText(
        "The selected thinking level is unavailable on this connection. Choose a level or Auto to continue.",
      )
      await expect(confirm).toBeDisabled()
      await binding.getByRole("button", { name: /^Thinking level/ }).click()
      await page.getByRole("option", { name: "Auto", exact: true }).click()
    }
    await expect(confirm).toBeEnabled()
    expect(writes).toEqual([])
    await binding.getByRole("button", { name: "Cancel", exact: true }).click()
    await expect(binding).toHaveCount(0)
    expect(writes).toEqual([])
    await use.click()
    await binding.getByRole("button", { name: /^Connection/ }).click()
    await page.getByRole("option", { name: "Account B", exact: true }).click()
    if (mode === "missing-model") {
      await binding.getByRole("button", { name: /^Model for this connection/ }).click()
      await page.getByRole("option", { name: "B only", exact: true }).click()
    }
    if (mode === "missing-variant") {
      await expect(confirm).toBeDisabled()
      await binding.getByRole("button", { name: /^Thinking level/ }).click()
      await page.getByRole("option", { name: "Auto", exact: true }).click()
    }
    if (mode === "stale-confirmation") {
      Object.assign(workspace.sessions[0], {
        selectionRevision: 8,
        modelBindings: { omnixa: accountB },
        model: { providerID: "omnixa", id: "shared", connection: accountB },
      })
      await workspace.push([
        {
          id: "evt_binding_other_window",
          type: "session.model.binding.selected",
          created: 2,
          durable: { aggregateID: "ses_binding_target", seq: 8, version: 1 },
          location: { directory },
          data: { sessionID: "ses_binding_target", providerID: "omnixa", connection: accountB },
        },
      ])
      await expect(settings.getByText("Future input connection · Account B", { exact: true })).toBeVisible()
      await expect(binding.getByText("Future input connection · Account A", { exact: true })).toBeVisible()
    }
    if (mode === "current") {
      await binding.getByRole("button", { name: /^Apply connection to/ }).click()
      await page.getByRole("option", { name: "Also use for later steps of current work", exact: true }).click()
    }
    await expect(confirm).toBeEnabled()
    await confirm.click()
    if (mode === "stale-confirmation") {
      await expect(binding.getByRole("alert")).toContainText("Selection changed in another window")
      await expect(binding.getByRole("button", { name: /^Connection/ })).toContainText("Account B")
      expect(writes).toEqual([
        {
          action: "binding",
          sessionID: "ses_binding_target",
          providerID: "omnixa",
          connection: accountB,
          selectionRevision: 7,
        },
      ])
      await binding.getByRole("button", { name: "Cancel", exact: true }).click()
    }
    await expect(binding).toHaveCount(0)
    if (mode !== "stale-confirmation")
      expect(writes).toEqual([
        mode === "future" || mode === "legacy-default"
          ? {
              action: "binding",
              sessionID: "ses_binding_target",
              providerID: "omnixa",
              connection: accountB,
              selectionRevision: 7,
            }
          : {
              action: "model",
              sessionID: "ses_binding_target",
              model: { providerID: "omnixa", id: mode === "missing-model" ? "b-only" : "shared", connection: accountB },
              apply: mode === "current" ? "current" : "future",
              selectionRevision: 7,
              sourceRevision: "binding-source-b",
              ...(mode === "current" ? { anchorInputID: "msg_binding_anchor" } : {}),
            },
      ])
    expect(activations).toEqual([])
    await expect(settings.getByText("Future input connection · Account B", { exact: true })).toBeVisible()
    if (mode === "current")
      await expect(settings.getByText("Current work connection · Account A at dispatch", { exact: true })).toBeVisible()
    await page.goBack()
    await expect(workspace.editor).toBeEditable()
    await expect(workspace.editor).toHaveText("Keep my unfinished draft")
    await page.goto(sessionHref("ses_binding_other"))
    await page.getByRole("button", { name: "Settings", exact: true }).click()
    await settings.getByRole("tab", { name: "Providers", exact: true }).click()
    await expect(settings.getByText("Future input connection · Account A", { exact: true })).toBeVisible()
    expect(writes).toHaveLength(1)
  })
}

test("provider connection binding preserves Draft content through reload and hands the binding to first send", async ({
  page,
}) => {
  const accountA = { type: "credential", id: "draft-binding-a" } as const
  const accountB = { type: "credential", id: "draft-binding-b" } as const
  const creates: Parameters<NonNullable<MockServerConfig["onSessionCreate"]>>[0][] = []
  const prompts: Parameters<NonNullable<MockServerConfig["onPrompt"]>>[0][] = []
  const selections: Parameters<NonNullable<MockServerConfig["onSessionSelection"]>>[0][] = []
  const connections = [
    { ...accountA, label: "Draft A", method: "key" as const, active: true },
    { ...accountB, label: "Draft B", method: "key" as const, active: false },
  ]
  const draftID = "draft_provider_binding"
  const workspace = await openDraft(page, {
    name: "DraftProviderBinding",
    directory,
    draftID,
    provider: provider({ id: "shared", name: "Draft shared model", sourceRevision: "draft-source-a" }),
    modelCatalog: (scope) =>
      provider({
        id: "shared",
        name: "Draft shared model",
        sourceRevision:
          scope.connection.type === "credential" && scope.connection.id === accountB.id
            ? "draft-source-b"
            : "draft-source-a",
      }),
    integrations: [{ id: "omnixa", name: "Omnixa", methods: [{ type: "key" }], connections }],
    seed: {
      storage: {
        "omnixa.window.browser.dat:tabs": [
          { type: "draft", draftID, directory, server: SERVER, mode: "coding", modelBindings: { omnixa: accountA } },
        ],
      },
    },
    onSessionCreate: (body) => {
      creates.push(body)
    },
    onPrompt: (input) => {
      prompts.push(input)
    },
    onSessionSelection: (input) => {
      selections.push(input)
    },
  })
  const model = page.locator('[data-action="composer-model"]')
  await expect(model).toBeEnabled()
  await model.click()
  await page.getByRole("button", { name: /Draft shared model/ }).click()
  await expect(model).toContainText("Draft shared model")
  await workspace.editor.fill("My original Draft remains here")
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  const settings = page.getByTestId("settings-screen")
  await settings.getByRole("tab", { name: "Providers", exact: true }).click()
  await expect(settings.getByText("Future input connection · Draft A", { exact: true })).toBeVisible()
  await settings.getByRole("button", { name: "Use for this session", exact: true }).click()
  const binding = page.getByRole("dialog", { name: "Use for this session", exact: true })
  await expect(binding).toContainText(draftID)
  await binding.getByRole("button", { name: /^Connection/ }).click()
  await page.getByRole("option", { name: "Draft B", exact: true }).click()
  const confirm = binding.getByRole("button", { name: "Confirm", exact: true })
  await expect(confirm).toBeEnabled()
  expect(creates).toEqual([])
  expect(prompts).toEqual([])
  await confirm.click()
  await expect(binding).toHaveCount(0)
  await expect(settings.getByText("Future input connection · Draft B", { exact: true })).toBeVisible()
  expect(selections).toEqual([])
  await page.getByRole("button", { name: "Back to app", exact: true }).click()
  await expect(workspace.editor).toHaveText("My original Draft remains here")
  await page.reload()
  await expect(workspace.editor).toBeEditable()
  await expect(workspace.editor).toHaveText("My original Draft remains here")
  await page.getByRole("button", { name: "Settings", exact: true }).click()
  await settings.getByRole("tab", { name: "Providers", exact: true }).click()
  await expect(settings.getByText("Future input connection · Draft B", { exact: true })).toBeVisible()
  await page.getByRole("button", { name: "Back to app", exact: true }).click()
  await expect(page.locator('[data-action="composer-submit"]')).toBeEnabled()
  await page.locator('[data-action="composer-submit"]').click()
  await expect.poll(() => creates).toHaveLength(1)
  await expect.poll(() => prompts).toHaveLength(1)
  expect(creates[0]).toMatchObject({
    model: { providerID: "omnixa", id: "shared", connection: accountB },
    modelBindings: { omnixa: accountB },
  })
  expect(prompts[0]).toMatchObject({
    sessionID: creates[0].id,
    body: {
      selection: {
        model: { providerID: "omnixa", id: "shared", connection: accountB },
        sourceRevision: "draft-source-b",
      },
    },
  })
  expect(selections).toEqual([])
})
