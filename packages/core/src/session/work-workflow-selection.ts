import { Composition } from "@omnixa/schema/composition"
import { PromptInput } from "@omnixa/schema/prompt-input"
import { Schema } from "effect"

export const WorkRunSelection = Schema.Struct({
  ...PromptInput.WorkWorkflowRunRequest.fields,
  workflowName: Schema.String,
  agents: Schema.Array(Composition.AgentRef),
})

export const WorkWorkflowSelection = Schema.Union([WorkRunSelection, PromptInput.WorkWorkflowRetryRequest])

export const encodeWorkWorkflow = Schema.encodeSync(WorkWorkflowSelection)

export const decodeWorkWorkflow = Schema.decodeUnknownOption(WorkWorkflowSelection)

/** Builds the temporary composition payload forwarded to the workflow `task` tool. */
export function workWorkflowComposition(selection: typeof WorkRunSelection.Type) {
  return new Composition.TemporaryInput({
    source: "temporary",
    agents: selection.agents,
    workflow: selection.workflow,
    bindings: {},
    presentation: "native",
    requestedCapabilities: [],
  })
}
