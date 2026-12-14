import fs from "fs/promises"
import path from "path"
import { describe, expect } from "bun:test"
import { Effect, Layer } from "effect"
import { LLMClient } from "@omnixa/ai"
import { TestLLM } from "@omnixa/ai/testing"
import { Agent } from "@omnixa/core/agent"
import { Bus } from "@omnixa/core/bus"
import { CommandAsset } from "@omnixa/core/command-asset"
import { Database } from "@omnixa/core/database/database"
import { DelegationService } from "@omnixa/core/delegation/service"
import { AppNodeBuilder } from "@omnixa/core/effect/app-node-builder"
import { LayerNodePlatform } from "@omnixa/core/effect/app-node-platform"
import { Location } from "@omnixa/core/location"
import { LocationServiceMap } from "@omnixa/core/location-service-map"
import { MetaAgentService } from "@omnixa/core/meta-agent/service"
import { Model } from "@omnixa/core/model"
import { Project } from "@omnixa/core/project"
import { PromptAsset } from "@omnixa/core/prompt-asset"
import { Provider } from "@omnixa/core/provider"
import { AbsolutePath } from "@omnixa/core/schema"
import { Session } from "@omnixa/core/session"
import { SessionComposition } from "@omnixa/core/session/composition"
import { SkillAsset } from "@omnixa/core/skill-asset"
import { WorkPresetService } from "@omnixa/core/work-preset-service"
import { WorkflowAsset } from "@omnixa/core/workflow-asset"
import { Composition } from "@omnixa/schema/composition"
import { Model as ModelSchema } from "@omnixa/schema/model"
import { Provider as ProviderSchema } from "@omnixa/schema/provider"
import { makeGlobalNode } from "@omnixa/util/effect/app-node"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Global } from "@omnixa/util/global"
import { tempGlobalLayer } from "./fixture/global"
import { isolatedLocation } from "./fixture/isolated-location"
import { useOfflineCatalog } from "./fixture/models"
import { tmpdirScoped } from "./fixture/tmpdir"
import { awaitWithTimeout, testEffect } from "./lib/effect"

const adoptionLLM = makeGlobalNode({ service: TestLLM.Test, layer: TestLLM.testLayer(), deps: [] })

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([
      Database.node,
      Bus.node,
      Project.node,
      Session.node,
      SessionComposition.node,
      MetaAgentService.node,
      DelegationService.node,
      LocationServiceMap.node,
      adoptionLLM,
    ]),
    [
      Global.node.replace(tempGlobalLayer),
      Bus.node.replace(Bus.configured({ persist: true })),
      ...isolatedLocation,
      LayerNodePlatform.llmClient.replace(
        makeGlobalNode({
          service: LLMClient.Service,
          layer: Layer.effect(LLMClient.Service, TestLLM.Test),
          deps: [adoptionLLM],
        }),
      ),
    ],
  ),
)

const registerTestModel = Effect.fnUntraced(function* (location: Location.Ref) {
  const model = ModelSchema.Ref.make({
    providerID: ProviderSchema.ID.make("work-adoption-provider"),
    id: ModelSchema.ID.make("work-adoption-model"),
  })
  const locations = yield* LocationServiceMap.Service
  yield* useOfflineCatalog([
    {
      info: Provider.Info.make({
        ...Provider.Info.empty(model.providerID),
        activation: "enabled",
        package: "@omnixa/ai/providers/openai/responses",
      }),
      models: [Model.Info.make(Model.Info.default(model.providerID, model.id))],
    },
  ]).pipe(Effect.provide(locations.get(location)))
  const projects = yield* Project.Service
  yield* projects.resolve(location.directory)
  return model
})

describe("Session Work adoption & frozen snapshot (AC03)", () => {
  it.live("serves frozen Playbook, PromptRef, SkillRef, and CommandRef after disk files are deleted", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
      const model = yield* registerTestModel(location)

      const promptFile = path.join(dir.path, ".omnixa", "prompts", "frozen-prompt.md")
      const skillFile = path.join(dir.path, ".omnixa", "skills", "frozen-skill.md")
      const commandFile = path.join(dir.path, ".omnixa", "commands", "frozen-cmd.md")
      const presetFile = path.join(dir.path, ".omnixa", "work-presets", "frozen-playbook.md")

      yield* Effect.promise(async () => {
        await fs.mkdir(path.dirname(promptFile), { recursive: true })
        await fs.mkdir(path.dirname(skillFile), { recursive: true })
        await fs.mkdir(path.dirname(commandFile), { recursive: true })
        await fs.mkdir(path.dirname(presetFile), { recursive: true })
        await fs.writeFile(
          promptFile,
          "---\nkind: prompt\nname: Frozen Prompt\ndescription: Frozen prompt desc\n---\nFROZEN_PROMPT_TEXT_V1\n",
        )
        await fs.writeFile(
          skillFile,
          "---\nkind: skill\nname: frozen-skill\ndescription: Frozen skill desc\n---\nFROZEN_SKILL_BODY_V1\n",
        )
        await fs.writeFile(
          commandFile,
          "---\nkind: command\nname: frozen-cmd\ndescription: Frozen command desc\ninvocation: /frozen-cmd\n---\nFROZEN_COMMAND_EXPANDED: $ARGUMENTS\n",
        )
      })

      const locations = yield* LocationServiceMap.Service
      const resolvedRefs = yield* Effect.gen(function* () {
        const prompts = yield* PromptAsset.Service
        const skills = yield* SkillAsset.Service
        const commands = yield* CommandAsset.Service
        const promptSel = yield* prompts.select("location")
        const skillSel = yield* skills.select("location")
        const commandSel = yield* commands.select("location")
        const prompt = yield* promptSel.getByPath("frozen-prompt.md")
        const skill = yield* skillSel.getByPath("frozen-skill.md")
        const command = yield* commandSel.getByPath("frozen-cmd.md")
        return { prompt, skill, command }
      }).pipe(Effect.provide(locations.get(location)))

      const linkedAssets: ReadonlyArray<Composition.AssetRef> = [
        new Composition.PromptRef({
          kind: "prompt",
          relativePath: resolvedRefs.prompt.relativePath,
          revision: Composition.Revision.make(resolvedRefs.prompt.revision),
          target: resolvedRefs.prompt.target,
        }),
        new Composition.SkillRef({
          kind: "skill",
          relativePath: resolvedRefs.skill.relativePath,
          revision: Composition.Revision.make(resolvedRefs.skill.revision),
          target: resolvedRefs.skill.target,
        }),
        new Composition.CommandRef({
          kind: "command",
          relativePath: resolvedRefs.command.relativePath,
          revision: Composition.Revision.make(resolvedRefs.command.revision),
          target: resolvedRefs.command.target,
        }),
      ]

      const preset = yield* Effect.gen(function* () {
        const presets = yield* WorkPresetService.Service
        return yield* presets.apply({
          scope: "location",
          overwrite: true,
          candidate: {
            id: "frozen-playbook",
            title: "Frozen Playbook",
            category: "it-development",
            description: "Test frozen playbook",
            guided: false,
            guidance: "FROZEN_PLAYBOOK_GUIDANCE_V1",
            questions: [],
            outputType: "markdown",
            artifact: { title: "Deliverable", filename: "deliverable.md" },
            recommendedAgent: "work-orchestrator",
            requireReview: false,
            linkedAssets,
          },
        })
      }).pipe(Effect.provide(locations.get(location)))

      const sessions = yield* Session.Service
      const session = yield* sessions.create({
        mode: "work",
        location,
        model,
        workAdoption: {
          source: "preset",
          presetID: preset.id,
          presetRevision: preset.revision,
        },
      })

      // Delete/mutate all disk assets AFTER Session.create froze them.
      yield* Effect.promise(async () => {
        await fs.writeFile(
          presetFile,
          "---\nid: frozen-playbook\ntitle: Mutated\ncategory: it-development\ndescription: mut\nguided: false\noutputType: markdown\nartifact:\n  title: M\n  filename: m.md\n---\nMUTATED_ON_DISK\n",
        )
        await fs.rm(promptFile, { force: true })
        await fs.rm(skillFile, { force: true })
        await fs.rm(commandFile, { force: true })
      })

      const llm = yield* TestLLM.Test
      yield* llm.serve((req) =>
        TestLLM.text(
          req.system.some((part) => part.text.includes("title")) ? "Work Title" : "Drafted response",
          "work-adoption",
        ),
      )
      yield* sessions.prompt({
        sessionID: session.id,
        text: "Produce the document",
        resume: false,
      })
      yield* awaitWithTimeout(sessions.resume(session.id), "Work session run did not finish", "10 seconds")

      const requests = yield* llm.requests()
      const mainRequests = requests.filter((req) =>
        req.system.some((part) => part.text.includes("FROZEN_PLAYBOOK_GUIDANCE_V1")),
      )
      expect(mainRequests).toHaveLength(1)
      const firstRequest = mainRequests[0]
      if (!firstRequest) throw new Error("Expected main request")
      const systemText = firstRequest.system.map((part) => part.text).join("\n")
      expect(systemText).toContain("FROZEN_PLAYBOOK_GUIDANCE_V1")
      expect(systemText).toContain("FROZEN_PROMPT_TEXT_V1")
      expect(systemText).toContain("frozen-skill")
      expect(systemText).not.toContain("MUTATED_ON_DISK")

      // Command execution also uses the frozen CommandRef after disk removal.
      yield* sessions.command({
        sessionID: session.id,
        command: "frozen-cmd",
        text: "hello-arg",
      })
      yield* awaitWithTimeout(sessions.wait(session.id), "Work command run did not finish", "10 seconds")
      const afterCmd = yield* llm.requests()
      const cmdRequests = afterCmd.filter((req) =>
        JSON.stringify(req.messages).includes("FROZEN_COMMAND_EXPANDED: hello-arg"),
      )
      expect(cmdRequests).toHaveLength(1)
    }),
  )

  it.live("freezes work-orchestrator as workflow coordinator and blocks coordinator switching", () =>
    Effect.gen(function* () {
      const dir = yield* tmpdirScoped()
      const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
      const model = yield* registerTestModel(location)

      const workflowFile = path.join(dir.path, ".omnixa", "workflows", "formal-work.yaml")
      yield* Effect.promise(async () => {
        await fs.mkdir(path.dirname(workflowFile), { recursive: true })
        await fs.writeFile(
          workflowFile,
          [
            "kind: workflow",
            "name: formal-work",
            "description: Formal work workflow",
            "version: 1.0.0",
            "triggers: []",
            "steps:",
            "  - id: draft",
            '    name: "Draft Step"',
            '    agent: "work-orchestrator"',
            "    input: {}",
            "",
          ].join("\n"),
        )
      })

      const locations = yield* LocationServiceMap.Service
      const wf = yield* Effect.gen(function* () {
        const workflows = yield* WorkflowAsset.Service
        yield* workflows.reload()
        return yield* workflows.getByPath("formal-work.yaml")
      }).pipe(Effect.provide(locations.get(location)))

      const sessions = yield* Session.Service
      const session = yield* sessions.create({
        mode: "work",
        agent: Agent.ID.make("work-orchestrator"),
        location,
        model,
        workAdoption: {
          source: "workflow",
          workflow: new Composition.WorkflowRef({
            kind: "workflow",
            relativePath: wf.relativePath,
            revision: Composition.Revision.make(wf.revision),
          }),
        },
      })
      expect(session.agent).toBe(Agent.ID.make("work-orchestrator"))
      expect(session.workContract?.source).toBe("workflow")
      expect(session.workContract?.coordinator).toBe("work-orchestrator")

      const err = yield* sessions
        .switchAgent({
          sessionID: session.id,
          agent: Agent.ID.make("meta"),
        })
        .pipe(Effect.flip)
      expect(err._tag).toBe("Session.ControllerConflictError")
      if (err._tag === "Session.ControllerConflictError") {
        expect(err.kind).toBe("work_workflow_agent_locked")
      }

      const missingAgentWorkflow = path.join(dir.path, ".omnixa", "workflows", "missing-dep.yaml")
      yield* Effect.promise(() =>
        fs.writeFile(
          missingAgentWorkflow,
          [
            "kind: workflow",
            "name: missing-dep",
            "description: Workflow referencing an unavailable step agent",
            'version: "1.0.0"',
            "triggers: []",
            "steps:",
            "  - id: draft",
            '    name: "Draft Step"',
            '    agent: "missing-step-agent"',
            "    input: {}",
            "",
          ].join("\n"),
        ),
      )
      const missingWf = yield* Effect.gen(function* () {
        const workflows = yield* WorkflowAsset.Service
        yield* workflows.reload()
        return yield* workflows.getByPath("missing-dep.yaml")
      }).pipe(Effect.provide(locations.get(location)))
      const missingErr = yield* sessions
        .create({
          mode: "work",
          agent: Agent.ID.make("work-orchestrator"),
          location,
          model,
          workAdoption: {
            source: "workflow",
            workflow: new Composition.WorkflowRef({
              kind: "workflow",
              relativePath: missingWf.relativePath,
              revision: Composition.Revision.make(missingWf.revision),
            }),
          },
        })
        .pipe(Effect.flip)
      expect(missingErr).toMatchObject({
        _tag: "SessionWork.AdoptionError",
        code: "workflow_unknown_agent",
      })

      const mismatchPrompt = yield* sessions
        .prompt({
          sessionID: session.id,
          text: "Attempt to run a different workflow revision.",
          workWorkflow: {
            kind: "run",
            workflow: new Composition.WorkflowRef({
              kind: "workflow",
              relativePath: missingWf.relativePath,
              revision: Composition.Revision.make(missingWf.revision),
            }),
          },
        })
        .pipe(Effect.flip)
      expect(mismatchPrompt._tag).toBe("Session.WorkWorkflowError")
    }),
  )
})
