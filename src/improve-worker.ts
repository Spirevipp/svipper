import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Effect, Layer, Path } from "effect"
import { SecureRandom } from "effect/crypto"

import { CompletionNotification, notifyCompletion } from "./completion-notification"
import { configuredDatabaseLayer } from "./db"
import { improvementStoreLayer } from "./improvements"
import { configuredInstance } from "./feature-config"
import { canRun } from "./features"
import { openCodeDefaultsStoreLayer } from "./opencode-defaults"
import { openCodeHostLayer } from "./opencode-host"
import { providerSettingsStoreLayer } from "./provider-settings"
import { improvementRunnerLayer } from "./run-improvement"
import { runMetadataWorker } from "./run-metadata"
import { tokenUsageStoreLayer } from "./token-usage"
import { runWorker } from "./worker"

const program = Effect.gen(function*() {
  const path = yield* Path.Path
  const root = path.resolve(import.meta.dir, "..")
  const { stateDir, features } = yield* configuredInstance(root)
  if (!canRun(features.modes, "improve")) return
  const stores = Layer.mergeAll(improvementStoreLayer, openCodeDefaultsStoreLayer, providerSettingsStoreLayer, tokenUsageStoreLayer)
    .pipe(
      Layer.provideMerge(configuredDatabaseLayer(root, stateDir)),
      Layer.provide(Layer.succeed(CompletionNotification, notifyCompletion)),
      Layer.provide(SecureRandom.layerWebCrypto),
    )
  const args = Bun.argv.slice(2)
  const host = openCodeHostLayer(stateDir).pipe(Layer.provide(stores))
  const worker = improvementRunnerLayer(root).pipe(
    Layer.provideMerge(host),
    Layer.provideMerge(stores),
  )
  yield* Effect.gen(function*() {
    if (args.length === 0) yield* Effect.forkScoped(runMetadataWorker(root, "improve"))
    yield* runWorker(args, root)
  }).pipe(Effect.scoped, Effect.provide(worker))
}).pipe(Effect.provide(BunServices.layer))

BunRuntime.runMain(program)
