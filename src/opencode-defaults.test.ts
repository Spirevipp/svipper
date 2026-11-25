import { BunServices } from "@effect/platform-bun"
import { expect, test } from "bun:test"
import { Effect } from "effect"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { Database, databaseLayer } from "./db"
import { hasOpenCodeModel, readOpenCodeDefaults, writeOpenCodeDefaults } from "./opencode-defaults"

test("Improve model and reasoning defaults survive reopening SQLite and can be reset", async () => {
  const folder = await mkdtemp(join(tmpdir(), "svipper-settings-test-"))
  try {
    const filename = join(folder, "settings.sqlite")
    const migrations = join(import.meta.dir, "..", "drizzle")
    const run = <A, E>(program: Effect.Effect<A, E, Database>) => Effect.runPromise(program.pipe(
      Effect.provide(databaseLayer(filename, migrations)),
      Effect.provide(BunServices.layer),
    ))
    const defaults = { model: { providerID: "provider", id: "coder", variant: "high" } }
    expect(await run(Effect.flatMap(Database, readOpenCodeDefaults))).toEqual({ model: null })
    await run(Effect.flatMap(Database, (db) => writeOpenCodeDefaults(db, defaults)))
    expect(await run(Effect.flatMap(Database, readOpenCodeDefaults))).toEqual(defaults)
    await run(Effect.flatMap(Database, (db) => writeOpenCodeDefaults(db, { model: null })))
    expect(await run(Effect.flatMap(Database, readOpenCodeDefaults))).toEqual({ model: null })
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

test("OpenCode selections must match the provider, enabled model, and supported variant", () => {
  const model = { providerID: "provider", id: "coder", enabled: true, variants: [{ id: "high" }] }
  const selection = { providerID: "provider", id: "coder", variant: "high" }
  expect(hasOpenCodeModel([model], selection)).toBe(true)
  expect(hasOpenCodeModel([model], { ...selection, variant: null })).toBe(true)
  expect(hasOpenCodeModel([model], { ...selection, variant: "unknown" })).toBe(false)
  expect(hasOpenCodeModel([model], { ...selection, providerID: "other" })).toBe(false)
  expect(hasOpenCodeModel([{ ...model, enabled: false }], selection)).toBe(false)
})
