import { describe, expect, test } from "bun:test"
import { resolveAttachmentDownloadURL } from "../session-model-helpers"

describe("resolveAttachmentDownloadURL", () => {
  test("allows inline base64 attachments and safe HTTP/blob/non-HTML data URIs", () => {
    expect(
      resolveAttachmentDownloadURL({
        mime: "text/plain",
        source: { type: "inline" },
        data: "aGVsbG8=",
      }),
    ).toBe("data:text/plain;base64,aGVsbG8=")

    expect(
      resolveAttachmentDownloadURL({
        mime: "application/pdf",
        source: { type: "uri", uri: "https://example.com/report.pdf" },
        data: "",
      }),
    ).toBe("https://example.com/report.pdf")

    expect(
      resolveAttachmentDownloadURL({
        mime: "image/png",
        source: { type: "uri", uri: "data:image/png;base64,iVBORw0KGgo=" },
        data: "",
      }),
    ).toBe("data:image/png;base64,iVBORw0KGgo=")
  })

  test("blocks javascript, file, and executable HTML/SVG data URIs", () => {
    for (const uri of [
      "javascript:alert(document.domain)",
      "JAVASCRIPT:fetch('https://evil.test')",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "data:text/html,<script>alert(1)</script>",
      "data:image/svg+xml,<svg onload=alert(1)/>",
      "not a valid url",
    ]) {
      expect(
        resolveAttachmentDownloadURL({
          mime: "application/octet-stream",
          source: { type: "uri", uri },
          data: "",
        }),
      ).toBeUndefined()
    }
  })
})
