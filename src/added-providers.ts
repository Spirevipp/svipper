import { eq } from "drizzle-orm"
import { Effect, Layer } from "effect"

import { Database, mapStorageError } from "./db"
import { opencodeAddedProviders } from "./schema"
import { AddedProviderStore } from "./services"

export const addedProviderStoreLayer = Layer.effect(AddedProviderStore, Effect.gen(function*() {
  const db = yield* Database
  return AddedProviderStore.of({
    list: mapStorageError(db.select().from(opencodeAddedProviders)).pipe(Effect.map((rows) => rows.map(({ id }) => id))),
    add: (id) => mapStorageError(db.insert(opencodeAddedProviders).values({ id }).onConflictDoNothing()).pipe(Effect.asVoid),
    remove: (id) => mapStorageError(db.delete(opencodeAddedProviders).where(eq(opencodeAddedProviders.id, id))).pipe(Effect.asVoid),
  })
}))
