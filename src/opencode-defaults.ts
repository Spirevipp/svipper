import { asc, eq } from "drizzle-orm"
import type { EffectSQLiteBunDatabase } from "drizzle-orm/effect-sqlite-bun"
import { Effect, Layer } from "effect"

import type { OpenCodeDefaults, PipelineModels } from "./api"
import { opencodeSettings, pipelineModels } from "./schema"
import { Database, mapStorageError } from "./db"
import { OpenCodeDefaultsStore } from "./services"

const singleton = 1

export const readOpenCodeDefaults = (db: Pick<EffectSQLiteBunDatabase, "select">) =>
  db.select().from(opencodeSettings).get().pipe(
    Effect.map((settings): OpenCodeDefaults => ({
      model: settings === undefined ? null : {
        providerID: settings.providerID, id: settings.modelID, variant: settings.variant,
      },
    })),
  )

const writeOpenCodeDefaults = (db: EffectSQLiteBunDatabase, defaults: OpenCodeDefaults) => {
  if (defaults.model === null) return db.delete(opencodeSettings).pipe(Effect.as(defaults))
  const { id, providerID, variant } = defaults.model
  const values = { modelID: id, providerID, variant }
  return db.insert(opencodeSettings).values({ singleton, ...values }).onConflictDoUpdate({
    target: opencodeSettings.singleton,
    set: values,
  }).pipe(Effect.as(defaults))
}

const readPipelineModels = (db: Pick<EffectSQLiteBunDatabase, "select">) =>
  db.select().from(pipelineModels).orderBy(asc(pipelineModels.job)).pipe(
    Effect.map((rows): PipelineModels => rows.map(({ job, providerID, modelID, variant }) => ({
      job, model: { id: modelID, providerID, variant },
    }))),
  )

const writePipelineModels = (db: EffectSQLiteBunDatabase, changes: PipelineModels) =>
  db.transaction((tx) => Effect.gen(function*() {
    for (const { job, model } of changes) {
      if (model === null) {
        yield* tx.delete(pipelineModels).where(eq(pipelineModels.job, job))
      } else {
        const values = { providerID: model.providerID, modelID: model.id, variant: model.variant }
        yield* tx.insert(pipelineModels).values({ job, ...values }).onConflictDoUpdate({ target: pipelineModels.job, set: values })
      }
    }
    return yield* readPipelineModels(tx)
  }))

export const openCodeDefaultsStoreLayer = Layer.effect(OpenCodeDefaultsStore, Effect.gen(function*() {
  const db = yield* Database
  return OpenCodeDefaultsStore.of({
    read: mapStorageError(readOpenCodeDefaults(db)),
    write: (defaults) => mapStorageError(writeOpenCodeDefaults(db, defaults)),
    pipelineModels: mapStorageError(readPipelineModels(db)),
    writePipelineModels: (changes) => mapStorageError(writePipelineModels(db, changes)),
  })
}))
