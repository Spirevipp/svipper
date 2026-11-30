import type { EffectSQLiteBunDatabase } from "drizzle-orm/effect-sqlite-bun"
import { Effect } from "effect"

import { defaultExecutionSettings, type ExecutionSettings } from "./api"
import { executionSettings } from "./schema"

export const readExecutionSettings = (db: EffectSQLiteBunDatabase) => db.select({
  parallelLimit: executionSettings.parallelLimit, overrideIgnoresLimit: executionSettings.overrideIgnoresLimit,
}).from(executionSettings).get().pipe(Effect.map((settings) => settings ?? defaultExecutionSettings))

export const saveExecutionSettings = (db: EffectSQLiteBunDatabase, settings: ExecutionSettings) =>
  db.insert(executionSettings).values({ singleton: 1, ...settings }).onConflictDoUpdate({
    target: executionSettings.singleton, set: settings,
  }).pipe(Effect.as(settings))
