import { describe, expect } from "bun:test"
import { eq } from "drizzle-orm"
import { Effect } from "effect"
import { Bus } from "@omnixa/core/bus"
import { Credential } from "@omnixa/core/credential"
import { CredentialTable } from "@omnixa/core/credential/sql"
import { Database } from "@omnixa/core/database/database"
import { Location } from "@omnixa/core/location"
import { AbsolutePath } from "@omnixa/core/schema"
import { Workspace } from "@omnixa/core/workspace"
import { Event } from "@omnixa/schema/event"
import { LayerNode } from "@omnixa/util/effect/layer-node"
import { Integration } from "@omnixa/core/integration"
import { location } from "./fixture/location"
import { testEffect } from "./lib/effect"

const it = testEffect(LayerNode.compile(LayerNode.group([Credential.node, Bus.node, Database.node])))

describe("Credential", () => {
  it.effect("versions key and external identity changes without versioning labels or OAuth token refresh", () =>
    Effect.gen(function* () {
      const credentials = yield* Credential.Service
      const integrationID = Integration.ID.make("credential-generation")
      const created = yield* credentials.create({
        integrationID,
        value: Credential.Key.make({ type: "key", key: "fixture-initial" }),
      })
      expect(yield* credentials.get(created.id)).toMatchObject({ generation: 0 })
      yield* credentials.update(created.id, { label: "Renamed" })
      yield* credentials.update(created.id, { value: Credential.Key.make({ type: "key", key: "fixture-initial" }) })
      expect(yield* credentials.get(created.id)).toMatchObject({ generation: 0 })
      yield* credentials.update(created.id, { value: Credential.Key.make({ type: "key", key: "fixture-replaced" }) })
      expect(yield* credentials.get(created.id)).toMatchObject({ generation: 1 })
      yield* credentials.update(created.id, { value: Credential.Key.make({ type: "key", key: "fixture-initial" }) })
      expect(yield* credentials.get(created.id)).toMatchObject({ generation: 2 })
      yield* credentials.update(created.id, {
        value: Credential.Key.make({ type: "key", key: "fixture-initial", configuration: { tenant: "A" } }),
      })
      expect(yield* credentials.get(created.id)).toMatchObject({ generation: 3 })
      yield* credentials.update(created.id, {
        value: Credential.Key.make({
          type: "key",
          key: "fixture-initial",
          configuration: { tenant: "A" },
          metadata: { account: "B" },
        }),
      })
      expect(yield* credentials.get(created.id)).toMatchObject({ generation: 4 })

      const methodID = Integration.MethodID.make("fixture-external")
      yield* credentials.update(created.id, {
        value: Credential.External.make({ type: "external", methodID, metadata: { account: "A" } }),
      })
      yield* credentials.update(created.id, {
        value: Credential.External.make({ type: "external", methodID, metadata: { account: "B" } }),
      })
      expect(yield* credentials.get(created.id)).toMatchObject({ generation: 6 })

      const oauth = yield* credentials.create({
        integrationID,
        value: Credential.OAuth.make({
          type: "oauth",
          methodID,
          access: "fixture-access",
          refresh: "fixture-refresh",
          expires: 1,
        }),
      })
      yield* credentials.update(oauth.id, {
        value: Credential.OAuth.make({
          type: "oauth",
          methodID,
          access: "fixture-refreshed",
          refresh: "fixture-refresh",
          expires: 2,
        }),
      })
      expect(yield* credentials.get(oauth.id)).toMatchObject({ generation: 0 })
      yield* credentials.update(oauth.id, {
        value: Credential.OAuth.make({
          type: "oauth",
          methodID,
          access: "fixture-refreshed",
          refresh: "fixture-refresh",
          expires: 2,
          metadata: { account: "another-account" },
        }),
      })
      expect(yield* credentials.get(oauth.id)).toMatchObject({ generation: 1 })
    }),
  )

  it.effect("distinguishes a recreated credential from the deleted instance with the same ID", () =>
    Effect.gen(function* () {
      const credentials = yield* Credential.Service
      const id = Credential.ID.create()
      const integrationID = Integration.ID.make("credential-recreated")
      const initial = yield* credentials.create({
        id,
        integrationID,
        value: Credential.Key.make({ type: "key", key: "fixture-original" }),
        activate: false,
      })
      const first = yield* credentials.get(id)
      yield* credentials.update(id, { label: "Renamed" })
      expect((yield* credentials.get(id))?.instanceID).toBe(first?.instanceID)
      yield* credentials.remove(id)
      const replacement = yield* credentials.create({
        id,
        integrationID,
        value: Credential.Key.make({ type: "key", key: "fixture-replacement" }),
        activate: false,
      })
      expect(replacement.id).toBe(initial.id)
      expect(replacement.instanceID).toBeString()
      expect(replacement.instanceID).not.toBe(first?.instanceID)
      expect((yield* credentials.get(id))?.instanceID).toBe(replacement.instanceID)
    }),
  )

  it.effect("keeps the first explicitly inactive credential unselected", () =>
    Effect.gen(function* () {
      const credentials = yield* Credential.Service
      const bus = yield* Bus.Service
      const database = yield* Database.Service
      const events = new Array<Event.Payload>()
      yield* bus.listen((event) => Effect.sync(() => events.push(event)))
      const created = yield* credentials.create({
        integrationID: Integration.ID.make("inactive-first"),
        value: Credential.Key.make({ type: "key", key: "fixture-inactive" }),
        activate: false,
      })

      expect(
        yield* database.db
          .select({ active: CredentialTable.active })
          .from(CredentialTable)
          .where(eq(CredentialTable.id, created.id))
          .get()
          .pipe(Effect.orDie),
      ).toEqual({ active: false })
      expect(events.map((event) => event.type)).toEqual([Credential.Event.Updated.type])
      expect(yield* credentials.get(created.id)).toEqual(created)
    }),
  )

  it.effect("stores, updates, lists, and removes credentials", () =>
    Effect.gen(function* () {
      const credentials = yield* Credential.Service
      const integrationID = Integration.ID.make("openai")
      const created = yield* credentials.create({
        integrationID,
        label: "Work",
        value: Credential.Key.make({ type: "key", key: "secret" }),
      })

      expect(yield* credentials.list(integrationID)).toEqual([created])
      yield* credentials.update(created.id, { label: "Personal" })
      expect((yield* credentials.list(integrationID))[0]?.label).toBe("Personal")

      const additional = yield* credentials.create({
        integrationID,
        label: "Additional",
        value: Credential.Key.make({ type: "key", key: "additional" }),
      })
      expect(yield* credentials.list(integrationID)).toEqual([
        expect.objectContaining({ id: created.id, label: "Personal" }),
        additional,
      ])

      yield* credentials.remove(additional.id)
      expect(yield* credentials.list(integrationID)).toEqual([
        expect.objectContaining({ id: created.id, label: "Personal" }),
      ])
    }),
  )

  it.effect("publishes global events only for observable credential mutations", () =>
    Effect.gen(function* () {
      const credentials = yield* Credential.Service
      const bus = yield* Bus.Service
      const integrationID = Integration.ID.make("openai")
      const events = new Array<Event.Payload>()
      yield* bus.listen((event) => Effect.sync(() => events.push(event)))

      const older = yield* credentials
        .create({ integrationID, value: Credential.Key.make({ type: "key", key: "older" }) })
        .pipe(
          Effect.provideService(
            Location.Service,
            Location.Service.of(
              location({ directory: AbsolutePath.make("project"), workspaceID: Workspace.ID.make("wrk_test") }),
            ),
          ),
        )
      const newer = yield* credentials.create({
        integrationID,
        value: Credential.Key.make({ type: "key", key: "newer" }),
      })

      yield* credentials.activate(newer.id)
      yield* credentials.activate(Credential.ID.create())
      yield* credentials.activate(older.id)
      yield* credentials.activate(older.id)
      yield* credentials.update(older.id, {})
      yield* credentials.update(Credential.ID.create(), { label: "Missing" })
      yield* credentials.update(older.id, { label: "default" })
      yield* credentials.update(older.id, { value: Credential.Key.make({ type: "key", key: "refreshed" }) })
      yield* credentials.update(older.id, { label: "Renamed" })
      yield* credentials.remove(Credential.ID.create())
      yield* credentials.remove(newer.id)
      yield* credentials.remove(newer.id)
      expect((yield* credentials.list(integrationID)).at(-1)?.id).toBe(older.id)

      const replacement = yield* credentials.create({
        integrationID,
        value: Credential.Key.make({ type: "key", key: "replacement" }),
      })
      yield* credentials.remove(replacement.id)
      expect((yield* credentials.list(integrationID)).at(-1)?.id).toBe(older.id)
      yield* credentials.remove(older.id)
      expect(yield* credentials.list(integrationID)).toEqual([])

      expect(events.map((event) => ({ type: event.type, data: event.data }))).toEqual([
        { type: Credential.Event.Updated.type, data: {} },
        { type: Credential.Event.Switched.type, data: { integrationID, credentialID: older.id } },
        { type: Credential.Event.Updated.type, data: {} },
        { type: Credential.Event.Switched.type, data: { integrationID, credentialID: newer.id } },
        { type: Credential.Event.Switched.type, data: { integrationID, credentialID: older.id } },
        { type: Credential.Event.Updated.type, data: {} },
        { type: Credential.Event.Updated.type, data: {} },
        { type: Credential.Event.Updated.type, data: {} },
        { type: Credential.Event.Updated.type, data: {} },
        { type: Credential.Event.Switched.type, data: { integrationID, credentialID: replacement.id } },
        { type: Credential.Event.Updated.type, data: {} },
        { type: Credential.Event.Switched.type, data: { integrationID, credentialID: older.id } },
        { type: Credential.Event.Updated.type, data: {} },
        { type: Credential.Event.Switched.type, data: { integrationID, credentialID: null } },
      ])
      expect(events.every((event) => !("location" in event))).toBeTrue()
    }),
  )

  it.effect("promotes the newest remaining legacy credential when the effective selection is removed", () =>
    Effect.gen(function* () {
      const credentials = yield* Credential.Service
      const bus = yield* Bus.Service
      const database = yield* Database.Service
      const integrationID = Integration.ID.make("openai")
      const oldest = yield* credentials.create({
        integrationID,
        value: Credential.Key.make({ type: "key", key: "oldest" }),
      })
      const newer = yield* credentials.create({
        integrationID,
        value: Credential.Key.make({ type: "key", key: "newer" }),
      })
      const newest = yield* credentials.create({
        integrationID,
        value: Credential.Key.make({ type: "key", key: "newest" }),
      })
      yield* database.db
        .update(CredentialTable)
        .set({ active: null })
        .where(eq(CredentialTable.integration_id, integrationID))
        .run()
        .pipe(Effect.orDie)

      const events = new Array<Event.Payload>()
      yield* bus.listen((event) => Effect.sync(() => events.push(event)))
      yield* credentials.activate(newest.id)
      yield* credentials.remove(oldest.id)
      yield* credentials.remove(newest.id)

      expect(yield* credentials.list(integrationID)).toEqual([newer])
      expect(
        yield* database.db
          .select({ active: CredentialTable.active })
          .from(CredentialTable)
          .where(eq(CredentialTable.id, newer.id))
          .get()
          .pipe(Effect.orDie),
      ).toEqual({ active: true })
      expect(events.map((event) => ({ type: event.type, data: event.data }))).toEqual([
        { type: Credential.Event.Updated.type, data: {} },
        { type: Credential.Event.Updated.type, data: {} },
        { type: Credential.Event.Switched.type, data: { integrationID, credentialID: newer.id } },
      ])
    }),
  )

  it.effect("activates older credentials without affecting other integrations", () =>
    Effect.gen(function* () {
      const credentials = yield* Credential.Service
      const integrationID = Integration.ID.make("openai")
      const otherIntegrationID = Integration.ID.make("anthropic")
      const older = yield* credentials.create({
        integrationID,
        value: Credential.Key.make({ type: "key", key: "older" }),
      })
      const newer = yield* credentials.create({
        integrationID,
        value: Credential.Key.make({ type: "key", key: "newer" }),
      })
      const otherOlder = yield* credentials.create({
        integrationID: otherIntegrationID,
        value: Credential.Key.make({ type: "key", key: "other-older" }),
      })
      const otherNewer = yield* credentials.create({
        integrationID: otherIntegrationID,
        value: Credential.Key.make({ type: "key", key: "other-newer" }),
      })

      yield* credentials.activate(older.id)
      expect(yield* credentials.list(integrationID)).toEqual([{ ...newer, active: false }, older])
      expect(yield* credentials.list(otherIntegrationID)).toEqual([{ ...otherOlder, active: false }, otherNewer])

      yield* credentials.activate(Credential.ID.create())
      expect((yield* credentials.list(integrationID)).at(-1)).toEqual(older)

      yield* credentials.activate(otherOlder.id)
      expect(yield* credentials.list(otherIntegrationID)).toEqual([{ ...otherNewer, active: false }, otherOlder])
      expect((yield* credentials.list(integrationID)).at(-1)).toEqual(older)

      yield* credentials.remove(older.id)
      expect((yield* credentials.list(integrationID)).at(-1)).toEqual({ ...newer, active: true })
      expect((yield* credentials.list(otherIntegrationID)).at(-1)).toEqual(otherOlder)
    }),
  )

  it.effect("creates credentials with a requested ID without taking over the current selection", () =>
    Effect.gen(function* () {
      const credentials = yield* Credential.Service
      const bus = yield* Bus.Service
      const database = yield* Database.Service
      const integrationID = Integration.ID.make("openai")
      const events = new Array<Event.Payload>()
      yield* bus.listen((event) => Effect.sync(() => events.push(event)))

      const first = yield* credentials.create({
        id: Credential.ID.make("cred_0000imported"),
        integrationID,
        value: Credential.Key.make({ type: "key", key: "first" }),
        activate: false,
      })
      expect(first.id).toBe(Credential.ID.make("cred_0000imported"))
      expect((yield* credentials.list(integrationID)).at(-1)).toEqual(first)

      const legacy = yield* credentials.create({
        integrationID,
        value: Credential.Key.make({ type: "key", key: "legacy" }),
      })
      yield* database.db
        .update(CredentialTable)
        .set({ active: null })
        .where(eq(CredentialTable.integration_id, integrationID))
        .run()
        .pipe(Effect.orDie)
      const imported = yield* credentials.create({
        integrationID,
        value: Credential.Key.make({ type: "key", key: "imported" }),
        activate: false,
      })

      expect(yield* credentials.list(integrationID)).toEqual([{ ...first, active: null }, imported, legacy])
      expect(events.map((event) => ({ type: event.type, data: event.data }))).toEqual([
        { type: Credential.Event.Updated.type, data: {} },
        { type: Credential.Event.Updated.type, data: {} },
        { type: Credential.Event.Switched.type, data: { integrationID, credentialID: legacy.id } },
        { type: Credential.Event.Updated.type, data: {} },
      ])
    }),
  )
})
