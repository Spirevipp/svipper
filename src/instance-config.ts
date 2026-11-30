import { Config, Effect, FileSystem, Option, Path, Schema } from "effect"

const NonEmptyPath = Schema.String.check(Schema.isPattern(/\S/u))
const ConfigFile = Schema.fromJsonString(Schema.Struct({ stateDir: Schema.optionalKey(NonEmptyPath) }))
const decodeConfig = Schema.decodeUnknownEffect(ConfigFile)
const baseConfigName = "svipper.json"
const overrideConfigName = "svipper-override.json"

export const readInstanceConfig = (sourceDir: string) => Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const configPath = yield* Config.option(Config.schema(NonEmptyPath, "SVIPPER_CONFIG_PATH"))
  const stateOverride = yield* Config.option(Config.schema(NonEmptyPath, "SVIPPER_STATE_DIR"))
  const location = Option.match(configPath, {
    onNone: () => sourceDir,
    onSome: (value) => path.resolve(sourceDir, value),
  })
  const isDirectory = Option.isNone(configPath) || (yield* fs.stat(location).pipe(
    Effect.mapError((cause) => new Error(`Could not open SVIPPER_CONFIG_PATH at ${location}`, { cause })),
  )).type === "Directory"
  const configDir = isDirectory ? location : path.dirname(location)
  const baseFile = isDirectory ? path.join(location, baseConfigName) : location
  const overrideFile = path.join(configDir, overrideConfigName)
  const read = (file: string, optional: boolean) => Effect.gen(function*() {
    if (optional && !(yield* fs.exists(file))) return {}
    return yield* fs.readFileString(file).pipe(
      Effect.flatMap(decodeConfig),
      Effect.mapError((cause) => new Error(`Could not load Svipper config at ${file}`, { cause })),
    )
  })
  const base = yield* read(baseFile, isDirectory)
  const local = baseFile === overrideFile ? {} : yield* read(overrideFile, true)
  const stateDir = Option.getOrUndefined(stateOverride) ?? local.stateDir ?? base.stateDir
  return { stateDir: stateDir === undefined ? path.join(sourceDir, ".svipper") : path.resolve(configDir, stateDir) }
})
