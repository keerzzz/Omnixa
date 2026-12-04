import { Effect } from "effect"
import { reviewerAgent, reviewerProfile } from "./fixture/p2a-pilot-assets"
import { pilotMaterialContent, pilotMaterialFile, startPilotServer } from "./fixture/p2a-pilot-server"

/**
 * One-shot pilot server for the isolated App + Server run. It binds the fixed project directory the operator created,
 * prints the base URL and project path, and stays up until it receives SIGTERM or SIGINT. Nothing here creates or
 * removes that directory: the operator owns it.
 */

const project = process.env.P2A_PROJECT

if (!project) throw new Error("P2A_PROJECT must name the pilot project directory")

const main = Effect.gen(function* () {
  const pilot = yield* startPilotServer({ directory: project })

  // The fixed directory must be the one the server actually serves.
  if (pilot.project !== project) throw new Error(`fixture bound ${pilot.project}, not ${project}`)

  console.log(
    JSON.stringify({
      baseUrl: pilot.baseUrl,
      project: pilot.project,
      other: pilot.other,
      agent: reviewerAgent.length,
      profile: reviewerProfile.length,
      material: pilotMaterialFile,
    }),
  )

  yield* Effect.promise(
    () =>
      new Promise<void>((resolve) => {
        const stop = () => resolve()

        process.once("SIGTERM", stop)
        process.once("SIGINT", stop)
      }),
  )
  pilot.stop()
})

Effect.runPromise(Effect.scoped(main).pipe(Effect.orDie)).catch((cause) => {
  console.error(cause)
  process.exit(1)
})

void pilotMaterialContent
