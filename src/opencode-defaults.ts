import type { EffectSQLiteBunDatabase } from "drizzle-orm/effect-sqlite-bun"
import { Effect, Layer } from "effect"

import type { OpenCodeDefaults } from "./api"
import { opencodeSettings } from "./schema"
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

export const openCodeDefaultsStoreLayer = Layer.effect(OpenCodeDefaultsStore, Effect.gen(function*() {
  const db = yield* Database
  return OpenCodeDefaultsStore.of({
    read: mapStorageError(readOpenCodeDefaults(db)),
    write: (defaults) => mapStorageError(writeOpenCodeDefaults(db, defaults)),
  })
}))
