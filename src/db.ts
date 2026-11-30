import { SqliteClient } from "@effect/sql-sqlite-bun"
import { sql } from "drizzle-orm"
import type { EffectDrizzleQueryError } from "drizzle-orm/effect-core"
import * as Drizzle from "drizzle-orm/effect-sqlite-bun"
import { migrate } from "drizzle-orm/effect-sqlite-bun/migrator"
import { Config, Context, Effect, FileSystem, Layer, Path } from "effect"
import type { SqlError } from "effect/sql/SqlError"

import { StorageError, StorageStatus } from "./services"

export class Database extends Context.Service<Database, Drizzle.EffectSQLiteBunDatabase>()(
  "svipper/Database",
) {}

const migrateDatabase = Effect.fn("migrateDatabase")(function*(db: Drizzle.EffectSQLiteBunDatabase, migrationsFolder: string) {
  // Hold the SQLite write lock while Drizzle reads the journal and applies pending migrations.
  // Check references before committing so migrations can safely rebuild referenced tables.
  yield* db.run(sql`PRAGMA foreign_keys = OFF`)
  yield* db.transaction(() => Effect.gen(function*() {
    yield* Effect.try(() => migrate(db, { migrationsFolder })).pipe(Effect.flatten)
    const violations = yield* db.all(sql`PRAGMA foreign_key_check`)
    if (violations.length > 0) {
      return yield* Effect.fail(new Error(`SQLite foreign key check failed: ${violations.length} violation(s)`))
    }
  }))
  yield* db.run(sql`PRAGMA foreign_keys = ON`)
  return db
})

export const databaseLayer = (filename: string, migrationsFolder: string) => Layer.effect(
  Database,
  Drizzle.makeWithDefaults().pipe(Effect.flatMap((db) => migrateDatabase(db, migrationsFolder))),
).pipe(
  Layer.provide(Layer.unwrap(
    Effect.gen(function*() {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      yield* fs.makeDirectory(path.dirname(filename), { recursive: true, mode: 0o700 })
      return SqliteClient.layer({ filename })
    }),
  )),
)

export const configuredDatabaseLayer = (root: string, stateDir: string) => Layer.unwrap(Effect.gen(function*() {
  const path = yield* Path.Path
  const filename = yield* Config.String("SVIPPER_DB_PATH").pipe(
    Config.withDefault(path.join(stateDir, "svipper.sqlite")),
  )
  return databaseLayer(filename, path.join(root, "drizzle"))
}))

export const mapStorageError = <A, E, R>(
  operation: Effect.Effect<A, E | SqlError | EffectDrizzleQueryError, R>,
) => operation.pipe(Effect.catchTag(["SqlError", "EffectDrizzleQueryError"], (cause) =>
  Effect.fail(new StorageError({ cause }))))

export const storageStatusLayer = Layer.effect(StorageStatus, Effect.gen(function*() {
  const db = yield* Database
  const read = Effect.gen(function*() {
    const status = yield* mapStorageError(db.get<{ version: string }>(sql`select sqlite_version() as version`))
    if (status === undefined) {
      return yield* new StorageError({ cause: new Error("SQLite did not return its version") })
    }
    return status
  })
  return StorageStatus.of({ read })
}))
