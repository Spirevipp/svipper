import { asc, eq } from "drizzle-orm"
import type { EffectSQLiteBunDatabase } from "drizzle-orm/effect-sqlite-bun"
import { Effect, Layer } from "effect"

import { ScopedModelDefault, type ModelDefaultsPatch, type ModelSettingsPatch, type OpenCodeDefaults, type OpenCodeModel, type PipelineModels } from "./api"
import { opencodeSettings, pipelineModels, scopedModelDefaults } from "./schema"
import { Database, mapStorageError } from "./db"
import { OpenCodeDefaultsStore } from "./services"

const singleton = 1
type Reader = Pick<EffectSQLiteBunDatabase, "select">
type Writer = Pick<EffectSQLiteBunDatabase, "delete" | "insert">

const selection = ({ modelID, providerID, variant }: { modelID: string; providerID: string; variant: string | null }): OpenCodeModel =>
  ({ id: modelID, providerID, variant })
const columns = ({ id, providerID, variant }: OpenCodeModel) => ({ modelID: id, providerID, variant })

export const readOpenCodeDefaults = (db: Reader) => Effect.gen(function*() {
  const overall = yield* db.select().from(opencodeSettings).get()
  const scopes = yield* db.select().from(scopedModelDefaults)
  const chat = scopes.find(({ scope }) => scope === "chatModel")
  const improve = scopes.find(({ scope }) => scope === "improveModel")
  const pipeline = scopes.find(({ scope }) => scope === "pipelineModel")
  return {
    model: overall === undefined ? null : selection(overall),
    ...(chat === undefined ? {} : { chatModel: selection(chat) }),
    ...(improve === undefined ? {} : { improveModel: selection(improve) }),
    ...(pipeline === undefined ? {} : { pipelineModel: selection(pipeline) }),
  } satisfies OpenCodeDefaults
})

const writeDefaults = (db: Writer, defaults: ModelDefaultsPatch) => Effect.gen(function*() {
  const { model } = defaults
  if (model === null) yield* db.delete(opencodeSettings)
  else if (model !== undefined) {
    const values = columns(model)
    yield* db.insert(opencodeSettings).values({ singleton, ...values }).onConflictDoUpdate({
      target: opencodeSettings.singleton, set: values,
    })
  }

  for (const scope of ScopedModelDefault.literals) {
    const model = defaults[scope]
    if (model === null) yield* db.delete(scopedModelDefaults).where(eq(scopedModelDefaults.scope, scope))
    else if (model !== undefined) {
      const values = columns(model)
      yield* db.insert(scopedModelDefaults).values({ scope, ...values }).onConflictDoUpdate({
        target: scopedModelDefaults.scope, set: values,
      })
    }
  }
})

const readPipelineModels = (db: Reader) =>
  db.select().from(pipelineModels).orderBy(asc(pipelineModels.job)).pipe(
    Effect.map((rows): PipelineModels => rows.map((row) => ({ job: row.job, model: selection(row) }))),
  )

const writePipelineModels = (db: Writer, changes: PipelineModels) => Effect.gen(function*() {
  for (const { job, model } of changes) {
    if (model === null) yield* db.delete(pipelineModels).where(eq(pipelineModels.job, job))
    else {
      const values = columns(model)
      yield* db.insert(pipelineModels).values({ job, ...values }).onConflictDoUpdate({ target: pipelineModels.job, set: values })
    }
  }
})

const readModelSettings = (db: Reader) => Effect.gen(function*() {
  return { defaults: yield* readOpenCodeDefaults(db), pipelineModels: yield* readPipelineModels(db) }
})

export const openCodeDefaultsStoreLayer = Layer.effect(OpenCodeDefaultsStore, Effect.gen(function*() {
  const db = yield* Database
  const write = (changes: ModelSettingsPatch) => db.transaction((tx) => Effect.gen(function*() {
    yield* writeDefaults(tx, changes.defaults)
    yield* writePipelineModels(tx, changes.pipelineModels)
    return yield* readModelSettings(tx)
  }))
  return OpenCodeDefaultsStore.of({
    read: mapStorageError(db.transaction(readOpenCodeDefaults)),
    write: (defaults) => mapStorageError(write({ defaults, pipelineModels: [] })).pipe(Effect.map(({ defaults }) => defaults)),
    pipelineModels: mapStorageError(readPipelineModels(db)),
    writePipelineModels: (pipelineModels) => mapStorageError(write({ defaults: {}, pipelineModels })).pipe(Effect.map((result) => result.pipelineModels)),
    modelSettings: mapStorageError(db.transaction(readModelSettings)),
    writeModelSettings: (changes) => mapStorageError(write(changes)),
  })
}))
