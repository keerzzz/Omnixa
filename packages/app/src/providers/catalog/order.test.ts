import { describe, expect, test } from "bun:test"
import {
  compareProviders,
  isPopularProvider,
  partitionProvidersByCategory,
  popularProviders,
  providerCategory,
  sortProviderGroups,
  sortProviders,
} from "./order"

describe("provider catalog ordering", () => {
  test("ranks the 6 popular providers first in canonical order, then by semantic tier and name", () => {
    const shuffled = [
      { id: "zeta-custom", name: "Zeta Custom" },
      { id: "ollama", name: "Ollama" },
      { id: "groq", name: "Groq" },
      { id: "amazon-bedrock", name: "Amazon Bedrock" },
      { id: "deepseek", name: "DeepSeek" },
      { id: "vercel", name: "Vercel AI Gateway" },
      { id: "alpha-custom", name: "Alpha Custom" },
      { id: "github-copilot", name: "GitHub Copilot" },
      { id: "anthropic", name: "Anthropic" },
      { id: "lmstudio", name: "LM Studio" },
      { id: "xai", name: "xAI" },
      { id: "google", name: "Google" },
      { id: "openrouter", name: "OpenRouter" },
      { id: "openai", name: "OpenAI" },
      { id: "azure", name: "Azure OpenAI" },
    ]

    const sorted = sortProviders(shuffled)
    expect(sorted.map((item) => item.id)).toEqual([
      ...popularProviders,
      "deepseek",
      "xai",
      "amazon-bedrock",
      "azure",
      "groq",
      "ollama",
      "lmstudio",
      "alpha-custom",
      "zeta-custom",
    ])
    // Does not mutate input
    expect(shuffled[0]?.id).toBe("zeta-custom")
  })

  test("classifies built-in providers cleanly and falls back to other for unknown IDs", () => {
    expect(isPopularProvider("anthropic")).toBe(true)
    expect(isPopularProvider("github-copilot")).toBe(true)
    expect(isPopularProvider("deepseek")).toBe(false)

    expect(providerCategory("anthropic")).toBe("direct")
    expect(providerCategory("deepseek")).toBe("direct")
    expect(providerCategory("amazon-bedrock")).toBe("cloud")
    expect(providerCategory("github-copilot")).toBe("cloud")
    expect(providerCategory("openrouter")).toBe("gateway")
    expect(providerCategory("groq")).toBe("gateway")
    expect(providerCategory("ollama")).toBe("local")
    expect(providerCategory("lmstudio")).toBe("local")
    expect(providerCategory("ollama-cloud")).toBe("cloud")
    expect(providerCategory("my-private-relay")).toBe("other")
  })

  test("breaks ties deterministically by provider name then ID", () => {
    expect(compareProviders({ id: "b-relay", name: "Relay" }, { id: "a-relay", name: "Relay" })).toBeGreaterThan(0)
    expect(compareProviders({ id: "a-relay", name: "Alpha" }, { id: "z-relay", name: "Beta" })).toBeLessThan(0)
  })

  test("partitions connectable providers into featured 6 and non-empty semantic category buckets", () => {
    const items = [
      { id: "ollama", name: "Ollama" },
      { id: "openai", name: "OpenAI" },
      { id: "deepseek", name: "DeepSeek" },
      { id: "anthropic", name: "Anthropic" },
      { id: "openrouter", name: "OpenRouter" },
      { id: "custom-a", name: "Custom A" },
    ]

    const partitioned = partitionProvidersByCategory(items)
    expect(partitioned.featured.map((item) => item.id)).toEqual(["anthropic", "openai", "openrouter"])
    expect(partitioned.categories.map((group) => group.id)).toEqual(["direct", "gateway", "local", "other"])
    expect(partitioned.categories.find((group) => group.id === "direct")?.items.map((item) => item.id)).toEqual([
      "anthropic",
      "openai",
      "deepseek",
    ])
    expect(partitioned.categories.find((group) => group.id === "cloud")).toBeUndefined()
    expect(partitioned.all.map((item) => item.id)).toEqual([
      "anthropic",
      "openai",
      "openrouter",
      "deepseek",
      "ollama",
      "custom-a",
    ])
  })

  test("separates hosted ollama-cloud into cloud while keeping local runtimes in local", () => {
    const partitioned = partitionProvidersByCategory([
      { id: "ollama-cloud", name: "Ollama Cloud" },
      { id: "ollama", name: "Ollama" },
      { id: "lmstudio", name: "LM Studio" },
      { id: "amazon-bedrock", name: "Amazon Bedrock" },
    ])

    expect(partitioned.categories.find((group) => group.id === "cloud")?.items.map((item) => item.id)).toEqual([
      "amazon-bedrock",
      "ollama-cloud",
    ])
    expect(partitioned.categories.find((group) => group.id === "local")?.items.map((item) => item.id)).toEqual([
      "ollama",
      "lmstudio",
    ])
  })

  test("sorts model picker groups with the exact same tiered provider ordering", () => {
    const groups = [
      { category: "ollama", items: [{ provider: { name: "Ollama" } }] },
      { category: "deepseek", items: [{ provider: { name: "DeepSeek" } }] },
      { category: "openai", items: [{ provider: { name: "OpenAI" } }] },
      { category: "anthropic", items: [{ provider: { name: "Anthropic" } }] },
    ]

    groups.sort(sortProviderGroups)
    expect(groups.map((group) => group.category)).toEqual(["anthropic", "openai", "deepseek", "ollama"])
  })
})
