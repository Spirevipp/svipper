import { Effect } from "effect"
import { resolveFeatures } from "./features"
import { readInstanceConfig } from "./instance-config"

export const configuredInstance = (root: string) => Effect.gen(function*() {
  const config = yield* readInstanceConfig(root)
  const features = yield* Effect.try(() => resolveFeatures(config.baseContents, config.localContents, process.env))
  if (features.profile !== "custom" && (config.baseContents.features || config.localContents.features)) {
    yield* Effect.logInfo("Feature profile " + features.profile + " ignores custom file entries. Environment overrides still apply.")
  }
  return { ...config, features }
})
