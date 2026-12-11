import { Context, Effect, FileSystem, Layer, Path, Semaphore } from "effect"
import { isAbsolute, parse, sep } from "node:path"

import { ProjectError, type ProjectEdit, type ProjectFolder, type ProjectSettings, type ProjectTarget } from "./api"
import { readInstanceConfig } from "./instance-config"

export const projectDirectory = (directory: string) => Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem
  const resolved = yield* fs.realPath(directory)
  const info = yield* fs.stat(resolved)
  return info.type === "Directory" ? resolved : null
}).pipe(Effect.catch(() => Effect.succeed(null)))

// OpenCode's permission patterns treat * and ? as wildcards.
export const projectPermissionResource = (directory: string) => {
  const normalized = directory.split(sep).join("/")
  return !isAbsolute(directory) || directory === parse(directory).root || /[*?\\]/u.test(normalized)
    ? null : `${normalized}/*`
}

export type ResolveProject = (name?: string) => Effect.Effect<ProjectTarget, ProjectError>

export class Projects extends Context.Service<Projects, {
  readonly read: Effect.Effect<ProjectSettings, ProjectError>
  readonly save: (edit: ProjectEdit) => Effect.Effect<ProjectSettings, ProjectError>
  readonly resolve: ResolveProject
  readonly resolveIdeas: (name?: string) => Effect.Effect<{ project: ProjectTarget; ideasDirectory: string }, ProjectError>
}>()("svipper/Projects") {}

export const projectsLayer = (sourceDir: string) => Layer.effect(Projects, Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const context = yield* Effect.context<FileSystem.FileSystem | Path.Path>()
  const lock = yield* Semaphore.make(1)
  const config = readInstanceConfig(sourceDir).pipe(
    Effect.provide(context),
    Effect.mapError(() => new ProjectError({ message: "Could not read the Svipper config files or environment settings." })),
  )
  const projectEntries = (instance: Effect.Success<typeof config>) => {
    const entries = new Map<string, Pick<ProjectFolder, "path" | "source">>()
    for (const [source, projects] of [
      ["config", instance.baseProjects], ["local", instance.localProjects], ["environment", instance.environmentProjects],
    ] as const) {
      for (const [name, folder] of Object.entries(projects)) entries.set(name, { path: folder, source })
    }
    return entries
  }
  const settings = (instance: Effect.Success<typeof config>) => Effect.gen(function*() {
    const projects = yield* Effect.forEach(projectEntries(instance), ([name, entry]) => Effect.gen(function*() {
      const directory = path.resolve(instance.configDir, entry.path)
      const resolved = yield* projectDirectory(directory)
      return { name, ...entry, directory: resolved ?? directory, available: resolved !== null }
    }), { concurrency: 8 })
    return { sourceDir, configFile: instance.configFile, overrideFile: instance.overrideFile, projects }
  }).pipe(Effect.provide(context))
  const read = config.pipe(Effect.flatMap(settings))

  const resolveProject = (instance: Effect.Success<typeof config>, name: string | undefined, selectionMessage: string) => Effect.gen(function*() {
    const projects = projectEntries(instance)
    const implicitSource = name === undefined && projects.size === 0
    const selected = name ?? (projects.size === 1 ? projects.keys().next().value : undefined)
    if (!implicitSource && selected === undefined) {
      return yield* new ProjectError({ message: selectionMessage })
    }
    const entry = selected === undefined ? undefined : projects.get(selected)
    if (!implicitSource && entry === undefined) {
      return yield* new ProjectError({ message: "The selected project is no longer configured." })
    }
    const directory = yield* projectDirectory(entry === undefined ? sourceDir : path.resolve(instance.configDir, entry.path))
    const label = selected ?? "Svipper"
    if (directory === null) return yield* new ProjectError({ message: `The project folder for “${label}” is unavailable.` })
    return { name: label, directory }
  }).pipe(Effect.provide(context))

  return Projects.of({
    read,
    resolve: (name) => config.pipe(Effect.flatMap((instance) => resolveProject(instance, name, "Choose the project folder for this task."))),
    resolveIdeas: (name) => Effect.gen(function*() {
      const instance = yield* config
      const project = yield* resolveProject(instance, name, "Choose the project folder for Ideas.")
      const ideasDirectory = path.resolve(project.directory, instance.ideasDir)
      const relative = path.relative(project.directory, ideasDirectory)
      if ((path.isAbsolute(instance.ideasDir) || relative === ".." || relative.startsWith(`..${path.sep}`))
          && projectEntries(instance).size > 1) {
        const { projects } = yield* settings(instance)
        const duplicate = projects.find(({ directory }) =>
          directory !== project.directory && path.resolve(directory, instance.ideasDir) === ideasDirectory)
        if (duplicate !== undefined) {
          return yield* new ProjectError({ message: `“${project.name}” and “${duplicate.name}” resolve to the same Ideas folder. Set ideasDir or SVIPPER_IDEAS_DIR to a path inside each project.` })
        }
      }
      return { project, ideasDirectory }
    }),
    save: ({ name, path: folder, createOnly }) => lock.withPermit(Effect.gen(function*() {
      const instance = yield* config
      if (createOnly && projectEntries(instance).has(name)) {
        return yield* new ProjectError({ message: `A project named “${name}” already exists. Choose another name.` })
      }
      if (Object.hasOwn(instance.environmentProjects, name)) {
        return yield* new ProjectError({ message: "Change this project in SVIPPER_PROJECTS." })
      }
      const projects = new Map(Object.entries(instance.localProjects))
      if (folder === null) projects.delete(name)
      else {
        if ((yield* projectDirectory(path.resolve(instance.configDir, folder))) === null) {
          return yield* new ProjectError({ message: "Choose an existing project directory." })
        }
        projects.set(name, folder)
      }
      const contents = { ...instance.localContents, projects: Object.fromEntries(projects) }
      const dir = yield* fs.makeTempDirectoryScoped({ directory: instance.configDir, prefix: ".svipper-config-" })
      const draft = path.join(dir, "override.json")
      yield* fs.writeFileString(draft, JSON.stringify(contents, null, 2) + "\n", { mode: 0o600 })
      yield* fs.rename(draft, instance.overrideFile)
      return yield* read
    }).pipe(
      Effect.scoped,
      Effect.provide(context),
      Effect.catchTag("PlatformError", () => new ProjectError({ message: "Could not write svipper-override.json." })),
    )),
  })
}))
