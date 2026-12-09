export const popularProviders = ["anthropic", "github-copilot", "openai", "google", "openrouter", "vercel"] as const

export const providerCategories = ["direct", "cloud", "gateway", "local", "other"] as const

export type ProviderCategory = (typeof providerCategories)[number]

export type ProviderOrderItem = {
  readonly id: string
  readonly name: string
}

const categoryMembers: Record<Exclude<ProviderCategory, "other">, readonly string[]> = {
  direct: [
    "anthropic",
    "openai",
    "google",
    "deepseek",
    "xai",
    "mistral",
    "cohere",
    "perplexity",
    "zhipuai",
    "zhipuai-coding-plan",
    "zai",
    "zai-coding-plan",
    "moonshotai",
    "moonshotai-cn",
    "kimi-for-coding",
    "minimax",
    "minimax-cn",
    "minimax-coding-plan",
    "minimax-cn-coding-plan",
    "alibaba",
    "alibaba-cn",
    "stepfun",
    "xiaomi",
    "upstage",
    "llama",
    "inception",
    "bailing",
    "nova",
    "morph",
    "v0",
  ],
  cloud: [
    "github-copilot",
    "amazon-bedrock",
    "google-vertex",
    "google-vertex-anthropic",
    "azure",
    "azure-cognitive-services",
    "cloudflare-workers-ai",
    "cloudflare-ai-gateway",
    "databricks",
    "sap-ai-core",
    "snowflake-cortex",
    "nvidia",
    "digitalocean",
    "ovhcloud",
    "scaleway",
    "vultr",
    "gitlab",
    "github-models",
    "wandb",
    "stackit",
    "evroc",
    "berget",
    "cloudferro-sherlock",
    "kuae-cloud-coding-plan",
    "ollama-cloud",
  ],
  gateway: [
    "openrouter",
    "vercel",
    "groq",
    "togetherai",
    "fireworks-ai",
    "cerebras",
    "deepinfra",
    "huggingface",
    "siliconflow",
    "siliconflow-cn",
    "llmgateway",
    "zenmux",
    "poe",
    "helicone",
    "requesty",
    "fastrouter",
    "aihubmix",
    "302ai",
    "kilo",
    "novita-ai",
    "nebius",
    "baseten",
    "friendli",
    "chutes",
    "venice",
    "nano-gpt",
    "abacus",
    "modelscope",
    "moark",
    "qiniu-ai",
    "qihang-ai",
    "jiekou",
    "iflowcn",
    "io-net",
    "inference",
    "meganova",
    "lucidquery",
    "privatemode-ai",
    "submodel",
    "synthetic",
    "vivgrid",
    "cortecs",
    "firmware",
    "modal",
  ],
  local: ["ollama", "lmstudio", "vllm"],
}

const popularRank = new Map<string, number>(popularProviders.map((id, index) => [id, index]))

const categoryTierRank = new Map<ProviderCategory, number>(
  providerCategories.map((category, index) => [category, index]),
)

const providerCategoryMap = new Map<string, { readonly category: ProviderCategory; readonly rank: number }>()

for (const category of ["direct", "cloud", "gateway", "local"] as const) {
  categoryMembers[category].forEach((id, index) => {
    providerCategoryMap.set(id, { category, rank: index })
  })
}

export function isPopularProvider(id: string): boolean {
  return popularRank.has(id)
}

export function providerCategory(id: string): ProviderCategory {
  return providerCategoryMap.get(id)?.category ?? "other"
}

export function compareProviders(a: ProviderOrderItem, b: ProviderOrderItem): number {
  const aPopular = popularRank.get(a.id)
  const bPopular = popularRank.get(b.id)
  if (aPopular !== undefined && bPopular !== undefined) return aPopular - bPopular
  if (aPopular !== undefined) return -1
  if (bPopular !== undefined) return 1

  const aMeta = providerCategoryMap.get(a.id)
  const bMeta = providerCategoryMap.get(b.id)
  const aTier = categoryTierRank.get(aMeta?.category ?? "other") ?? providerCategories.length
  const bTier = categoryTierRank.get(bMeta?.category ?? "other") ?? providerCategories.length
  if (aTier !== bTier) return aTier - bTier

  if (aMeta && bMeta && aMeta.rank !== bMeta.rank) return aMeta.rank - bMeta.rank

  const byName = a.name.localeCompare(b.name)
  if (byName !== 0) return byName
  return a.id.localeCompare(b.id)
}

export function sortProviders<T extends ProviderOrderItem>(items: readonly T[]): T[] {
  return items.slice().sort(compareProviders)
}

export function sortProviderGroups<
  T extends {
    readonly category: string
    readonly items: ReadonlyArray<{ readonly provider: { readonly name: string } }>
  },
>(a: T, b: T): number {
  return compareProviders(
    { id: a.category, name: a.items[0]?.provider.name ?? a.category },
    { id: b.category, name: b.items[0]?.provider.name ?? b.category },
  )
}

export function partitionProvidersByCategory<T extends ProviderOrderItem>(
  items: readonly T[],
): {
  readonly featured: T[]
  readonly categories: ReadonlyArray<{ readonly id: ProviderCategory; readonly items: T[] }>
  readonly all: T[]
} {
  const all = sortProviders(items)
  const featured = all.filter((item) => isPopularProvider(item.id))
  const grouped = new Map<ProviderCategory, T[]>()

  all.forEach((item) => {
    const category = providerCategory(item.id)
    const bucket = grouped.get(category)
    if (bucket) {
      bucket.push(item)
      return
    }
    grouped.set(category, [item])
  })

  const categories = providerCategories.flatMap((category) => {
    const bucket = grouped.get(category)
    if (!bucket || bucket.length === 0) return []
    return [{ id: category, items: bucket }]
  })

  return { featured, categories, all }
}
