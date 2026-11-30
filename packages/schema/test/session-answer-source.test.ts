import { expect, test } from "bun:test"
import { SessionAnswerSource } from "../src/session-answer-source.js"

test("quote boundaries preserve complete, literal passage text", () => {
  for (const answer of ["no", "Answer:\nno", "Answer:\r\n> no", 'It says "no".', "答复是“no”。", "答复是「no」。"]) {
    expect(SessionAnswerSource.quoteIndex(answer, "no")).toBeGreaterThanOrEqual(0)
  }
  for (const answer of ["notebook", "Say no please", "> nobody", "“no longer”", "NO", "[[no]]", "kb://no"]) {
    expect(SessionAnswerSource.quoteIndex(answer, "no")).toBe(-1)
  }
  expect(SessionAnswerSource.quoteIndex("“a[b].”", "a[b].")).toBeGreaterThanOrEqual(0)
  expect(SessionAnswerSource.quoteIndex("\n", " ")).toBe(-1)
  expect(SessionAnswerSource.quoteIndex("a\nb", "a\nb")).toBe(-1)
})

test("first quoted position follows the answer, not an earlier incidental substring or the read order", () => {
  const answer = "首先 notebook 不是引文。\r\n  > 开门\r\n然后是“no”。\nno"
  expect(SessionAnswerSource.quoteIndex(answer, "no")).toBe(answer.indexOf("“no”") + 1)
  expect(SessionAnswerSource.quoteIndex(answer, " 开门 ")).toBe(answer.indexOf("开门"))
  expect(SessionAnswerSource.quoteIndex('  hello\n"hello"', "hello")).toBe(2)
  expect(SessionAnswerSource.quoteIndex("notebook", "no")).toBe(-1)
})
