export const rendererProtocol = "oc"

export const rendererHost = "renderer"

/** Files of installed GUI extensions: `oc://extensions/<id>/<path>`. */
export const extensionHost = "extensions"

export function rendererDevelopmentUrl(packaged: boolean, configuredUrl: string | undefined) {
  return packaged ? undefined : configuredUrl
}

export function matchesRendererUrl(value?: string, html = false, developmentUrl?: string) {
  if (!value || !URL.canParse(value)) return false
  const url = new URL(value)

  if (html && !url.pathname.endsWith(".html")) return false

  if (url.protocol === `${rendererProtocol}:` && url.host === rendererHost) return true

  if (!developmentUrl || !URL.canParse(developmentUrl)) return false

  return url.origin === new URL(developmentUrl).origin
}
