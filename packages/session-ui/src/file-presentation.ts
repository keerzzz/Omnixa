export type PresentationFileDiff = {
  file?: string
  patch?: string
  before?: string
  after?: string
  additions: number
  deletions: number
  status?: "added" | "deleted" | "modified"
}

export type PresentationFileContent = {
  type: "text" | "binary"
  content: string
  encoding?: "base64"
  mimeType?: string
}
