import { expect, sourceURL, story } from "../../storybook/playwright/story"

const source = (path: string) => sourceURL(new URL(path, import.meta.url))

story.beforeEach(async ({ page }) => {
  await page.goto(source("./assistant-host.html"), { waitUntil: "commit" })
  await page.locator('html[data-host-ready="true"]').waitFor({ state: "attached" })
})

story(
  "answer sources use the live response slot, reject stale replies and do not query remote or hidden sessions",
  async ({ page }) => {
    const result = await page.evaluate(
      async (urls) => {
        const [{ mountExtensions, until, createSignal }, { builtins }] = await Promise.all([
          import(urls.fixture),
          import(urls.builtins),
        ])

        const definition = builtins.find((d: { id: string }) => d.id === "assistant-citations")

        if (!definition) return { registered: false }
        const [local, setLocal] = createSignal(true)
        const [current, setCurrent] = createSignal("ses_one")
        const [text, setText] = createSignal("The answer is: “Saturday is free.”")
        const [native, setNative] = createSignal(true)
        const [copied, setCopied] = createSignal(false)
        const [active, setActive] = createSignal(true)
        const pending = Promise.withResolvers<{ status: string; title: string; line: number; text: string }>()
        const calls: string[] = []

        const messages = () => [
          { id: "msg_input", type: "user" },
          {
            id: "msg_tool",
            origin: copied() ? { kind: "historical" } : { kind: "step", sessionID: "ses_one" },
            type: "assistant",
            content: [
              {
                type: "tool",
                name: "kb_read",
                id: "read1",
                state: {
                  status: "completed",
                  metadata: native() ? { answerSource: true } : {},
                  input: { id: "kb_a", line: 3 },
                  content: [{ type: "text", text: "Saturday is free." }],
                },
              },
            ],
          },
          { id: "msg_answer", type: "assistant", content: [{ type: "text", text: text() }] },
        ]

        const client = {
          session: {
            answerSource: async (input: { kind?: string }) => {
              calls.push(input.kind ?? "list")

              return input.kind ? pending.promise : { status: "listed", kinds: ["kb", "notebook"] }
            },
          },
        }

        const server = {
          id: "local",
          client,
          attempt: 1,
          connected: true,
          compatible: true,
          data: { session: { get: () => ({ mode: "assistant" }), message: { list: messages } } },
        }

        const host = mountExtensions({
          definitions: [definition],
          responseActions: () => ({
            screen: {},
            source: {},
            get canonicalLocal() {
              return local()
            },
            get session() {
              return { id: current(), key: `local\n${current()}`, server }
            },
            get text() {
              return text()
            },
            get active() {
              return active()
            },
            userMessageID: "msg_input",
            assistantMessageID: "msg_answer",
            contentID: "msg_answer:text:0",
            contentIndex: 0,
            completed: true,
            latest: true,
          }),
        })

        host.release()
        await until(() => host.ready())

        const button = (label: string) =>
          Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
            (b) => b.textContent?.trim() === label,
          )

        await until(() => !!button("View sources"))
        const eager = calls.length
        setLocal(false)
        await until(() => !button("View sources"))
        setLocal(true)
        setActive(false)
        await until(() => !button("View sources"))
        setActive(true)
        setText("[[Desk guide]] kb://kb_a")
        await until(() => !button("View sources"))
        setText("It is not true that Saturday is free.")
        await new Promise((resolve) => requestAnimationFrame(resolve))
        const substring = !!button("View sources")
        setText("Information:\n> Saturday is free.")
        await until(() => !!button("View sources"))
        setNative(false)
        await new Promise((resolve) => requestAnimationFrame(resolve))
        const unmarked = !!button("View sources")
        setNative(true)
        setCopied(true)
        await new Promise((resolve) => requestAnimationFrame(resolve))
        const historical = !!button("View sources")
        setCopied(false)
        setText("Saturday is free.")
        await until(() => !!button("View sources"))
        button("View sources")?.click()
        await until(() => !!button("Notebook passage"))
        button("Notebook passage")?.click()
        await until(() => calls.includes("notebook"))
        setCurrent("ses_other")
        pending.resolve({ status: "available", title: "Stale", text: "OLD PASSAGE", line: 1 })
        await pending.promise
        await new Promise((resolve) => requestAnimationFrame(resolve))
        const stale = document.body.textContent?.includes("OLD PASSAGE") ?? false
        host.unmount()

        return { registered: true, eager, calls, stale, substring, unmarked, historical }
      },
      { fixture: source("./extension-host.fixture.tsx"), builtins: source("../../gui-extensions/src/renderer.ts") },
    )

    expect(result).toEqual({
      registered: true,
      eager: 0,
      calls: ["list", "notebook"],
      stale: false,
      substring: false,
      unmarked: false,
      historical: false,
    })
  },
)

story(
  "mixed quotes follow the answer order, use one chooser and cancel the other quote's pending passage",
  async ({ page }) => {
    const result = await page.evaluate(
      async (urls) => {
        const [{ mountExtensions, until, createSignal }, { builtins }] = await Promise.all([
          import(urls.fixture),
          import(urls.builtins),
        ])

        const a = "East only",
          b = "Opens at ten"

        const text = `Incidental ${a} detail. “${b}” first. “${a}” next.`
        const [collision, setCollision] = createSignal(false)
        const late = Promise.withResolvers<{ status: string; title: string; line: number; text: string }>()
        const calls: string[] = []
        const signals: AbortSignal[] = []

        const tool = (id: string, key: string, line: string) => ({
          type: "tool",
          id,
          name: "kb_read",
          state: {
            status: "completed",
            metadata: { answerSource: true },
            input: { id: key, line: 3 },
            content: [{ type: "text", text: line }],
          },
        })

        const messages = () => [
          { type: "user", id: "input" },
          {
            type: "assistant",
            id: "read",
            origin: { kind: "step", sessionID: "session" },
            content: [
              tool("a", "kb_a", a),
              tool("repeat", "kb_a", a),
              tool("b", "kb_b", b),
              ...(collision() ? [tool("other", "kb_other", ` ${b} `)] : []),
            ],
          },
          { type: "assistant", id: "answer", content: [{ type: "text", text }] },
        ]

        const server = {
          connected: true,
          compatible: true,
          attempt: 1,
          data: { session: { get: () => ({ mode: "assistant" }), message: { list: messages } } },
          client: {
            session: {
              answerSource: (i: { callID: string; kind?: string }, options: { signal: AbortSignal }) => {
                calls.push(`${i.callID}:${i.kind ?? "list"}`)

                if (!i.kind)
                  return Promise.resolve({ status: "listed", kinds: i.callID === "b" ? ["kb", "notebook"] : ["kb"] })

                if (i.kind === "notebook") {
                  signals.push(options.signal)

                  return late.promise
                }

                return Promise.resolve({ status: "available", title: "Entrance", text: "East only", line: 3 })
              },
            },
          },
        }

        const host = mountExtensions({
          definitions: builtins.filter((d: { id: string }) => d.id === "assistant-citations"),
          responseActions: () => ({
            source: { key: "source" },
            screen: {},
            session: { key: "local/session", id: "session", server },
            canonicalLocal: true,
            active: true,
            completed: true,
            text,
            contentIndex: 0,
            userMessageID: "input",
            assistantMessageID: "answer",
            contentID: "text:0",
          }),
        })

        host.release()
        await until(() => host.ready())
        const buttons = () => Array.from(document.querySelectorAll<HTMLButtonElement>("button"))
        const find = (label: string) => buttons().find((el) => el.textContent?.trim() === label)
        await until(() => !!find("View sources"))
        const count = buttons().filter((el) => el.textContent?.trim() === "View sources").length

        if (count !== 1) {
          host.unmount()

          return { count }
        }

        find("View sources")?.click()
        await until(() => !!find(b))

        const order = buttons()
          .map((el) => el.textContent?.trim())
          .filter((s) => s === a || s === b)

        const eager = calls.length
        find(b)?.click()
        await until(() => !!find("Notebook passage"))
        find("Notebook passage")?.click()
        await until(() => signals.length === 1)
        find(a)?.click()
        await until(() => !!find("Knowledge passage"))
        find("Knowledge passage")?.click()
        await until(() => !!document.querySelector("[data-source-position]"))
        late.resolve({ status: "available", title: "Wrong", text: "Late notebook text", line: 7 })
        await late.promise
        const pane = document.querySelector("[data-answer-source-reader]")
        const correct = pane?.textContent?.includes("Entrance") && !pane.textContent.includes("Late notebook text")
        setCollision(true)
        await until(() => !document.querySelector("[data-answer-source-reader]"))
        find("View sources")?.click()
        await until(() => !!find("Knowledge passage"))
        const ambiguous = !find("Notebook passage") && !find(b)
        host.unmount()

        return { count, order, eager, calls, aborted: signals[0].aborted, correct, ambiguous }
      },
      { fixture: source("./extension-host.fixture.tsx"), builtins: source("../../gui-extensions/src/renderer.ts") },
    )

    expect(result).toEqual({
      count: 1,
      order: ["Opens at ten", "East only"],
      eager: 0,
      calls: ["b:list", "b:notebook", "a:list", "a:kb", "a:list"],
      aborted: true,
      correct: true,
      ambiguous: true,
    })
  },
)
