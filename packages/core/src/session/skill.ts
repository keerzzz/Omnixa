export * as SessionSkill from "./skill.js"

import type { FSUtil } from "@omnixa/util/fs-util"
import type { Session } from "@omnixa/schema/session"
import { Effect, Option } from "effect"
import { CompositionConsumerView } from "../composition/consumer-view.js"
import { Database } from "../database/database.js"
import { Instance } from "../instance/service.js"
import { Plugin } from "../plugin/service.js"
import { CompositionCatalog } from "../skill/composition-catalog.js"
import { Skill } from "../skill.js"
import { SessionAssistantSnapshot } from "./assistant-snapshot.js"
import { SessionComposition } from "./composition.js"
import { SkillNotFoundError } from "./error.js"
import { SessionWorkSnapshot } from "./work-snapshot.js"

/** Select inside the activated Location so attachments and standalone activation share one catalog. */
export const select = Effect.fn("SessionSkill.select")(function* (input: { session?: Session.Info; skill: Skill.ID }) {
  const skill = yield* Effect.gen(function* () {
    if (input.session?.mode === "assistant") {
      const dbOpt = yield* Effect.serviceOption(Database.Service)
      const snapshot = Option.isSome(dbOpt)
        ? yield* SessionAssistantSnapshot.readEffective(dbOpt.value.db, input.session).pipe(
            Effect.mapError(() => new SkillNotFoundError({ skill: input.skill })),
          )
        : undefined
      const bound = snapshot?.skills.find((item) => item.id === input.skill)
      if (bound) return SessionAssistantSnapshot.toCatalogSkills([bound])[0]
    }
    if (input.session?.mode === "work") {
      const dbOpt = yield* Effect.serviceOption(Database.Service)
      const snapshot = Option.isSome(dbOpt)
        ? yield* SessionWorkSnapshot.read(dbOpt.value.db, input.session.id)
        : undefined
      if (snapshot && snapshot.skills.length > 0) {
        const frozen = yield* Effect.fromResult(
          CompositionCatalog.frozenSkills(input.session.location.directory, snapshot.skills),
        )
        return frozen.find((skill) => skill.id === input.skill)
      }
    }
    if (input.session) {
      const compositions = yield* SessionComposition.Service
      if (yield* SessionComposition.hasFrozenSelection(compositions, input.session)) {
        const selected = yield* SessionComposition.selectSessionAgent(compositions, input.session)
        const skills = yield* Effect.fromResult(
          CompositionCatalog.frozenSkills(
            input.session.location.directory,
            CompositionConsumerView.getSkills(selected.snapshot, selected.scope),
          ),
        )
        return skills.find((skill) => skill.id === input.skill)
      }
    }
    const skills = yield* Skill.Service
    return yield* skills.get(input.skill)
  })
  if (!skill) return yield* new SkillNotFoundError({ skill: input.skill })
  return skill
})

export const get = Effect.fn("SessionSkill.get")(function* (input: { session: Session.Info; skill: Skill.ID }) {
  const instances = yield* Instance.Service
  return yield* Plugin.awaitActivation.pipe(Effect.andThen(select(input)), instances.provide(input.session))
})

export const prepareOutput = Effect.fn("SessionSkill.prepareOutput")(function* (
  fs: FSUtil.Interface,
  session: Session.Info | undefined,
  skill: Skill.Info,
) {
  if (session?.mode === "assistant") {
    const dbOpt = yield* Effect.serviceOption(Database.Service)
    if (Option.isSome(dbOpt)) {
      const snapshot = yield* SessionAssistantSnapshot.readEffective(dbOpt.value.db, session).pipe(
        Effect.orElseSucceed(() => undefined),
      )
      const bound = snapshot?.skills.find((item) => item.id === skill.id)
      if (bound) return SessionAssistantSnapshot.prepareFrozenSkillOutput(bound)
    }
  }
  return yield* Skill.prepare(fs, skill)
})
