import { Effect } from "effect"

import { processNextImprovement } from "./run-improvement"
import { ImprovementStore } from "./services"

export const runWorker = Effect.fn("runWorker")(function*(args: readonly string[], root: string) {
  if (args[0] === "--recover") {
    const id = Number(args[1])
    if (args.length !== 2 || !Number.isSafeInteger(id) || id < 1) {
      return yield* Effect.fail(new Error("Usage: bun run improve:worker --recover <run-id>"))
    }
    const store = yield* ImprovementStore
    const recovered = yield* store.finish(
      id, "interrupted", "Worker stopped unexpectedly. Review the working tree for partial changes.",
    )
    if (!recovered) return yield* Effect.fail(new Error(`Improve run #${id} is not running`))
    yield* Effect.logInfo(`Marked Improve run #${id} interrupted`)
    return
  }
  if (args.length > 0) return yield* Effect.fail(new Error("Usage: bun run improve:worker"))

  yield* Effect.logInfo(`Improve worker listening for Svipper requests in ${root}`)
  yield* processNextImprovement.pipe(
    Effect.catch((error) => Effect.logError("Could not process the Improve queue", error)),
    Effect.andThen(Effect.sleep("1 second")),
    Effect.forever,
  )
})
