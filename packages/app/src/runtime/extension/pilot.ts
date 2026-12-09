import type { Definition } from "@omnixa/gui-extensions/sdk"
import p2aCodeReviewer from "@omnixa/gui-extensions/p2a-code-reviewer"
import p2aCodeReviewerRenderer from "@omnixa/gui-extensions/p2a-code-reviewer/renderer"

/**
 * The P2a pilot assembly. One explicit switch decides both halves: this list registers the sample extension, and
 * the sample owns its Composer action and uses the same Sessions.compose SDK as other extensions.
 *
 * The switch is an explicit build-time variable rather than a runtime default, so enabling the pilot is a deliberate
 * build for an isolated run.
 */
const enabled = import.meta.env.VITE_P2A_PILOT === "1"

/** The pilot sample extension, registered only when this build enables the pilot. */
export const pilotExtensions: readonly Definition[] = enabled
  ? [{ ...p2aCodeReviewer, renderer: () => Promise.resolve({ default: p2aCodeReviewerRenderer }) }]
  : []
