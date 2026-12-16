import { DatabaseSync } from "node:sqlite"
import { createHash, randomUUID } from "node:crypto"
import path from "node:path"
import { TextReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js"
import { PackageStore } from "@omnixa/plugin/package-store"
import { packageProof } from "@omnixa/plugin/package-grant"
import { grantPackages } from "../src/package-grant"
import { LocalPackage } from "@omnixa/schema/local-package"
import { AbsolutePath } from "@omnixa/schema/schema"
import { ManagedPolicy } from "@omnixa/core/managed-policy"
import { Location } from "@omnixa/core/location"
import { Skill } from "@omnixa/core/skill"

import { AgentAsset } from "@omnixa/core/agent-asset"
import { Agent } from "@omnixa/core/agent"
import { Session } from "@omnixa/core/session"
import {
  SessionTable,
  SessionCompositionSnapshotTable,
  SessionMessageTable,
  SessionInboxTable,
} from "@omnixa/core/session/sql"
import { Composition } from "@omnixa/schema/composition"
import { CustomProfile } from "@omnixa/schema/custom-profile"
import { withEnv } from "../../core/test/fixture/env"
import { useOfflineCatalog } from "../../core/test/fixture/models"
import { reviewerAgent, reviewerProfile, reviewerAgentRevision } from "./fixture/p2a-pilot-assets"
import { expect } from "bun:test"
import { Context, Effect, Layer, Schema } from "effect"
import { Model } from "@omnixa/core/model"
import { Provider } from "@omnixa/core/provider"
import { it } from "../../core/test/lib/effect"
import { AssetHttpFixture } from "./fixture/asset-http"

const fixture = {
  prefix: "omnixa-local-package-",
  assetDirectory: ".omnixa/skills",
  model: Model.Ref.make({ providerID: Provider.ID.make("test"), id: Model.ID.make("test-model") }),
  files: [],
}

it.live("ordinary authenticated sessions cannot manage packages, including on a local server", () =>
  Effect.gen(function* () {
    const test = yield* AssetHttpFixture.setup(fixture)
    const result = yield* test.request("/api/local-package", {
      body: { directory: test.directory, instance: "untrusted" },
    })
    expect(result.status).toBe(401)
    expect((yield* test.request("/api/plugin")).status).toBe(200)
  }),
)

const reviewer = { agent: reviewerAgent, profile: reviewerProfile }
type Review = typeof reviewer & { renderer?: "approved" | "unapproved" }

const setupPackages = Effect.fnUntraced(function* (
  files: readonly { relativePath: string; content: string }[] = [],
  review?: Review,
) {
  const document = yield* Effect.promise(async () => {
    const writer = new ZipWriter(new Uint8ArrayWriter())
    if (review) {
      const agent = "agents/p2a-code-reviewer.md"
      const profile = "custom-profiles/p2a/reviewer.yaml"
      const renderer = review.renderer && "ui/reviewer.cjs"
      const manifest = {
        schema: "omnixa.local-package/1",
        id: "reviewer-assets",
        name: "Reviewer",
        version: "1",
        hostVersion: "test",
        assets: [
          { kind: "agent", path: agent },
          { kind: "profile", path: profile },
        ],
        renderer,
        imports: renderer ? { renderer: ["@omnixa/gui-extensions/sdk"] } : undefined,
        capabilities: [
          "asset.agent",
          "asset.profile",
          "tool.read:notes/*",
          ...(renderer ? ["window.session.composer.actions", "window.session.compose"] : []),
        ],
      }
      await writer.add("manifest.json", new TextReader(JSON.stringify(manifest)))
      await writer.add(agent, new TextReader(review.agent))
      await writer.add(profile, new TextReader(review.profile))
      if (renderer)
        await writer.add(renderer, new TextReader('throw new Error("Server must not execute renderer bytes")'))
      return Buffer.from(await writer.close())
    }
    const path = "skills/notes/SKILL.md"
    const manifest = {
      schema: "omnixa.local-package/1",
      id: "notes",
      name: "Notes",
      version: "1",
      hostVersion: "test",
      assets: [{ kind: "skill", path }],
      capabilities: ["asset.skill"],
    }
    await writer.add("manifest.json", new TextReader(JSON.stringify(manifest)))
    await writer.add(path, new TextReader("---\nname: notes\ndescription: Read notes\n---\nRead supplied notes only."))
    return Buffer.from(await writer.close())
  })
  const digest = createHash("sha256").update(document).digest("hex")
  const db = new DatabaseSync(":memory:")
  yield* Effect.addFinalizer(() => Effect.sync(() => db.close()))
  const store = new PackageStore(db, "test", review?.renderer === "approved" ? digest : undefined)
  const grants: ReturnType<typeof grantPackages>[] = []
  const policy = Context.get(yield* Layer.build(ManagedPolicy.layer), ManagedPolicy.Service)
  const test = yield* AssetHttpFixture.setup({
    ...fixture,
    policy,
    files,
    assetDirectory: review ? ".omnixa/agents" : fixture.assetDirectory,
    packages: (directory) => {
      const grant = grantPackages([directory], store)
      grants.push(grant)
      return grant
    },
  })
  const grant = grants[0]
  const instance = grant.handoff.instance
  const actual = Context.get(test.local, Location.Service)
  const location = { directory: actual.directory, project: actual.project }
  const base = { instance, directory: test.directory }
  const request = (body: LocalPackage.Request, proof = packageProof(grant.handoff.key, body)) =>
    Effect.promise(() =>
      test.handler(
        new Request("http://omnixa.local/api/local-package", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Basic ${btoa("omnixa:secret")}`,
            "x-omnixa-package-proof": proof,
          },
          body: JSON.stringify(body),
        }),
      ),
    )
  function command(action: LocalPackage.Verb) {
    return {
      id: review ? "reviewer-assets" : "notes",
      version: "1",
      digest,
      action,
      location,
      before: store.list(location)[0] ?? null,
      operation: randomUUID(),
      confirmed: Date.now(),
      window: 1,
      port: 2,
    }
  }
  const install = { ...base, command: command("install"), source: document.toString("base64") }
  const apply = (action: LocalPackage.Verb) =>
    Effect.gen(function* () {
      const response = yield* request(
        action === "install" ? { ...install, command: command(action) } : { ...base, command: command(action) },
      )
      expect(response.status, action).toBe(200)
      return Schema.decodeUnknownSync(LocalPackage.Inventory)(yield* Effect.promise(() => response.json()))
    })
  return { db, policy, test, store, grant, location, request, command, install, apply, digest, base }
})

it.live("only current, unconsumed, content-bound confirmations for the approved real Location write", () =>
  Effect.gen(function* () {
    const f = yield* setupPackages()
    const body = f.install
    const valid = packageProof(f.grant.handoff.key, body)
    expect((yield* f.request(f.base)).status).toBe(200)
    expect((yield* f.request(body, "ordinary")).status).toBe(401)
    expect((yield* f.request({ ...body, instance: randomUUID() }, valid)).status).toBe(401)
    expect((yield* f.request({ ...body, directory: f.test.other }, valid)).status).toBe(401)
    expect((yield* f.request({ ...body, command: { ...body.command, action: "enable" } }, valid)).status).toBe(401)
    expect((yield* f.request({ ...body, command: { ...body.command, confirmed: Date.now() - 61000 } })).status).toBe(
      401,
    )
    expect((yield* f.request({ ...body, command: f.command("install"), directory: f.test.other })).status).toBe(400)
    expect(
      (yield* f.request({
        ...body,
        command: {
          ...f.command("install"),
          location: {
            ...f.location,
            project: { ...f.location.project, canonical: AbsolutePath.make(f.location.project.canonical + "/other") },
          },
        },
      })).status,
    ).toBe(400)
    const damaged = { ...body, command: f.command("install"), source: "YQ==" }
    expect((yield* f.request(damaged)).status).toBe(400)
    expect((yield* f.request({ ...damaged, source: body.source })).status).toBe(401)
    expect(f.store.list(f.location)).toEqual([])
    expect((yield* f.request(body, valid)).status).toBe(200)
    expect((yield* f.request(body, valid)).status).toBe(401)
    f.grant.revoke()
    expect((yield* f.request({ ...f.base, command: f.command("enable") })).status).toBe(401)
    expect(f.store.list(f.location)).toMatchObject([{ enabled: false }])
  }),
)

it.live("an installed document is invisible until enabled and withdrawn without affecting ordinary skills", () =>
  Effect.gen(function* () {
    const f = yield* setupPackages()
    const skills = Context.get(f.test.local, Skill.Service)
    const before = yield* skills.list()
    const notes = () => skills.get(Skill.ID.make("notes"))
    const updates: (string | undefined)[] = []
    const unsubscribe = yield* f.test.bus.listen((event) =>
      Effect.sync(() => {
        if (event.type === Skill.Event.Updated.type) updates.push(event.location?.directory)
      }),
    )
    yield* Effect.addFinalizer(() => unsubscribe)
    yield* f.apply("install")
    expect(updates).toEqual([])
    expect(yield* notes()).toBeUndefined()
    expect((yield* f.apply("enable")).active).toEqual([f.digest])
    expect(updates.splice(0)).toEqual([f.test.directory])
    expect((yield* notes())?.content.trim()).toBe("Read supplied notes only.")
    yield* f.apply("enable")
    expect((yield* skills.list()).filter((skill) => skill.id === "notes")).toHaveLength(1)
    updates.length = 0
    yield* f.apply("disable")
    expect(updates).toEqual([f.test.directory])
    expect(yield* skills.list()).toEqual(before)
    yield* f.apply("enable")
    yield* f.apply("remove")
    expect(yield* skills.list()).toEqual(before)
    expect((yield* f.apply("install")).packages).toMatchObject([{ enabled: false }])
    expect(yield* notes()).toBeUndefined()
  }),
)

it.live("a user's matching skill wins and the package stays disabled", () =>
  Effect.gen(function* () {
    const f = yield* setupPackages([
      { relativePath: "notes/SKILL.md", content: "---\nname: notes\ndescription: Personal\n---\nPersonal notes." },
    ])
    const skills = Context.get(f.test.local, Skill.Service)
    const before = yield* skills.list()
    expect(before.find((doc) => doc.id === "notes")?.content).toContain("Personal notes.")
    yield* f.apply("install")
    expect((yield* f.request({ ...f.base, command: f.command("enable") })).status).toBe(400)
    expect(f.store.list(f.location)[0].enabled).toBe(false)
    yield* f.apply("remove")
    expect(yield* skills.list()).toEqual(before)
  }),
)

it.live("managed documents respect organization policy and carry package origin, with no adjacent files", () =>
  Effect.gen(function* () {
    const f = yield* setupPackages()
    const policy = f.policy
    const skills = Context.get(f.test.local, Skill.Service)
    const deny = policy.set({ statements: [{ action: "integration.use", resource: "skill:notes", effect: "deny" }] })
    yield* f.apply("install")
    yield* deny
    expect((yield* f.request({ ...f.base, command: f.command("enable") })).status).toBe(400)
    expect(skills.activePackages()).toEqual([])
    yield* policy.set({ statements: [] })
    yield* f.apply("enable")
    const skill = yield* skills.get(Skill.ID.make("notes"))
    if (!skill) throw new Error("not registered")
    expect(skill.package).toEqual({ id: "notes", digest: f.digest, path: "skills/notes/SKILL.md" })
    expect(Skill.toModelOutput(skill, [])).not.toContain("Base directory")
    yield* deny
    yield* skills.reload()
    expect(yield* skills.get(skill.id)).toBeUndefined()
    expect(skills.activePackages()).toEqual([])
    yield* f.apply("remove")
    yield* policy.set({ statements: [] })
    yield* skills.reload()
    expect(yield* skills.get(skill.id)).toBeUndefined()
  }),
)

it.live("grant roots permit real subdirectories but never a sibling or a path through a symlink", () =>
  Effect.gen(function* () {
    const f = yield* setupPackages()
    const root = f.test.directory
    expect(f.grant.permitted(path.join(root, ".omnixa", "skills"))).toBe(true)
    expect(f.grant.permitted(f.test.other)).toBe(false)
    const { symlink } = yield* Effect.promise(() => import("node:fs/promises"))
    const alias = path.join(root, "alias")
    yield* Effect.promise(() => symlink(f.test.other, alias, process.platform === "win32" ? "junction" : "dir"))
    expect(f.grant.permitted(alias)).toBe(false)
    f.grant.revoke()
    expect(f.grant.permitted(root)).toBe(false)
  }),
)

const adoptionFixture = Effect.fnUntraced(function* (review: Review = reviewer) {
  const personal = {
    relativePath: "mine.md",
    content:
      "---\nkind: agent\nname: p2a-code-reviewer\ndescription: My own reviewer\n---\nMy own independent instructions.\n",
  }
  const f = yield* setupPackages([personal], review)
  const test = f.test
  const model = fixture.model
  yield* useOfflineCatalog([
    {
      info: Provider.Info.make({
        ...Provider.Info.empty(model.providerID),
        activation: "enabled",
        package: "@omnixa/ai/providers/openai/responses",
      }),
      models: [Model.Info.make(Model.Info.default(model.providerID, model.id))],
    },
  ]).pipe(Effect.provideContext(test.local))
  const models = Context.get(test.local, Model.Service)
  yield* models.transform((editor) => editor.default.set(model.providerID, model.id))
  const state = () =>
    Effect.gen(function* () {
      const db = test.database.db
      return {
        sessions: yield* db.select().from(SessionTable).all(),
        snapshots: yield* db.select().from(SessionCompositionSnapshotTable).all(),
        inbox: yield* db.select().from(SessionInboxTable).all(),
        messages: yield* db.select().from(SessionMessageTable).all(),
        requests: yield* test.llm.requests(),
      }
    })
  const json = Effect.fnUntraced(function* (route: string, body?: unknown, directory?: string) {
    const response = yield* test.request(route, { body, directory })
    if (response.status !== 200) throw new Error(yield* Effect.promise(() => response.text()))
    return yield* Effect.promise(() => response.json() as Promise<unknown>)
  })
  const catalog = Effect.fnUntraced(function* (route: string, directory?: string) {
    return Schema.decodeUnknownSync(
      Schema.Struct({
        assets: Schema.Array(
          Schema.Struct({ name: Schema.String, relativePath: Schema.String, revision: Composition.Revision }),
        ),
      }),
    )(yield* json(route, undefined, directory)).assets
  })
  const before = yield* state()
  expect(yield* f.apply("install")).toMatchObject({ packages: [{ enabled: false }], active: [] })
  expect(yield* catalog("/custom-profile")).toEqual([])
  expect(yield* catalog("/agent-asset")).toHaveLength(1)
  expect((yield* f.apply("enable")).active).toEqual([f.digest])
  expect(Context.get(test.local, Skill.Service).activePackages()).toEqual([])
  const agents = yield* catalog("/agent-asset")
  const profile = (yield* catalog("/custom-profile"))[0]
  expect(agents).toHaveLength(2)
  expect(yield* catalog("/agent-asset", test.other)).toEqual([])
  const agent = agents.find((asset) => asset.relativePath !== personal.relativePath)!
  expect(agent.revision).not.toBe(reviewerAgentRevision)
  const ordinary = Context.get(test.local, AgentAsset.Service)
  expect(yield* ordinary.list()).toMatchObject([{ relativePath: personal.relativePath }])
  expect(yield* Effect.flip(ordinary.getByPath(agent.relativePath))).toMatchObject({ _tag: "AgentAsset.NotFound" })
  expect(yield* json("/agent-asset/content?path=" + encodeURIComponent(agent.relativePath))).toMatchObject(agent)
  const owned = Schema.decodeUnknownSync(CustomProfile.Info)(
    yield* json("/custom-profile/content?path=" + encodeURIComponent(profile.relativePath)),
  )
  expect(owned.profile.root).toMatchObject({ relativePath: agent.relativePath, revision: agent.revision })
  const name = "Saved reviewer"
  const candidate = {
    name,
    description: owned.description,
    profile: { ...owned.profile, name },
    relativePath: "mine.yaml",
  }
  const saved = Schema.decodeUnknownSync(CustomProfile.Info)(
    yield* json("/custom-profile/apply", { candidate, overwrite: false }),
  )
  expect(saved.profile.root).toEqual(owned.profile.root)
  expect(yield* state()).toEqual(before)
  const temporary = (asset: typeof agent) =>
    new Composition.TemporaryInput({
      source: "temporary",
      model,
      root: new Composition.AssetRoot({
        source: "asset",
        kind: "agent",
        id: Agent.ID.make(asset.name),
        revision: asset.revision,
        relativePath: asset.relativePath,
      }),
      agents: [],
      bindings: {},
      presentation: "native",
      requestedCapabilities: [],
    })
  const profiles = [owned, saved].map(
    (row) =>
      new Composition.ProfileInput({
        source: "profile",
        profilePath: row.relativePath,
        profileRevision: Composition.Revision.make(row.revision),
        model,
      }),
  )
  return {
    f,
    test,
    state,
    json,
    catalog,
    before,
    personal: temporary(agents.find((asset) => asset.relativePath === personal.relativePath)!),
    direct: temporary(agent),
    profiles,
  }
})

it.live(
  "managed Agent, package Profile and saved reference require Custom Adopt while an independent same-name Agent keeps Start",
  () =>
    withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
      Effect.gen(function* () {
        const a = yield* adoptionFixture()
        for (const composition of [a.direct, ...a.profiles]) {
          const body = { sessionID: Session.ID.create(), composition, model: fixture.model }
          const start = yield* a.test.request("/custom-composition/start", { body })
          expect(start.status).toBe(422)
          expect(yield* Effect.promise(() => start.text())).toContain("adoption_confirmation_required")
          expect((yield* a.test.request("/custom-composition/adopt", { body })).status).toBe(422)
          expect(yield* a.state()).toEqual(a.before)
        }
        yield* a.json("/custom-composition/start", {
          sessionID: Session.ID.create(),
          composition: a.personal,
          model: fixture.model,
        })
        expect((yield* a.state()).sessions).toHaveLength(1)
      }),
    ),
)

it.live(
  "managed asset adoption freezes approved bytes once, withdrawal preserves history and never reopens a saved reference",
  () =>
    withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
      Effect.gen(function* () {
        const a = yield* adoptionFixture()
        const plan = Schema.decodeUnknownSync(Composition.Plan)(
          yield* a.json("/custom-composition/plan", a.profiles[1]),
        )
        expect(plan.valid).toBe(true)
        expect(plan.adoption?.token).toBeTruthy()
        const body = {
          sessionID: Session.ID.create(),
          composition: plan.input,
          expectedPlanDigest: plan.digest,
          adoption: plan.adoption,
          model: fixture.model,
        }
        const route = "/custom-composition/adopt"
        expect((yield* a.test.request(route, { body, directory: a.test.other })).status).toBe(422)
        expect(yield* a.state()).toEqual(a.before)
        const created = Schema.decodeUnknownSync(Composition.StartResponse)(yield* a.json(route, body))
        if (created.snapshot.version !== 2) throw new Error("Expected a V2 frozen Agent")
        expect(created.snapshot.data.orchestrator?.system).toContain("Review the files")
        const accepted = yield* a.state()
        expect(accepted.sessions).toHaveLength(1)
        expect(accepted.snapshots).toHaveLength(1)
        yield* a.f.apply("disable")
        expect(yield* a.catalog("/custom-profile")).toMatchObject([{ relativePath: "mine.yaml" }])
        expect(yield* a.catalog("/agent-asset")).toMatchObject([{ relativePath: "mine.md" }])
        yield* a.f.apply("remove")
        expect((yield* a.test.request(route, { body: { ...body, sessionID: Session.ID.create() } })).status).toBe(422)
        expect(yield* a.json(route, body)).toMatchObject({ session: { id: body.sessionID } })
        expect(yield* a.state()).toEqual(accepted)
      }),
    ),
)

it.live("an approved composer archive requires explicit Profile adoption and preserves history after withdrawal", () =>
  withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
    Effect.gen(function* () {
      const a = yield* adoptionFixture({ ...reviewer, renderer: "approved" })
      const profile = a.profiles[0]
      expect(profile.profilePath).toBe(
        `.omnixa-package/reviewer-assets/${a.f.digest}/custom-profiles/p2a/reviewer.yaml`,
      )
      const route = "/custom-composition/adopt"
      for (const composition of [a.direct, ...a.profiles]) {
        const body = { sessionID: Session.ID.create(), composition, model: fixture.model }
        expect((yield* a.test.request("/custom-composition/start", { body })).status).toBe(422)
        expect((yield* a.test.request(route, { body })).status).toBe(422)
      }
      const plan = Schema.decodeUnknownSync(Composition.Plan)(yield* a.json("/custom-composition/plan", profile))
      expect(plan.valid).toBe(true)
      expect(plan.adoption?.token).toBeTruthy()
      expect(yield* a.state()).toEqual(a.before)
      const body = {
        sessionID: Session.ID.create(),
        composition: plan.input,
        expectedPlanDigest: plan.digest,
        adoption: plan.adoption,
        model: fixture.model,
      }
      const created = Schema.decodeUnknownSync(Composition.StartResponse)(yield* a.json(route, body))
      if (created.snapshot.version !== 2) throw new Error("Expected a V2 frozen Agent")
      expect(created.snapshot.data.root).toEqual(a.direct.root)
      expect(created.snapshot.data.orchestrator?.system).toContain("Review the files")
      expect(created.snapshot.data.orchestrator?.permissions).toEqual([
        { action: "*", resource: "*", effect: "deny" },
        { action: "read", resource: "notes/*", effect: "allow" },
      ])
      const accepted = yield* a.state()
      expect(accepted.sessions).toHaveLength(1)
      expect(accepted.snapshots).toHaveLength(1)
      expect(accepted.inbox).toHaveLength(0)
      expect(accepted.messages).toHaveLength(0)
      expect(accepted.requests).toEqual([])
      expect(yield* a.f.apply("disable")).toMatchObject({ packages: [{ enabled: false }], active: [] })
      expect(yield* a.catalog("/agent-asset")).toMatchObject([{ relativePath: "mine.md" }])
      expect(yield* a.catalog("/custom-profile")).toMatchObject([{ relativePath: "mine.yaml" }])
      expect((yield* a.test.request(route, { body: { ...body, sessionID: Session.ID.create() } })).status).toBe(422)
      expect((yield* a.f.apply("remove")).packages).toEqual([])
      const history = Schema.decodeUnknownSync(Composition.Snapshot)(
        yield* a.json(`/session/${body.sessionID}/composition`),
      )
      expect(history).toEqual(created.snapshot)
      expect(yield* a.json(route, body)).toMatchObject({ session: { id: body.sessionID } })
      expect(yield* a.state()).toEqual(accepted)
    }),
  ),
)

const widenedAgent = reviewerAgent.replace('resource: "notes/*"', 'resource: "*"')
const widenedReview = {
  agent: widenedAgent,
  profile: reviewerProfile.replace(reviewerAgentRevision, createHash("sha256").update(widenedAgent).digest("hex")),
}

for (const [reason, sample] of [
  ["without digest approval", { ...reviewer, renderer: "unapproved" }],
  ["approved with widened Agent rules", { ...widenedReview, renderer: "approved" }],
  [
    "approved with a mismatched Profile revision",
    // Keep the YAML scalar a valid hex string so the asset owner must compare revisions.
    {
      agent: reviewerAgent,
      profile: reviewerProfile.replace(reviewerAgentRevision, "a".repeat(64)),
      renderer: "approved",
    },
  ],
] as const) {
  it.live(`a composer archive ${reason} is rejected before registration`, () =>
    Effect.gen(function* () {
      const f = yield* setupPackages([], sample)
      expect((yield* f.request(f.install)).status).toBe(400)
      expect(f.store.list(f.location)).toEqual([])
    }),
  )
}

it.live("an Agent with wider actual rules or a Profile pointing at a different revision cannot be installed", () =>
  Effect.gen(function* () {
    for (const sample of [
      widenedReview,
      { agent: reviewerAgent, profile: reviewerProfile.replace(reviewerAgentRevision, "0".repeat(64)) },
    ]) {
      const f = yield* setupPackages([], sample)
      expect((yield* f.request(f.install)).status).toBe(400)
      expect(f.store.list(f.location)).toEqual([])
    }
  }),
)

it.live("revoking the installation between final verification and commit rolls back the new Session projection", () =>
  withEnv({ OMNIXA_CUSTOM_MODE: "true" }, () =>
    Effect.gen(function* () {
      const a = yield* adoptionFixture()
      const plan = Schema.decodeUnknownSync(Composition.Plan)(yield* a.json("/custom-composition/plan", a.direct))
      const result = yield* Effect.flip(
        a.test.sessions.createCustom({
          location: Location.Ref.make({ directory: a.f.location.directory }),
          id: Session.ID.create(),
          composition: plan.input,
          model: fixture.model,
          expectedPlanDigest: plan.digest,
          adoption: {
            confirmationDigest: plan.digest,
            verify: (digest, execution) => {
              expect(digest).toBe(plan.digest)
              expect(plan.executionDigest).toBe(execution)
              a.f.grant.revoke()
              return undefined
            },
          },
        }),
      )
      expect(result).toMatchObject({
        _tag: "Composition.ResolveError",
        diagnostics: [{ code: "package_source_changed" }],
      })
      expect(yield* a.state()).toEqual(a.before)
      expect(yield* a.catalog("/agent-asset")).toMatchObject([{ relativePath: "mine.md" }])
    }),
  ),
)

it.live("revocation removes document Skills from new discovery and does not change stored intent", () =>
  Effect.gen(function* () {
    const f = yield* setupPackages()
    const skills = Context.get(f.test.local, Skill.Service)
    const before = yield* skills.list()
    yield* f.apply("install")
    yield* f.apply("enable")
    f.grant.revoke()
    expect(yield* skills.list()).toEqual(before)
    expect(skills.activePackages()).toEqual([])
    expect(f.store.list(f.location)).toMatchObject([{ enabled: true }])
  }),
)

it.live("a damaged package selection withdraws only its documents and keeps ordinary discovery available", () =>
  Effect.gen(function* () {
    const f = yield* setupPackages()
    const skills = Context.get(f.test.local, Skill.Service)
    const before = yield* skills.list()
    yield* f.apply("install")
    yield* f.apply("enable")
    f.db.prepare("UPDATE package_selection SET value=?").run("bad")
    expect(yield* skills.list()).toEqual(before)
    expect(skills.activePackages()).toEqual([])
    expect((yield* f.test.request("/api/plugin")).status).toBe(200)
    expect((yield* f.request(f.base)).status).toBe(400)
  }),
)
