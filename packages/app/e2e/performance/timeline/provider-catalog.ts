import { mockOmnixaServer } from "../../utils/mock-server"
import { fixture, installStressSessionTabs, installTimelineSettings, pageMessages } from "../../utils/session-fixture"

export const count = Number(process.env.PROVIDER_MEMORY_MODELS ?? 1200)

export async function installCatalog(page: Parameters<typeof mockOmnixaServer>[0]) {
  const provider = fixture.provider.all[0]
  const selected = { ...provider.models["claude-opus-4-6"] }

  const models = {
    [selected.id]: selected,
    ...Object.fromEntries(
      Array.from({ length: count - 1 }, (_, index) => {
        const id = `catalog-model-${index}`

        return [
          id,
          {
            id,
            name: `Catalog model ${index}`,
            cost: { input: 1, output: 2 },
            limit: { context: 200_000, output: 8192 },
            variants: { high: { reasoningEffort: "high" } },
          },
        ]
      }),
    ),
  }

  const mock = await mockOmnixaServer(page, {
    directory: fixture.directory,
    project: fixture.project,
    sessions: fixture.sessions.map((session) => ({
      ...session,
      model: { id: selected.id, providerID: provider.id },
      selectionRevision: 0,
    })),
    pageMessages,
    provider: {
      ...fixture.provider,
      all: [{ ...provider, models }],
    },
  })

  await installTimelineSettings(page)
  await installStressSessionTabs(page)
  await page.addInitScript(
    ({ providerID, modelIDs }) => {
      localStorage.setItem(
        "omnixa.global.dat:model",
        JSON.stringify({
          user: modelIDs.map((modelID) => ({ providerID, modelID, visibility: "show" })),
          recent: [],
          variant: {},
        }),
      )
    },
    { providerID: provider.id, modelIDs: Object.keys(models) },
  )

  return { provider, selected, mock }
}
