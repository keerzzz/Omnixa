import { expect, test } from "bun:test"
import { Schema } from "effect"
import { Prompt } from "../src/prompt.js"
import { PromptInput } from "../src/prompt-input.js"
import { SessionInbox } from "../src/session-inbox.js"
import { SessionMessage } from "../src/session-message.js"

test("prompt context remains an optional typed part of the same user input", () => {
  expect(Schema.encodeSync(PromptInput.Prompt)({ text: "Question", context: undefined })).toEqual({ text: "Question" })
  expect(Schema.encodeSync(Prompt)({ text: "Question", context: undefined })).toEqual({ text: "Question" })
  const input = { text: "Question", context: ["Selected code"] }
  expect(Schema.decodeUnknownSync(PromptInput.Prompt)(input)).toEqual(input)
  expect(Schema.decodeUnknownSync(SessionInbox.UserPayload)(input)).toEqual(input)
  expect(Prompt.fromUserMessage(input)).toEqual(input)
  expect(SessionMessage.User.fields.context).toBe(Prompt.fields.context)
})

test("prompt context rejects values outside its public contract", () => {
  expect(() => Schema.decodeUnknownSync(PromptInput.Prompt)({ text: "Question", context: [123] })).toThrow()
  expect(() =>
    Schema.decodeUnknownSync(SessionInbox.UserPayload)({ text: "Question", context: "Selected code" }),
  ).toThrow()
})
