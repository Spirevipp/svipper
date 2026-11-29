import { eq } from "drizzle-orm"
import { Effect, Layer } from "effect"

import { Database, mapStorageError } from "./db"
import { opencodeAddedProviders, opencodeDisabledProviders } from "./schema"
import { ProviderSettingsStore } from "./services"

export const providerSettingsStoreLayer = Layer.effect(ProviderSettingsStore, Effect.gen(function*() {
  const db = yield* Database
  const enable = (id: string) => db.delete(opencodeDisabledProviders).where(eq(opencodeDisabledProviders.id, id))
  return ProviderSettingsStore.of({
    added: mapStorageError(db.select().from(opencodeAddedProviders)).pipe(Effect.map((rows) => rows.map(({ id }) => id))),
    disabled: mapStorageError(db.select().from(opencodeDisabledProviders)).pipe(Effect.map((rows) => rows.map(({ id }) => id))),
    add: (id) => mapStorageError(db.insert(opencodeAddedProviders).values({ id }).onConflictDoNothing()).pipe(Effect.asVoid),
    remove: (id) => mapStorageError(db.transaction(() => db.delete(opencodeAddedProviders).where(eq(opencodeAddedProviders.id, id)).pipe(
      Effect.andThen(enable(id)),
    ))).pipe(Effect.asVoid),
    setEnabled: (id, enabled) => mapStorageError(enabled ? enable(id)
      : db.insert(opencodeDisabledProviders).values({ id }).onConflictDoNothing()).pipe(Effect.asVoid),
  })
}))
