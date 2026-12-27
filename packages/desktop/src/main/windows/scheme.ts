import { app, protocol } from "electron"
import type { BrowserWindow } from "electron"
import { extensionHost, matchesRendererUrl, rendererDevelopmentUrl, rendererHost, rendererProtocol } from "./scheme-url"

export { extensionHost, rendererHost, rendererProtocol }

export function rendererDevUrl() {
  // Shell environment import can change this after boot; every packaged use must keep rejecting it.
  return rendererDevelopmentUrl(app.isPackaged, process.env.ELECTRON_RENDERER_URL)
}

export function isRendererUrl(value?: string, html = false) {
  return matchesRendererUrl(value, html, rendererDevUrl())
}

export function loadWindow(win: BrowserWindow, html: string) {
  const devUrl = rendererDevUrl()

  if (devUrl) {
    void win.loadURL(new URL(html, devUrl).toString())

    return
  }

  void win.loadURL(`${rendererProtocol}://${rendererHost}/${html}`)
}

// Scheme privileges can only be granted before the app is ready, so the entry module calls this
// before it loads anything else.
export function registerRendererScheme() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: rendererProtocol,
      privileges: {
        secure: true,
        standard: true,
        supportFetchAPI: true,
        // Extension fonts and fetched assets are cross-origin to the renderer.
        corsEnabled: true,
        stream: true,
        // Let Chromium keep V8 bytecode for the renderer bundle between launches.
        codeCache: true,
      },
    },
  ])
}
