import { expect } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { Effect, Schema } from "effect"
import { Session } from "@omnixa/core/session"
import { Composition } from "@omnixa/schema/composition"
import { CustomProfile } from "@omnixa/schema/custom-profile"
import { ProductMode } from "@omnixa/schema/product-mode"
import { SessionMessageTable } from "@omnixa/core/session/sql"
import { withEnv } from "../../core/test/fixture/env"
import { it } from "../../core/test/lib/effect"
import { Hash } from "@omnixa/util/hash"
import { reviewerAgent, reviewerProfile } from "./fixture/p2a-pilot-assets"
import { pilotMaterialContent, pilotMaterialFile, startPilotServer } from "./fixture/p2a-pilot-server"

/**
 * The pilot can bind its own project directory. The comparison directory and the fixture's configuration still come
 * from the fixture's temporary directory, so only the project path changes.
 */
const explicitProject = Effect.acquireRelease(
  Effect.promise(async () => {
    // The caller owns the root; the fixture creates `project` itself with a non-recursive `mkdir`, so an existing
    // path is never adopted.
    const root = await mkdtemp(path.join(tmpdir(), "omnixa-p2a-explicit-"))

    return { root, project: path.join(root, "project") }
  }),
  (created) => Effect.promise(() => rm(created.root, { recursive: true, force: true })),
)

/**
 * The pilot server must run the whole adoption chain over its loopback port: read the saved Profile back, plan it,
 * start a new Session from it, prompt that Session, and read a successful `read` result whose content is the pilot's
 * synthetic file. A plain text reply would not produce that result.
 */

const profilePath = "p2a/reviewer.yaml"

/** The full chain a pilot run uses, shared by both directory modes. */
const adoptAndRead = (pilot: { baseUrl: string; project: string }, call: Call) =>
  Effect.gen(function* () {
    const profile = yield* Effect.promise(() =>
      call(`/custom-profile/content?${new URLSearchParams({ directory: pilot.project, path: profilePath })}`),
    )

    if (profile.status !== 200) throw new Error(`profile ${profile.status} ${profile.body}`)

    const saved = Schema.decodeUnknownSync(CustomProfile.Info)(
      Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown))(profile.body),
    )
    const query = new URLSearchParams({ directory: pilot.project })
    const planned = yield* Effect.promise(() =>
      call(`/custom-composition/plan?${query}`, {
        method: "POST",
        body: JSON.stringify({
          source: "profile",
          profilePath,
          profileRevision: saved.revision,
          model: { providerID: "test", id: "test-model" },
        }),
      }),
    )

    if (planned.status !== 200) throw new Error(`plan ${planned.status} ${planned.body}`)

    const plan = Schema.decodeUnknownSync(Composition.Plan)(
      Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown))(planned.body),
    )
    const sessionID = Session.ID.create()
    const started = yield* Effect.promise(() =>
      call(`/custom-composition/adopt?${query}`, {
        method: "POST",
        body: JSON.stringify({
          sessionID,
          composition: {
            source: "profile",
            profilePath,
            profileRevision: saved.revision,
            model: { providerID: "test", id: "test-model" },
          },
          expectedPlanDigest: plan.digest,
          adoption: plan.adoption,
          model: { providerID: "test", id: "test-model" },
        }),
      }),
    )

    if (started.status !== 200) throw new Error(`start ${started.status} ${started.body}`)

    return { sessionID, saved }
  })

type Call = (route: string, init?: RequestInit) => Promise<{ status: number; body: string }>

it.live("binds an explicit project directory and keeps it on the new Session", () =>
  withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
    Effect.gen(function* () {
      const created = yield* explicitProject
      const pilot = yield* startPilotServer({ directory: created.project, browserCors: true })

      yield* Effect.addFinalizer(() => Effect.sync(() => pilot.stop()))

      // The fixture used the caller's directory rather than allocating its own project path.
      expect(pilot.project).toBe(created.project)

      const auth = { authorization: `Basic ${btoa("omnixa:secret")}` }
      const origin = "http://127.0.0.1:4599"
      const preflight = yield* Effect.promise(() =>
        fetch(`${pilot.baseUrl}/api/info`, {
          method: "OPTIONS",
          headers: {
            origin,
            "access-control-request-method": "GET",
            "access-control-request-headers": `authorization,${ProductMode.CAPABILITIES_HEADER}`,
          },
        }),
      )

      expect(preflight.status).toBe(204)
      expect(preflight.headers.get("access-control-allow-origin")).toBe(origin)
      expect(preflight.headers.get("access-control-allow-headers")).toBe(
        `authorization,${ProductMode.CAPABILITIES_HEADER}`,
      )

      const anonymous = yield* Effect.promise(() => fetch(`${pilot.baseUrl}/api/info`, { headers: { origin } }))
      const info = yield* Effect.promise(() => fetch(`${pilot.baseUrl}/api/info`, { headers: { ...auth, origin } }))

      expect(anonymous.status).toBe(401)
      expect(info.status).toBe(200)
      expect(info.headers.get("access-control-allow-origin")).toBe(origin)

      const call: Call = async (route, init) => {
        const response = await fetch(`${pilot.baseUrl}${route}`, {
          ...init,
          headers: { ...auth, "content-type": "application/json", ...(init?.headers ?? {}) },
        })

        return { status: response.status, body: await response.text() }
      }

      // The Profile is read back from the explicit directory.
      const { sessionID } = yield* adoptAndRead(pilot, call)

      // The adopted Session carries that same directory as its Location.
      const session = yield* pilot.fixture.sessions.get(sessionID)

      expect(`${session.location.directory}`).toBe(created.project)

      // The comparison directory still comes from the fixture's own temporary root.
      expect(pilot.other.startsWith(created.root)).toBe(false)
    }),
  ),
)

it.live("adopts the saved Profile over loopback and the new Session reads the synthetic file", () =>
  withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
    Effect.gen(function* () {
      const pilot = yield* startPilotServer()

      yield* Effect.addFinalizer(() => Effect.sync(() => pilot.stop()))

      const auth = { authorization: `Basic ${btoa("omnixa:secret")}` }
      const call = async (route: string, init?: RequestInit) => {
        const response = await fetch(`${pilot.baseUrl}${route}`, {
          ...init,
          headers: { ...auth, "content-type": "application/json", ...(init?.headers ?? {}) },
        })

        return { status: response.status, body: await response.text() }
      }

      // 1. The Agent is discoverable, and the saved Profile reads back from its own root.
      const assets = yield* Effect.promise(() => call(`/agent-asset?directory=${encodeURIComponent(pilot.project)}`))

      expect(assets.status).toBe(200)
      expect(assets.body).toContain("p2a-code-reviewer")

      const profile = yield* Effect.promise(() =>
        call(`/custom-profile/content?${new URLSearchParams({ directory: pilot.project, path: profilePath })}`),
      )

      if (profile.status !== 200) throw new Error(`profile ${profile.status} ${profile.body}`)
      expect(profile.status).toBe(200)

      const saved = Schema.decodeUnknownSync(CustomProfile.Info)(
        Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown))(profile.body),
      )
      // Two different digests: the root references the Agent's content, while the Profile's own revision is the
      // Profile file's content. Each is checked against the bytes that are actually on disk.
      expect(`${saved.profile.root?.revision}`).toBe(Hash.sha256(reviewerAgent))
      expect(`${saved.revision}`).toBe(Hash.sha256(reviewerProfile))
      expect(`${saved.profile.root?.revision}`).not.toBe(`${saved.revision}`)

      // 2. Planning the saved Profile is valid, and nothing is created yet.
      const composition = {
        source: "profile" as const,
        profilePath,
        profileRevision: saved.revision,
        model: { providerID: "test", id: "test-model" },
      }
      const query = new URLSearchParams({ directory: pilot.project })
      const planned = yield* Effect.promise(() =>
        call(`/custom-composition/plan?${query}`, {
          method: "POST",
          body: JSON.stringify(composition),
        }),
      )

      if (planned.status !== 200) throw new Error(`plan ${planned.status} ${planned.body}`)
      expect(planned.status).toBe(200)

      const plan = Schema.decodeUnknownSync(Composition.Plan)(
        Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown))(planned.body),
      )

      expect(plan.valid).toBe(true)

      // 3. An explicit Start adopts it into a new Session of the pilot project.
      const sessionID = Session.ID.create()
      const started = yield* Effect.promise(() =>
        call(`/custom-composition/adopt?${query}`, {
          method: "POST",
          body: JSON.stringify({
            sessionID,
            composition,
            expectedPlanDigest: plan.digest,
            adoption: plan.adoption,
            model: { providerID: "test", id: "test-model" },
          }),
        }),
      )

      if (started.status !== 200) throw new Error(`start ${started.status} ${started.body}`)
      expect(started.status).toBe(200)

      // 4. The Runner executes in that Session and reads the pilot material.
      yield* pilot.fixture.sessions.prompt({ sessionID, text: "Review the pilot material." })
      // Wait until the Runner has written the Agent's own turn: its tool call and the reply that follows it.
      yield* Effect.gen(function* () {
        for (let attempt = 0; attempt < 200; attempt++) {
          const rows = yield* pilot.fixture.database.db.select().from(SessionMessageTable).all()

          if (rows.some((row) => JSON.stringify(row).includes(pilotMaterialContent.trim()))) return
          yield* Effect.sleep(50)
        }
      })

      const messages = yield* pilot.fixture.database.db.select().from(SessionMessageTable).all()
      const transcript = JSON.stringify(messages)

      // The `read` tool ran in the new Session and returned the synthetic file's real content, which a plain text
      // reply cannot produce. Its path is the one the Agent asked for, resolved inside the pilot project.
      expect(transcript).toContain('"name":"read"')
      expect(transcript).toContain(pilotMaterialFile)
      expect(transcript).toContain(pilotMaterialContent.trim())
      expect(transcript).toContain('"executed":false')
      expect(transcript).toContain('"status":"completed"')
    }),
  ),
)
