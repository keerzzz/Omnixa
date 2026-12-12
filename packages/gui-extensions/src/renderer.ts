import { Extension, type Definition } from "./sdk"
import panelLauncher from "./panel-launcher"
import panelLauncherRenderer from "./panel-launcher/renderer"
import composerAttachments from "./composer-attachments"
import composerAttachmentsRenderer from "./composer-attachments/renderer"
import composerModel from "./composer-model"
import composerModelRenderer from "./composer-model/renderer"
import context from "./context"
import sessionManagement from "./session-management"
import sessionManagementRenderer from "./session-management/renderer"
import skillProposals from "./skill-proposals"
import skillProposalsRenderer from "./skill-proposals/renderer"
import assistantCitations from "./assistant-citations"
import assistantCitationsRenderer from "./assistant-citations/renderer"
import assistantKb from "./assistant-kb"
import assistantKbRenderer from "./assistant-kb/renderer"
import assistantMemory from "./assistant-memory"
import assistantMemoryRenderer from "./assistant-memory/renderer"
import assistantReminder from "./assistant-reminder"
import assistantReminderRenderer from "./assistant-reminder/renderer"
import contextRenderer from "./context/renderer"
import btw from "./btw"
import btwRenderer from "./btw/renderer"
import debug from "./debug"
import debugRenderer from "./debug/renderer"
import terminal from "./terminal"
import terminalRenderer from "./terminal/renderer"
import file from "./file"
import fileRenderer from "./file/renderer"
import review from "./review"
import reviewRenderer from "./review/renderer"
import details from "./details"
import detailsRenderer from "./details/renderer"
import browser from "./browser"
import browserRenderer from "./browser/renderer"
import pairing from "./pairing"
import pairingRenderer from "./pairing/renderer"
import updater from "./updater"
import updaterRenderer from "./updater/renderer"
import ssh from "./ssh"
import sshRenderer from "./ssh/renderer"
import wsl from "./wsl"
import wslRenderer from "./wsl/renderer"
import microsoftOffice from "./microsoft-office"
import microsoftOfficeRenderer from "./microsoft-office/renderer"
import toolResults from "./tool-results"
import toolResultsRenderer from "./tool-results/renderer"
import workWorkbench from "./work-workbench"
import workWorkbenchRenderer from "./work-workbench/renderer"
import assistantNotebook from "./assistant-notebook"
import assistantNotebookRenderer from "./assistant-notebook/renderer"
import assistantPresets from "./assistant-presets"
import assistantPresetsRenderer from "./assistant-presets/renderer"
import sessionNavigation from "./session-navigation"
import sessionNavigationRenderer from "./session-navigation/renderer"
import assetPrompts from "./asset-prompts"
import assetPromptsRenderer from "./asset-prompts/renderer"
import assetSkills from "./asset-skills"
import assetSkillsRenderer from "./asset-skills/renderer"
import customWorkshop from "./custom-workshop"
import customWorkshopRenderer from "./custom-workshop/renderer"

// The window renders once every built-in is active, so the small renderer entries load with the app, like the
// features they replaced. Heavy UI stays behind `lazy()` inside them.
const eager = (setup: Awaited<ReturnType<NonNullable<Definition["renderer"]>>>["default"]) => () =>
  Promise.resolve({ default: setup })

/**
 * Built-in extensions with their renderer entries. The only place host builds name extensions. `builtins.typecheck.ts`
 * checks this composition against the main one.
 */
export const builtins = Extension.compose(
  { ...panelLauncher, renderer: eager(panelLauncherRenderer) },
  { ...sessionManagement, renderer: eager(sessionManagementRenderer) },
  { ...composerAttachments, renderer: eager(composerAttachmentsRenderer) },
  { ...composerModel, renderer: eager(composerModelRenderer) },
  { ...context, renderer: eager(contextRenderer) },
  { ...skillProposals, renderer: eager(skillProposalsRenderer) },
  { ...assistantCitations, renderer: eager(assistantCitationsRenderer) },
  { ...assistantKb, renderer: eager(assistantKbRenderer) },
  { ...assistantMemory, renderer: eager(assistantMemoryRenderer) },
  { ...assistantReminder, renderer: eager(assistantReminderRenderer) },
  { ...btw, renderer: eager(btwRenderer) },
  { ...debug, renderer: eager(debugRenderer) },
  { ...terminal, renderer: eager(terminalRenderer) },
  { ...file, renderer: eager(fileRenderer) },
  { ...review, renderer: eager(reviewRenderer) },
  { ...details, renderer: eager(detailsRenderer) },
  { ...browser, renderer: eager(browserRenderer) },
  { ...pairing, renderer: eager(pairingRenderer) },
  { ...updater, renderer: eager(updaterRenderer) },
  { ...ssh, renderer: eager(sshRenderer) },
  { ...wsl, renderer: eager(wslRenderer) },
  { ...microsoftOffice, renderer: eager(microsoftOfficeRenderer) },
  { ...toolResults, renderer: eager(toolResultsRenderer) },
  { ...workWorkbench, renderer: eager(workWorkbenchRenderer) },
  { ...assistantNotebook, renderer: eager(assistantNotebookRenderer) },
  { ...assistantPresets, renderer: eager(assistantPresetsRenderer) },
  { ...sessionNavigation, renderer: eager(sessionNavigationRenderer) },
  { ...assetPrompts, renderer: eager(assetPromptsRenderer) },
  { ...assetSkills, renderer: eager(assetSkillsRenderer) },
  { ...customWorkshop, renderer: eager(customWorkshopRenderer) },
)
