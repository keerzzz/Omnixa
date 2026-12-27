import { dlopen, FFIType } from "bun:ffi"
import { readSync, writeSync } from "node:fs"

/** Trusted bundle prelude. The bootstrap must await this before importing the package entry. */
export function sealPluginHost() {
  if (process.platform !== "linux" || process.arch !== "x64") throw new Error("server_isolation_unavailable")
  const native = dlopen("/runtime/seal.so", {
    omnixa_seal: { args: [], returns: FFIType.i32 },
    omnixa_probe: { args: [], returns: FFIType.i32 },
  })
  try {
    if (native.symbols.omnixa_seal() !== 0 || native.symbols.omnixa_probe() !== 0)
      throw new Error("server_isolation_unavailable")
  } finally {
    native.close()
  }
  // The launcher consumes this marker and verifies the actual runtime before releasing the gate.
  // A one-byte synchronous read cannot steal any bytes from the later framed protocol stream.
  const marker = Buffer.from("OMNIXA_S01_SEALED_V1\n")
  if (writeSync(1, marker) !== marker.byteLength) throw new Error("server_isolation_unavailable")
  const gate = Buffer.alloc(1)
  if (readSync(0, gate, 0, 1, null) !== 1 || gate[0] !== 1) throw new Error("server_isolation_unavailable")
}
