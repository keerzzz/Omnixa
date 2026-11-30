#!/usr/bin/env bun

import { Script } from "@omnixa/script"
import { Release } from "@omnixa/script/release"
import { $ } from "bun"

const output = [`version=${Script.version}`]
const sha = (await $`git rev-parse HEAD`.quiet().text()).trim()

if (!Script.preview) {
  const github = new Release.GitHub(process.env.GH_REPO ?? "keerzzz/Omnixa", process.env.GH_TOKEN ?? "")
  const reviewed = process.env.OMNIXA_RELEASE_NOTES?.trim()
  const release = await github.draft(Script.version, sha, reviewed || Release.pendingNotes)
  if (!release) throw new Release.Failure({ reason: "Draft release was not created" })
  const current = release.draft && reviewed ? await github.setNotes(Script.version, sha, reviewed) : release
  output.push(`needs_notes=${current.draft && !Release.bilingualNotes(current.body)}`)
  output.push(`release=${release.id}`, `tag=${release.tag_name}`, `published=${!release.draft}`)
} else if (Script.channel === "beta") {
  await $`gh release create v${Script.version} -d --title "v${Script.version}" --repo ${process.env.GH_REPO}`
  const release =
    await $`gh release view v${Script.version} --json tagName,databaseId --repo ${process.env.GH_REPO}`.json()
  output.push(`release=${release.databaseId}`, `tag=${release.tagName}`, "published=false")
}

output.push(`repo=${process.env.GH_REPO}`)
if (process.env.GITHUB_OUTPUT) await Bun.write(process.env.GITHUB_OUTPUT, output.join("\n"))
