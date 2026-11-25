import { SqliteClient } from "@effect/sql-sqlite-bun"
import { sql } from "drizzle-orm"
import * as Drizzle from "drizzle-orm/effect-sqlite-bun"
import { migrate } from "drizzle-orm/effect-sqlite-bun/migrator"
import { Config, Context, Effect, FileSystem, Layer, Path } from "effect"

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
      yield* fs.makeDirectory(path.dirname(filename), { recursive: true })
      return SqliteClient.layer({ filename })
    }),
  )),
)

export const configuredDatabaseLayer = (root: string) => Layer.unwrap(Effect.gen(function*() {
  const path = yield* Path.Path
  const filename = yield* Config.String("SVIPPER_DB_PATH").pipe(
    Config.withDefault(path.join(root, ".data", "svipper.sqlite")),
  )
  return databaseLayer(filename, path.join(root, "drizzle"))
}))

export const readDatabaseStatus = Effect.fn("readDatabaseStatus")(function*(db: Drizzle.EffectSQLiteBunDatabase) {
  const status = yield* db.get<{ version: string }>(sql`select sqlite_version() as version`)
  if (status === undefined) {
    return yield* Effect.fail(new Error("SQLite did not return its version"))
  }
  return status
})
