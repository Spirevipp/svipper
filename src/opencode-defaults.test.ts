import { BunServices } from "@effect/platform-bun"
import { expect, test } from "bun:test"
import { Effect, Layer } from "effect"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { databaseLayer } from "./db"
import { openCodeDefaultsStoreLayer } from "./opencode-defaults"
import { hasOpenCodeModel } from "./opencode-host"
import { OpenCodeDefaultsStore } from "./services"

test("Improve model and reasoning defaults survive reopening SQLite and can be reset", async () => {
  const folder = await mkdtemp(join(tmpdir(), "svipper-settings-test-"))
  try {
    const filename = join(folder, "settings.sqlite")
    const migrations = join(import.meta.dir, "..", "drizzle")
    const run = <A, E>(program: Effect.Effect<A, E, OpenCodeDefaultsStore>) => Effect.runPromise(program.pipe(
      Effect.provide(openCodeDefaultsStoreLayer.pipe(Layer.provide(databaseLayer(filename, migrations)))),
      Effect.provide(BunServices.layer),
    ))
    const defaults = { model: { providerID: "provider", id: "coder", variant: "high" } }
    expect(await run(OpenCodeDefaultsStore.use((store) => store.read))).toEqual({ model: null })
    await run(OpenCodeDefaultsStore.use((store) => store.write(defaults)))
    expect(await run(OpenCodeDefaultsStore.use((store) => store.read))).toEqual(defaults)
    await run(OpenCodeDefaultsStore.use((store) => store.write({ model: null })))
    expect(await run(OpenCodeDefaultsStore.use((store) => store.read))).toEqual({ model: null })
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

test("OpenCode selections must match the provider, enabled model, and supported variant", () => {
  const model = { providerID: "provider", id: "coder", enabled: true, variants: ["high"] }
  const selection = { providerID: "provider", id: "coder", variant: "high" }
  expect(hasOpenCodeModel([model], selection)).toBe(true)
  expect(hasOpenCodeModel([model], { ...selection, variant: null })).toBe(true)
  expect(hasOpenCodeModel([model], { ...selection, variant: "unknown" })).toBe(false)
  expect(hasOpenCodeModel([model], { ...selection, providerID: "other" })).toBe(false)
  expect(hasOpenCodeModel([{ ...model, enabled: false }], selection)).toBe(false)
})
