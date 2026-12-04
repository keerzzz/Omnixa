import type { PromptFileAttachment, SessionForkBoundary, SessionMessageAssistant } from "@omnixa/client/promise"
import type { JSX } from "solid-js"

/** Cached facts for actions on one ordinary answer text block. */
export type SessionResponseActionInput = {
  readonly userMessageID: string
  readonly assistantMessageID: string
  readonly contentIndex: number
  readonly contentID: string
  readonly text: string
  readonly completed: boolean
  readonly latest: boolean
  /** The settled end of the whole answer group, including later tools and assistants. */
  readonly boundary: SessionForkBoundary | undefined
}

export type SessionResponseActions = (input: SessionResponseActionInput) => JSX.Element

/** Cached facts for response-group delivery summaries rendered once at the end of a group. */
export type SessionResponseDeliveryInput = {
  readonly userMessageID: string
  /** All assistant messages the timeline groups under this user, even when their rows are hidden. */
  readonly assistantMessages: readonly SessionMessageAssistant[]
  readonly completed: boolean
  readonly latest: boolean
  /** The settled end of the whole response group, matching `SessionResponseActionInput.boundary`. */
  readonly boundary: SessionForkBoundary | undefined
}

export type SessionResponseDelivery = (input: SessionResponseDeliveryInput) => JSX.Element

export type SessionUserComment =
  | {
      type?: "file"
      path: string
      comment: string
      selection?: {
        startLine: number
        endLine: number
      }
    }
  | {
      /** A comment on something other than file lines, such as an element picked in a page. */
      type: "note"
      comment: string
      label: string
      icon: string
    }

/** An attachment delivered to the model as a path on the server instead of inline bytes. */
export type SessionUserAttachmentReference = {
  name: string
  mime: string
  path: string
}

export type SessionUserActions = {
  openAttachment?: (file: PromptFileAttachment) => void
  revert?: (input: { sessionID: string; messageID: string }) => Promise<void> | void
  /**
   * An input the server has not delivered yet. Like the TUI, a pending steer can move to the queue or be deleted;
   * it shows as waiting only while `steering` behind delivered work or `stranded` by an execution that ended.
   */
  pending?: {
    status: (messageID: string) => "starting" | "steering" | "stranded" | "queued" | undefined
    queue: (input: { sessionID: string; messageID: string }) => Promise<void>
    remove: (input: { sessionID: string; messageID: string }) => Promise<void>
  }
}
