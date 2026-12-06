import { SessionCommunication } from "@omnixa/schema/session-communication"
import { Schema } from "effect"
import type { SessionTargetRef, Storage } from "../sdk"

class SendRequest extends Schema.Class<SendRequest>("SessionManagement.CommunicationSendRequest")({
  kind: Schema.Literal("send"),
  payload: Schema.toEncoded(SessionCommunication.Send),
}) {}

class ReplyRequest extends Schema.Class<ReplyRequest>("SessionManagement.CommunicationReplyRequest")({
  kind: Schema.Literal("reply"),
  communicationID: Schema.toEncoded(SessionCommunication.ID),
  payload: Schema.toEncoded(SessionCommunication.Reply),
}) {}

const Request = Schema.Union([Schema.Struct(SendRequest.fields), Schema.Struct(ReplyRequest.fields)])

export const decodeRequest = Schema.decodeUnknownOption(Request)

class CommunicationDraft extends Schema.Class<CommunicationDraft>("SessionManagement.CommunicationDraft")({
  selected: Schema.optional(Schema.String),
  open: Schema.Boolean,
  replyTo: Schema.optional(Schema.String),
  targetSessionID: Schema.String,
  contentKind: Schema.Literals(["text", "session"]),
  text: Schema.String,
  contentSessionID: Schema.String,
  scope: Schema.Literals(["reference", "output", "full"]),
  delivery: Schema.Literals(["queue", "steer"]),
  trigger: Schema.Boolean,
  request: Schema.optional(Request),
  acknowledged: Schema.optional(Schema.String),
}) {}

/**
 * Opens the persisted communication draft of `target`, shared by the Communications form and the steer shortcut.
 *
 * @param storage - The extension's storage.
 * @param target - The root Session whose communications the draft belongs to.
 */
export function communicationDraft(storage: Storage, target: SessionTargetRef) {
  return storage.store(`communication.${target.key}`, {
    schema: Schema.Struct(CommunicationDraft.fields),
    initial: {
      open: false,
      targetSessionID: "",
      contentKind: "text",
      text: "",
      contentSessionID: target.id,
      scope: "reference",
      delivery: "queue",
      trigger: true,
    },
  })
}
