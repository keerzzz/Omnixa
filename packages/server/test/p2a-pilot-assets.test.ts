import { expect } from "bun:test"
import { Effect } from "effect"
import { CustomProfile } from "@omnixa/schema/custom-profile"
import { evaluate } from "../../core/src/permission/effective"
import { parseAgentAssetConfig } from "../../core/src/agent/asset-bridge"
import { it } from "../../core/test/lib/effect"
import { pilotMaterial, reviewerAgent, reviewerAgentRevision, reviewerProfile } from "./fixture/p2a-pilot-assets"

/**
 * The pilot's fixed assets must pass the production parsers before any pilot run is approved: the Agent's rules must
 * reach its runtime config, and the Profile's root must carry the Agent's actual revision.
 */

const frontmatter = (content: string) => {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(content)

  if (!match?.[1] || match[2] === undefined) throw new Error("The sample has no frontmatter")

  return { config: match[1], body: match[2] }
}

it.live("the pilot Agent's permission rules reach its runtime config", () =>
  Effect.gen(function* () {
    const parsed = frontmatter(reviewerAgent)
    // Read the config exactly as the asset parser does: the YAML block under `config:`.
    const configLine = parsed.config.split("\n").find((line) => line.startsWith("config:"))
    const config = configLine
      ? parsed.config
          .slice(parsed.config.indexOf(configLine) + "config: |\n".length)
          .split("\n")
          .map((line) => line.replace(/^ {2}/, ""))
          .join("\n")
      : undefined

    expect(configLine).toBe("config: |")

    const info = parseAgentAssetConfig(config)

    expect(info).toBeDefined()

    const rules = info?.permissions ?? []

    // The first rule denies everything; the rest allow reading only the pilot's own material.
    expect(rules[0]).toEqual({ action: "*", resource: "*", effect: "deny" })

    // Checked with the actions the actual tools ask for, against the paths they would touch.
    const material = `${pilotMaterial}readme.md`

    expect(evaluate(rules, "read", material)).toBe("allow")

    // The pilot opens reading only: writing, running commands, and the other search tools are refused rather than
    // escalated to a prompt.
    expect(evaluate(rules, "edit", material)).toBe("deny")
    expect(evaluate(rules, "shell", material)).toBe("deny")
    expect(evaluate(rules, "grep", material)).toBe("deny")
    expect(evaluate(rules, "glob", material)).toBe("deny")

    // Anything outside the pilot's material is refused for every action, including reading.
    expect(evaluate(rules, "read", "src/index.ts")).toBe("deny")
    expect(evaluate(rules, "edit", "src/index.ts")).toBe("deny")
    expect(evaluate(rules, "shell", "src/index.ts")).toBe("deny")
  }),
)

it.live("the pilot Profile's root carries the Agent's actual revision", () =>
  Effect.gen(function* () {
    const parsed = CustomProfile.decodeProfile(
      yield* Effect.sync(() => {
        const decoded = Bun.YAML.parse(reviewerProfile)

        if (decoded === null || typeof decoded !== "object") throw new Error("The sample Profile is not an object")

        return decoded
      }),
    )

    expect(parsed.root).toMatchObject({
      kind: "agent",
      source: "asset",
      id: "p2a-code-reviewer",
      relativePath: "p2a-code-reviewer.md",
      revision: reviewerAgentRevision,
    })
  }),
)
