import { expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { createStore } from "solid-js/store"
import { createComposerEditor } from "@/composer/editor/interaction"
import type { ComposerPersistedState } from "@/composer/types"

test("late composer focus restoration leaves a newly opened mode listbox in control", async () => {
  const editor = document.createElement("div")
  editor.contentEditable = "true"
  editor.tabIndex = 0
  const trigger = document.createElement("button")
  trigger.setAttribute("aria-haspopup", "listbox")
  const list = document.createElement("ul")
  list.setAttribute("role", "listbox")
  list.tabIndex = -1
  document.body.append(editor, trigger)

  const owner = createRoot((dispose) => {
    const model = createComposerEditor({
      store: createStore<ComposerPersistedState>({ prompt: [], context: { items: [] } }),
      commands: () => [],
      context: () => [],
      searchContextFiles: () => [],
      view: { submit: { stopping: () => false, onStop() {}, onSubmit() {} } },
    })

    model.setEditor(editor)

    return { dispose, model }
  })

  try {
    owner.model.restoreFocus()
    trigger.setAttribute("aria-expanded", "true")
    document.body.append(list)
    list.focus()
    expect(list.matches(":focus")).toBe(true)
    await new Promise(requestAnimationFrame)
    expect(list.matches(":focus")).toBe(true)

    trigger.setAttribute("aria-expanded", "false")
    list.remove()
    trigger.focus()
    owner.model.restoreFocus()
    await new Promise(requestAnimationFrame)
    expect(editor.matches(":focus")).toBe(true)
  } finally {
    owner.dispose()
    editor.remove()
    trigger.remove()
    list.remove()
  }
})
