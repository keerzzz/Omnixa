import { SidecarCredentials } from "./sidecar-credentials"
import { expect, setSystemTime, test } from "bun:test"
import { createHash, randomBytes, randomUUID } from "node:crypto"
import { mkdtemp, mkdir, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { openPackageChannel, openOrdinaryPackageChannel } from "./package-channel"
import { verifyLifecycleProof } from "@omnixa/plugin/package-lifecycle"
import { Data, Schema } from "effect"
import type { InvalidRequestError } from "@omnixa/client/promise"
import { LocalPackage } from "@omnixa/schema/local-package"
import { packagePilot } from "@omnixa/plugin/package-pilot"

const server = "http://127.0.0.1:4201"

const approvedDigest = "5cbce949f8aa2eebf2e45a41836686519fa4cfc53ac3f5fbf4d4d3e3725f112f"

const fixtureDigest = "6f714e19a1b94caff9f4927070db8aa7cb6ea4543305850d2eb94e76833c4a6e"

const directories = ["/approved/project"]

const handoff = {
  server,
  directories,
  instance: randomUUID(),
  key: randomBytes(32).toString("base64url"),
  password: randomBytes(32).toString("base64url"),
}

test("private handoff never exposes either credential or accepts a different target", async () => {
  const channel = openPackageChannel(handoff, directories)
  expect(channel.connection()).toEqual({ server, directories, instance: handoff.instance })

  for (const url of ["http://localhost:4201", "http://0.0.0.0:4201", server + "/prefix", "https://127.0.0.1:4201"])
    expect(() => openPackageChannel({ ...handoff, server: url }, directories)).toThrow()
  expect(() => openPackageChannel(handoff, ["/another"])).toThrow()
  channel.close()
  expect(channel.connection()).toBeUndefined()
  await expect(channel.request({ instance: handoff.instance, directory: directories[0] })).rejects.toThrow(
    "connectionChanged",
  )
})

test("management read handoff stays host-only, validates its target, and is dropped by connection()", async () => {
  const managementRead = { instance: handoff.instance, key: randomBytes(32).toString("base64url"), directories }
  const channel = openPackageChannel({ ...handoff, managementRead }, directories)
  expect(channel.connection()).toEqual({ server, directories, instance: handoff.instance })
  expect(JSON.stringify(channel.connection())).not.toContain(managementRead.key)
  expect(channel.sidecar.managementRead).toEqual(managementRead)

  for (const management of [
    { ...managementRead, instance: randomUUID() },
    { ...managementRead, directories: ["/another"] },
  ])
    expect(() => openPackageChannel({ ...handoff, managementRead: management }, directories)).toThrow("wrongTarget")
  channel.close()
  expect(channel.connection()).toBeUndefined()
  expect(SidecarCredentials.get()).toBeUndefined()
})

test("an opt-in launch requires an isolated home, state and synthetic projects; regular startup does nothing", async () => {
  expect(packagePilot({})).toBeUndefined()
  const root = await realpath(await mkdtemp(path.join(tmpdir(), "omnixa-pilot-")))

  try {
    const env = {
      OMNIXA_PACKAGE_PILOT: root,
      HOME: path.join(root, "home"),
      XDG_CONFIG_HOME: path.join(root, "config"),
      XDG_DATA_HOME: path.join(root, "data"),
      XDG_STATE_HOME: path.join(root, "state"),
      XDG_CACHE_HOME: path.join(root, "cache"),
      TMPDIR: path.join(root, "tmp"),
    }

    await Promise.all(
      [
        ...Object.values(env).slice(1),
        path.join(root, "projects/a"),
        path.join(root, "projects/b"),
        path.join(root, "desktop"),
        path.join(root, "session"),
      ].map((p) => mkdir(p, { recursive: true })),
    )
    expect(packagePilot(env)?.directories).toEqual([path.join(root, "projects/a"), path.join(root, "projects/b")])
    expect(packagePilot({ OMNIXA_PACKAGE_COMPOSER_SHA256: approvedDigest })).toBeUndefined()
    expect(packagePilot({ OMNIXA_PACKAGE_PILOT_SHA256: approvedDigest })).toBeUndefined()
    expect(packagePilot(env)?.approvedDigest).toBeUndefined()
    expect(packagePilot(env)?.approvedDigests).toBeUndefined()
    expect(packagePilot({ ...env, OMNIXA_PACKAGE_COMPOSER_SHA256: approvedDigest })?.approvedDigest).toBe(
      approvedDigest,
    )
    expect(packagePilot({ ...env, OMNIXA_PACKAGE_PILOT_SHA256: approvedDigest })?.approvedDigests).toEqual([
      approvedDigest,
    ])
    expect(packagePilot({ ...env, OMNIXA_PACKAGE_PILOT_SHA256: fixtureDigest })?.approvedDigest).toBe(fixtureDigest)
    expect(packagePilot({ ...env, OMNIXA_PACKAGE_PILOT_SHA256: fixtureDigest })?.approvedDigests).toEqual([
      fixtureDigest,
    ])
    expect(() => packagePilot({ ...env, OMNIXA_PACKAGE_PILOT_SHA256: `${fixtureDigest},${"e".repeat(64)}` })).toThrow(
      "unreviewedPackage",
    )
    expect(() => packagePilot({ ...env, OMNIXA_PACKAGE_COMPOSER_SHA256: "e".repeat(64) })).toThrow("unreviewedPackage")
    expect(() => packagePilot({ ...env, OMNIXA_PACKAGE_PILOT_SHA256: "e".repeat(64) })).toThrow("unreviewedPackage")
    expect(() => packagePilot({ ...env, OMNIXA_PACKAGE_PILOT_SHA256: `${approvedDigest},${"e".repeat(64)}` })).toThrow(
      "unreviewedPackage",
    )
    expect(() => packagePilot({ ...env, OMNIXA_PACKAGE_PILOT_SHA256: "" })).toThrow("unreviewedPackage")
    expect(() => packagePilot({ ...env, HOME: "/home/ordinary" })).toThrow()
    expect(() => packagePilot({ ...env, ELECTRON_RENDERER_URL: "http://localhost:8080" })).toThrow()
    expect(() => packagePilot({ ...env, OMNIXA_DB: "/existing.db" })).toThrow()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("the generated client sends only the selected operation, refuses redirects, and rejects stale targets before transport", async () => {
  const directory = directories[0]
  const requests: Request[] = []

  const channel = openPackageChannel(handoff, directories, async (url, init) => {
    requests.push(new Request(url, init))

    return Response.json({
      instance: handoff.instance,
      location: { directory, project: { directory, canonical: directory, id: "test" } },
      packages: [],
      active: [],
    })
  })

  const input = { instance: handoff.instance, directory }
  await expect(channel.request({ ...input, directory: "/other" })).rejects.toThrow("connectionChanged")
  await expect(channel.request({ ...input, instance: "stale" })).rejects.toThrow("connectionChanged")
  await channel.request(input)
  expect(requests).toHaveLength(1)
  const request = requests[0]
  expect(request.url).toBe(server + "/api/local-package")
  expect(request.redirect).toBe("error")
  expect(request.headers.get("x-omnixa-package-proof")).toMatch(/^[a-f0-9]{64}$/)
  expect(await request.json()).toEqual(input)
  channel.close()
})

test("a broken private connection stops offering a management target", async () => {
  const channel = openPackageChannel(handoff, directories, async () => {
    throw new Error("offline")
  })

  await expect(channel.request({ directory: directories[0], instance: handoff.instance })).rejects.toThrow(
    "connectionChanged",
  )
  expect(channel.connection()).toBeUndefined()
})

test("a declared business refusal is recoverable and does not look like a lost write receipt", async () => {
  const channel = openPackageChannel(handoff, directories, async () =>
    Response.json(
      Data.taggedEnum<InvalidRequestError>().InvalidRequestError({ message: "localPackage.invalidTargetOrContent" }),
      {
        status: 400,
      },
    ),
  )

  await expect(channel.request({ directory: directories[0], instance: handoff.instance })).rejects.toThrow("refused")
  expect(channel.connection()?.instance).toEqual(handoff.instance)
  channel.close()
})

test("an invalid inventory or a different instance revokes the channel and releases only its own sidecar", async () => {
  const directory = directories[0]

  for (const reply of [
    {},
    {
      instance: "other",
      location: { directory, project: { directory, canonical: directory, id: "test" } },
      packages: [],
    },
  ]) {
    const channel = openPackageChannel(handoff, directories, async () => Response.json(reply))
    await expect(channel.request({ directory, instance: handoff.instance })).rejects.toThrow("connectionChanged")
    expect(channel.connection()).toBeUndefined()
  }
})

test("a late close cannot clear a replacement sidecar", () => {
  const previous = openPackageChannel(handoff, directories)
  const next = openPackageChannel(handoff, directories)
  SidecarCredentials.set(previous.sidecar)
  SidecarCredentials.set(next.sidecar)
  previous.close()
  expect(SidecarCredentials.get()).toBe(next.sidecar)
  expect(previous.signal.aborted).toBe(true)
  next.close()
  expect(SidecarCredentials.get()).toBeUndefined()
})

test("only matching independently selected executable grants cross the private pipe", () => {
  const remote = { ...handoff, approvedDigest }
  expect(() => openPackageChannel(remote, directories)).toThrow("wrongTarget")
  expect(() => openPackageChannel(handoff, directories, fetch, approvedDigest)).toThrow("wrongTarget")
  expect(() => openPackageChannel(remote, directories, fetch, "e".repeat(64))).toThrow("wrongTarget")
  const channel = openPackageChannel(remote, directories, fetch, approvedDigest)
  expect(channel.connection()).toEqual({ server, directories, instance: handoff.instance, approvedDigest })
  channel.close()

  const secondDigest = "a".repeat(64)
  const multiRemote = { ...handoff, approvedDigests: [approvedDigest, secondDigest] }
  expect(() => openPackageChannel(multiRemote, directories, fetch, [approvedDigest])).toThrow("wrongTarget")
  expect(() =>
    openPackageChannel({ ...handoff, approvedDigests: [approvedDigest] }, directories, fetch, [
      approvedDigest,
      secondDigest,
    ]),
  ).toThrow("wrongTarget")
  const multiChannel = openPackageChannel(multiRemote, directories, fetch, [secondDigest, approvedDigest])
  expect(multiChannel.connection()).toEqual({
    server,
    directories,
    instance: handoff.instance,
    approvedDigests: [approvedDigest, secondDigest],
  })
  multiChannel.close()
})

test("ordinary lifecycle signs exact native capabilities without exposing keys and lease loss preserves the business connection", async () => {
  const lifecycle = {
    instance: handoff.instance,
    leaseID: randomUUID(),
    key: randomBytes(32).toString("base64url"),
    expiresAt: Date.now() + 60_000,
    directories,
    control: async () => ({ action: "targets" as const, targets: [] }),
  }

  const sidecar = { url: server, password: handoff.password, lifecycle }
  SidecarCredentials.set(sidecar)
  const received: Request[] = []

  const channel = openOrdinaryPackageChannel(sidecar, async (url, init) => {
    const request = new Request(url, init)
    received.push(request)
    const input = Schema.decodeUnknownSync(LocalPackage.Request)(await request.json())

    const verified = verifyLifecycleProof(
      lifecycle.key,
      lifecycle.leaseID,
      input,
      request.headers.get("x-omnixa-package-proof") ?? undefined,
    )

    expect(verified).toEqual({ capabilities: ["server.rpc"] })

    return Response.json({ instance: lifecycle.instance, location: input.command?.location, packages: [] })
  })

  const location = {
    directory: directories[0],
    project: { id: "p", directory: directories[0], canonical: directories[0] },
  }

  const input = Schema.decodeUnknownSync(LocalPackage.Request)({
    instance: lifecycle.instance,
    directory: directories[0],
    source: "YQ==",
    command: {
      action: "install",
      id: "backend",
      version: "1",
      digest: createHash("sha256").update("a").digest("hex"),
      operation: randomUUID(),
      confirmed: Date.now(),
      window: 1,
      port: 2,
      location,
      before: null,
    },
  })

  try {
    await channel.request(input, ["server.rpc"])
    expect(received).toHaveLength(1)
    expect(received[0].redirect).toBe("error")
    expect(channel.connection()).toEqual({ server, instance: lifecycle.instance, directories, lifecycle: true })
    expect(JSON.stringify(channel.connection())).not.toContain(lifecycle.key)
    expect(JSON.stringify(channel.connection())).not.toContain(lifecycle.leaseID)
    SidecarCredentials.set({ ...sidecar, lifecycle: { ...lifecycle, leaseID: randomUUID() } })
    expect(channel.signal.aborted).toBe(true)
    expect(channel.connection()).toBeUndefined()
    await expect(channel.request(input, ["server.rpc"])).rejects.toThrow("connectionChanged")
    expect(received).toHaveLength(1)
    expect(SidecarCredentials.get()?.url).toBe(server)
    expect(SidecarCredentials.get()?.password).toBe(handoff.password)
  } finally {
    channel.close()
    const current = SidecarCredentials.get()

    if (current) SidecarCredentials.clear(current)
  }
})

test("ordinary lifecycle discards late inventory when the private lease expires or is replaced", async () => {
  for (const event of ["replace", "expire"] as const) {
    const lifecycle = {
      instance: handoff.instance,
      leaseID: randomUUID(),
      key: randomBytes(32).toString("base64url"),
      expiresAt: Date.now() + 60_000,
      directories,
      control: async () => ({ action: "targets" as const, targets: [] }),
    }

    const sidecar = { url: server, password: handoff.password, lifecycle }
    SidecarCredentials.set(sidecar)
    const gate = Promise.withResolvers<Response>()
    const channel = openOrdinaryPackageChannel(sidecar, () => gate.promise)

    try {
      const request = channel.request({ instance: lifecycle.instance, directory: directories[0] })

      if (event === "replace")
        SidecarCredentials.set({ ...sidecar, lifecycle: { ...lifecycle, leaseID: randomUUID() } })

      if (event === "expire") setSystemTime(new Date(lifecycle.expiresAt))
      gate.resolve(
        Response.json({
          instance: lifecycle.instance,
          packages: [],
          location: {
            directory: directories[0],
            project: { id: "p", directory: directories[0], canonical: directories[0] },
          },
        }),
      )
      await expect(request).rejects.toThrow("connectionChanged")
      expect(channel.signal.aborted).toBe(true)
      expect(SidecarCredentials.get()?.url).toBe(server)
    } finally {
      setSystemTime()
      channel.close()
      const current = SidecarCredentials.get()

      if (current) SidecarCredentials.clear(current)
    }
  }
})
