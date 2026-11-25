import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Effect, Path } from "effect"

import { configuredDatabaseLayer, Database } from "./db"
import { finishImprovement } from "./improvements"
import { readOpenCodeDefaults } from "./opencode-defaults"
import { openCodeRunner, processNextImprovement } from "./run-improvement"

const program = Effect.gen(function*() {
  const path = yield* Path.Path
  const root = path.resolve(import.meta.dir, "..")
  const args = Bun.argv.slice(2)

  yield* Effect.gen(function*() {
    const db = yield* Database
    if (args[0] === "--recover") {
      const id = Number(args[1])
      if (args.length !== 2 || !Number.isSafeInteger(id) || id < 1) {
        return yield* Effect.fail(new Error("Usage: bun run improve:worker --recover <run-id>"))
      }
      const recovered = yield* finishImprovement(
        db, id, "interrupted", "Worker stopped unexpectedly. Review the working tree for partial changes.",
      )
      if (!recovered) return yield* Effect.fail(new Error(`Improve run #${id} is not running`))
      yield* Effect.logInfo(`Marked Improve run #${id} interrupted`)
      return
    }
    if (args.length > 0) return yield* Effect.fail(new Error("Usage: bun run improve:worker"))

    yield* Effect.logInfo(`Improve worker listening for Svipper requests in ${root}`)
    yield* processNextImprovement(db, (request, recordSession) => readOpenCodeDefaults(db).pipe(
      Effect.flatMap(({ model }) => openCodeRunner(root, undefined, model ?? undefined)(request, recordSession)),
    )).pipe(
      Effect.catch((error) => Effect.logError("Could not process the Improve queue", error)),
      Effect.andThen(Effect.sleep("1 second")),
      Effect.forever,
    )
  }).pipe(Effect.provide(configuredDatabaseLayer(root)))
}).pipe(Effect.provide(BunServices.layer))

BunRuntime.runMain(program)
