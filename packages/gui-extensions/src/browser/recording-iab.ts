// Electron IAB-only .webm capture adapter using CDP Page.startScreencast + an isolated hidden
// MediaRecorder window (VP8/WebM). Requires zero OS screen-recording permissions and zero external binaries.

import electron from "electron"
import { Schema } from "effect"
import type { CdpTransport } from "./cdp-core"
import type { RecordingCaptureSession, RecordingCaptureStart, RecordingCaptureStarter } from "./recording"

const RECORDER_HTML = `<!doctype html><html><body><canvas id="c" width="1280" height="720"></canvas><script>
const canvas = document.getElementById("c");
const ctx = canvas.getContext("2d");
let recorder = null;
let chunks = [];
let pending = Promise.resolve();
let stoppedPromise = null;
let resolveStopped = null;

window.__omnixaStart = (bitrate) => {
  chunks = [];
  pending = Promise.resolve();
  stoppedPromise = new Promise((resolve) => { resolveStopped = resolve; });
  const stream = canvas.captureStream(15);
  const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp8") ? "video/webm;codecs=vp8" : "video/webm";
  recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitrate });
  recorder.ondataavailable = (event) => {
    if (!event.data || event.data.size === 0) return;
    const blob = event.data;
    pending = pending.then(async () => {
      const buffer = await blob.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let binary = "";
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      chunks.push(btoa(binary));
    });
  };
  recorder.onstop = () => {
    if (resolveStopped) resolveStopped();
  };
  recorder.start(250);
  return true;
};

window.__omnixaFrame = (base64Jpeg) =>
  new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      if (canvas.width !== img.naturalWidth || canvas.height !== img.naturalHeight) {
        canvas.width = img.naturalWidth || 1280;
        canvas.height = img.naturalHeight || 720;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(true);
    };
    img.onerror = () => resolve(false);
    img.src = "data:image/jpeg;base64," + base64Jpeg;
  });

window.__omnixaDrain = () => {
  const out = chunks;
  chunks = [];
  return out;
};

window.__omnixaStop = async () => {
  const withDeadline = (promise, ms, label) => {
    let timer = null;
    return Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Timed out waiting for " + label)), ms);
      }),
    ]).finally(() => {
      if (timer !== null) clearTimeout(timer);
    });
  };
  if (recorder && recorder.state !== "inactive") {
    recorder.stop();
    await withDeadline(stoppedPromise, 2500, "MediaRecorder stop");
  }
  await withDeadline(pending, 2500, "final recording chunk conversion");
  return window.__omnixaDrain();
};
</script></body></html>`

const StringArraySchema = Schema.Array(Schema.String)

export function createIabWebmCapture(cdp: CdpTransport): RecordingCaptureStarter {
  return async (options: RecordingCaptureStart): Promise<RecordingCaptureSession> => {
    const win = new electron.BrowserWindow({
      show: false,
      width: 640,
      height: 360,
      webPreferences: {
        offscreen: true,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        backgroundThrottling: false,
      },
    })

    let closed = false
    let draining = false
    let pollTimer: ReturnType<typeof setInterval> | undefined

    const emitChunks = (encoded: readonly string[]) => {
      for (const item of encoded) {
        if (!item) continue
        options.onChunk(new Uint8Array(Buffer.from(item, "base64")))
      }
    }

    const drain = async () => {
      if (closed || draining || win.isDestroyed()) return
      draining = true
      try {
        const raw = await win.webContents.executeJavaScript("window.__omnixaDrain()", true)
        const decoded = Schema.decodeUnknownOption(StringArraySchema)(raw)
        if (decoded._tag === "Some") emitChunks(decoded.value)
      } catch (error) {
        if (!closed) options.onError(error)
      } finally {
        draining = false
      }
    }

    const offFrame = cdp.on("Page.screencastFrame", (event) => {
      void cdp.send("Page.screencastFrameAck", { sessionId: event.sessionId }).catch(() => undefined)
      if (closed || win.isDestroyed()) return
      void win.webContents
        .executeJavaScript(`window.__omnixaFrame(${JSON.stringify(event.data)})`, true)
        .catch((error) => {
          if (!closed) options.onError(error)
        })
    })

    const cleanup = async () => {
      if (closed) return
      closed = true
      clearInterval(pollTimer)
      pollTimer = undefined
      offFrame()
      await cdp.send("Page.stopScreencast").catch(() => undefined)
      if (!win.isDestroyed()) win.destroy()
    }

    try {
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(RECORDER_HTML)}`)
      await win.webContents.executeJavaScript(
        `window.__omnixaStart(${JSON.stringify(options.videoBitsPerSecond)})`,
        true,
      )
      await cdp.send("Page.startScreencast", {
        format: "jpeg",
        quality: 65,
        maxWidth: 1280,
        maxHeight: 720,
        everyNthFrame: 2,
      })
      pollTimer = setInterval(() => void drain(), 250)
    } catch (error) {
      await cleanup()
      throw error
    }

    return {
      async stop() {
        if (closed) return
        clearInterval(pollTimer)
        pollTimer = undefined
        offFrame()
        await cdp.send("Page.stopScreencast").catch(() => undefined)
        try {
          if (!win.isDestroyed()) {
            const raw = await win.webContents.executeJavaScript("window.__omnixaStop()", true)
            const decoded = Schema.decodeUnknownOption(StringArraySchema)(raw)
            if (decoded._tag === "Some") emitChunks(decoded.value)
          }
        } finally {
          closed = true
          if (!win.isDestroyed()) win.destroy()
        }
      },
      async abort() {
        await cleanup()
      },
    }
  }
}
