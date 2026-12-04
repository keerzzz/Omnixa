/**
 * The P2a pilot's fixed assets. Loading them is a separate, later step; this file only defines what a pilot run
 * would load, so its content can be reviewed and digested before anything is installed or executed.
 *
 * The Agent denies by default and allows only `read` on the pilot's synthetic material. The rules live in the
 * frontmatter `config` field, which is the only place the production parser reads them from, and they use the
 * actions the actual tools ask for: `read`, `edit`, and `shell`.
 */

/** The synthetic material the pilot may read; nothing else in the project is reachable. */
export const pilotMaterial = "notes/"

const agentConfig = [
  "permissions:",
  '  - action: "*"',
  '    resource: "*"',
  "    effect: deny",
  '  - action: "read"',
  `    resource: "${pilotMaterial}*"`,
  "    effect: allow",
].join("\n")

/** The read-only reviewer Agent the pilot adopts. */
export const reviewerAgent = [
  "---",
  "kind: agent",
  "name: p2a-code-reviewer",
  "description: Read-only reviewer for the P2a pilot",
  "config: |",
  ...agentConfig.split("\n").map((line) => `  ${line}`),
  "---",
  `Review the files under ${pilotMaterial} and report findings. You may read them only.`,
  "",
].join("\n")

/** The Agent's content revision: the saved Profile's root must carry exactly this value. */
export const reviewerAgentRevision = new Bun.CryptoHasher("sha256").update(reviewerAgent).digest("hex")

/** The saved Profile the Composer entry opens; its root is that Agent at that revision. */
export const reviewerProfile = [
  "kind: custom-profile",
  "name: P2a code reviewer",
  "description: Read-only reviewer",
  "root:",
  "  kind: agent",
  "  source: asset",
  "  id: p2a-code-reviewer",
  "  relativePath: p2a-code-reviewer.md",
  `  revision: ${reviewerAgentRevision}`,
  "agents: []",
  "bindings: {}",
  "presentation: native",
  "requestedCapabilities: []",
  "",
].join("\n")
