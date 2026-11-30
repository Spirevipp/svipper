import { BunServices } from "@effect/platform-bun"
import { expect, test } from "bun:test"
import { Effect, Layer } from "effect"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import type { PipelineModels } from "./api"
import { databaseLayer } from "./db"
import { openCodeDefaultsStoreLayer } from "./opencode-defaults"
import { hasOpenCodeModel } from "./opencode-host"
import { OpenCodeDefaultsStore } from "./services"

test("model defaults and independent pipeline selections survive reopening SQLite and can be reset", async () => {
  const folder = await mkdtemp(join(tmpdir(), "svipper-settings-test-"))
  try {
    const filename = join(folder, "settings.sqlite")
    const migrations = join(import.meta.dir, "..", "drizzle")
    const run = <A, E>(program: Effect.Effect<A, E, OpenCodeDefaultsStore>) => Effect.runPromise(program.pipe(
      Effect.provide(openCodeDefaultsStoreLayer.pipe(Layer.provide(databaseLayer(filename, migrations)))),
      Effect.provide(BunServices.layer),
    ))
    const defaults = { model: { providerID: "provider", id: "coder", variant: "high" } }
    const pipeline = [
      { job: "chat_title", model: { providerID: "fast", id: "shared-id", variant: "low" } },
      { job: "task_summary", model: { providerID: "other", id: "shared-id", variant: "high" } },
    ] as const satisfies PipelineModels
    expect(await run(OpenCodeDefaultsStore.use((store) => store.read))).toEqual({ model: null })
    expect(await run(OpenCodeDefaultsStore.use((store) => store.pipelineModels))).toEqual([])
    await run(OpenCodeDefaultsStore.use((store) => store.write(defaults)))
    await run(OpenCodeDefaultsStore.use((store) => store.writePipelineModels(pipeline)))
    expect(await run(OpenCodeDefaultsStore.use((store) => store.pipelineModels))).toEqual(pipeline)
    const updatedSummary = { job: "task_summary", model: { providerID: "other", id: "shared-id", variant: null } } as const
    await run(OpenCodeDefaultsStore.use((store) => store.writePipelineModels([updatedSummary])))
    expect(await run(OpenCodeDefaultsStore.use((store) => store.pipelineModels))).toEqual([pipeline[0], updatedSummary])
    await run(OpenCodeDefaultsStore.use((store) => store.writePipelineModels([{ job: "chat_title", model: null }])))
    expect(await run(OpenCodeDefaultsStore.use((store) => store.pipelineModels))).toEqual([updatedSummary])
    expect(await run(OpenCodeDefaultsStore.use((store) => store.read))).toEqual(defaults)
    const chatModel = { providerID: "chat", id: "conversational", variant: "low" }
    const improveModel = { providerID: "improve", id: "editing", variant: "high" }
    const pipelineModel = { providerID: "pipeline", id: "background", variant: null }
    await run(OpenCodeDefaultsStore.use((store) => store.writeModelSettings({
      defaults: { chatModel, improveModel, pipelineModel }, pipelineModels: [{ job: "chat_title", model: pipeline[0].model }],
    })))
    expect(await run(OpenCodeDefaultsStore.use((store) => store.modelSettings))).toEqual({
      defaults: { ...defaults, chatModel, improveModel, pipelineModel }, pipelineModels: [pipeline[0], updatedSummary],
    })
    await run(OpenCodeDefaultsStore.use((store) => store.write({ model: null })))
    expect(await run(OpenCodeDefaultsStore.use((store) => store.read))).toEqual({ model: null, chatModel, improveModel, pipelineModel })
    await run(OpenCodeDefaultsStore.use((store) => store.writeModelSettings({
      defaults: { improveModel: null }, pipelineModels: [{ job: "chat_title", model: null }],
    })))
    expect(await run(OpenCodeDefaultsStore.use((store) => store.read))).toEqual({ model: null, chatModel, pipelineModel })
    expect(await run(OpenCodeDefaultsStore.use((store) => store.pipelineModels))).toEqual([updatedSummary])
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
