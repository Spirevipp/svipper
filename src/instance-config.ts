import { Config, Effect, FileSystem, Option, Path, Schema } from "effect"
import { isIPv4 } from "node:net"

import { ProjectName, ProjectPath } from "./api"
import { defaultIdeasDir } from "./ideas-contract"

const ProjectPaths = Schema.Record(ProjectName, ProjectPath)
const decodeConfig = Schema.decodeUnknownEffect(Schema.Struct({
  bindInterface: Schema.optionalKey(Schema.Union([Schema.String, Schema.NonEmptyArray(Schema.String)])),
  stateDir: Schema.optionalKey(ProjectPath), ideasDir: Schema.optionalKey(ProjectPath), projects: Schema.optionalKey(ProjectPaths),
}))
const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)))
const baseConfigName = "svipper.json"
const overrideConfigName = "svipper-override.json"

export const readInstanceConfig = (sourceDir: string) => Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const configPath = yield* Config.option(Config.schema(ProjectPath, "SVIPPER_CONFIG_PATH"))
  const stateOverride = yield* Config.option(Config.schema(ProjectPath, "SVIPPER_STATE_DIR"))
  const ideasOverride = yield* Config.option(Config.schema(ProjectPath, "SVIPPER_IDEAS_DIR"))
  const projectOverrides = yield* Config.option(Config.schema(Schema.fromJsonString(ProjectPaths), "SVIPPER_PROJECTS"))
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
    if (optional && !(yield* fs.exists(file))) return undefined
    return yield* fs.readFileString(file).pipe(
      Effect.flatMap(decodeJson),
      Effect.flatMap((raw) => decodeConfig(raw).pipe(Effect.map((config) => ({ raw, config })))),
      Effect.mapError((cause) => new Error(`Could not load Svipper config at ${file}`, { cause })),
    )
  })
  const base = baseFile === overrideFile ? undefined : yield* read(baseFile, isDirectory)
  const local = yield* read(overrideFile, baseFile !== overrideFile)
  // Only a machine-local override may enable password-free access.
  const bind = local?.config.bindInterface ?? "127.0.0.1"
  const bindInterfaces = [...new Set(typeof bind === "string" ? [bind] : bind)]
  if (!bindInterfaces.every(isIPv4)) {
    return yield* Effect.fail(new Error(`Expected IPv4 addresses for bindInterface in ${overrideFile}.`))
  }
  if (bindInterfaces.length > 1 && bindInterfaces.includes("0.0.0.0")) {
    return yield* Effect.fail(new Error(`Use 0.0.0.0 alone for bindInterface in ${overrideFile}.`))
  }
  const stateDir = Option.getOrUndefined(stateOverride) ?? local?.config.stateDir ?? base?.config.stateDir
  return {
    configDir, configFile: baseFile, overrideFile,
    stateDir: stateDir === undefined ? path.join(sourceDir, ".svipper") : path.resolve(configDir, stateDir),
    ideasDir: Option.getOrUndefined(ideasOverride) ?? local?.config.ideasDir ?? base?.config.ideasDir ?? defaultIdeasDir,
    baseContents: base?.raw ?? {},
    baseProjects: base?.config.projects ?? {},
    localProjects: local?.config.projects ?? {},
    environmentProjects: Option.getOrElse(projectOverrides, () => ({})),
    bindInterfaces,
    localContents: local?.raw ?? {},
  }
})
