import type { PromptFileAttachment } from "@omnixa/client/promise"
import type { ModelKey } from "@/providers/models/key"
import { sameKey } from "@/providers/models/key"
import type { PromptModel } from "@/composer/schema"

export function resolveAttachmentDownloadURL(file: PromptFileAttachment) {
  if (file.source.type !== "uri") return `data:${file.mime};base64,${file.data}`

  if (!URL.canParse(file.source.uri)) return undefined
  const parsed = new URL(file.source.uri)

  if (parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "blob:") return parsed.href

  if (
    parsed.protocol === "data:" &&
    !/^data:\s*(?:text\/html|application\/xhtml\+xml|image\/svg\+xml)/i.test(file.source.uri)
  ) {
    return file.source.uri
  }

  return undefined
}

type ModelSelection = {
  model: {
    key(): ModelKey | undefined
    variant: {
      current(): string | undefined
    }
  }
}

type PromptState = {
  model: {
    current(): PromptModel | undefined
    set(model: PromptModel): void
  }
}

export const syncPromptModel = (local: ModelSelection, prompt: PromptState) => {
  const model = local.model.key()

  if (!model) return

  const next = "type" in model ? model : { ...model, variant: local.model.variant.current() }

  const current = prompt.model.current()

  if (
    sameKey(current && ("type" in current ? current : { ...current, variant: current.variant ?? undefined }), next) &&
    (current && !("type" in current) ? current.variant : undefined) === ("type" in next ? undefined : next.variant)
  )
    return
  prompt.model.set(next)
}
