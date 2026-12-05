declare global {
  const OMNIXA_VERSION: string
  const OMNIXA_CHANNEL: string
}

export const InstallationChannel = typeof OMNIXA_CHANNEL === "string" ? OMNIXA_CHANNEL : "local"
