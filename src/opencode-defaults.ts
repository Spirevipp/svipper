import type { EffectSQLiteBunDatabase } from "drizzle-orm/effect-sqlite-bun"
import { Effect } from "effect"

import type { OpenCodeDefaults, OpenCodeModel } from "./api"
import { opencodeSettings } from "./schema"

const singleton = 1

type CatalogModel = {
  readonly providerID: string
  readonly id: string
  readonly enabled: boolean
  readonly variants: readonly { readonly id: string }[]
}

export const hasOpenCodeModel = (models: readonly CatalogModel[], selection: OpenCodeModel) =>
  models.some((model) => model.enabled && model.id === selection.id && model.providerID === selection.providerID
    && (selection.variant === null || model.variants.some((variant) => variant.id === selection.variant)))

export const readOpenCodeDefaults = (db: EffectSQLiteBunDatabase) =>
  db.select().from(opencodeSettings).get().pipe(
    Effect.map((settings): OpenCodeDefaults => ({
      model: settings === undefined ? null : {
        providerID: settings.providerID, id: settings.modelID, variant: settings.variant,
      },
    })),
  )

export const writeOpenCodeDefaults = (db: EffectSQLiteBunDatabase, defaults: OpenCodeDefaults) => {
  if (defaults.model === null) return db.delete(opencodeSettings).pipe(Effect.as(defaults))
  const { id, providerID, variant } = defaults.model
  const values = { modelID: id, providerID, variant }
  return db.insert(opencodeSettings).values({ singleton, ...values }).onConflictDoUpdate({
    target: opencodeSettings.singleton,
    set: values,
  }).pipe(Effect.as(defaults))
}
