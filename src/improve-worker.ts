import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Effect, Layer, Path } from "effect"
import { SecureRandom } from "effect/crypto"

import { configuredDatabaseLayer } from "./db"
import { improvementStoreLayer } from "./improvements"
import { openCodeDefaultsStoreLayer } from "./opencode-defaults"
import { openCodeHostLayer } from "./opencode-host"
import { providerSettingsStoreLayer } from "./provider-settings"
import { improvementRunnerLayer } from "./run-improvement"
import { runWorker } from "./worker"

const program = Effect.gen(function*() {
  const path = yield* Path.Path
  const root = path.resolve(import.meta.dir, "..")
  const stores = Layer.mergeAll(improvementStoreLayer, openCodeDefaultsStoreLayer, providerSettingsStoreLayer)
    .pipe(Layer.provide(configuredDatabaseLayer(root)), Layer.provide(SecureRandom.layerWebCrypto))
  const worker = improvementRunnerLayer(root).pipe(
    Layer.provide(openCodeHostLayer(root)),
    Layer.provideMerge(stores),
  )
  yield* runWorker(Bun.argv.slice(2), root).pipe(Effect.provide(worker))
}).pipe(Effect.provide(BunServices.layer))

BunRuntime.runMain(program)
