import { BunServices } from "@effect/platform-bun"
import { expect, test } from "bun:test"
import { ConfigProvider, Effect, FileSystem, Path } from "effect"

import { readInstanceConfig } from "./instance-config"
import { projectPermissionResource, Projects, projectsLayer } from "./projects"

test("state paths follow the config directory and environment override precedence", async () => {
  await Effect.runPromise(Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "svipper-config-test-" })
    const configDir = path.join(root, "config")
    yield* fs.makeDirectory(configDir)
    const read = (env: Record<string, string> = {}) => readInstanceConfig(root).pipe(
      Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env })),
    )

    expect((yield* read()).stateDir).toBe(path.join(root, ".svipper"))
    expect((yield* read({ SVIPPER_CONFIG_PATH: "config" })).stateDir).toBe(path.join(root, ".svipper"))

    yield* fs.writeFileString(path.join(root, "svipper.json"), '{"stateDir":"base-state"}')
    expect((yield* read()).stateDir).toBe(path.join(root, "base-state"))
    yield* fs.writeFileString(path.join(root, "svipper-override.json"), '{"stateDir":"local-state"}')
    expect((yield* read()).stateDir).toBe(path.join(root, "local-state"))

    yield* fs.writeFileString(path.join(configDir, "svipper.json"), '{"stateDir":"directory-state"}')
    yield* fs.writeFileString(path.join(configDir, "custom.json"), '{"stateDir":"file-state"}')
    expect((yield* read({ SVIPPER_CONFIG_PATH: "config" })).stateDir).toBe(path.join(configDir, "directory-state"))
    expect((yield* read({ SVIPPER_CONFIG_PATH: "config/custom.json" })).stateDir).toBe(path.join(configDir, "file-state"))

    yield* fs.writeFileString(path.join(configDir, "svipper-override.json"), '{"stateDir":"override-state"}')
    expect((yield* read({ SVIPPER_CONFIG_PATH: "config/custom.json" })).stateDir).toBe(path.join(configDir, "override-state"))
    expect((yield* read({ SVIPPER_CONFIG_PATH: "config/custom.json", SVIPPER_STATE_DIR: "../env-state" })).stateDir)
      .toBe(path.join(root, "env-state"))
    expect((yield* read({ SVIPPER_STATE_DIR: configDir })).stateDir).toBe(configDir)

    const missing = yield* Effect.flip(read({ SVIPPER_CONFIG_PATH: "missing.json" }))
    expect(String(missing)).toContain("Could not open SVIPPER_CONFIG_PATH")
    yield* fs.writeFileString(path.join(configDir, "custom.json"), '{"stateDir":42}')
    const invalid = yield* Effect.flip(read({ SVIPPER_CONFIG_PATH: "config/custom.json" }))
    expect(String(invalid)).toContain("Could not load Svipper config at")
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer)))
})

test("named projects merge per key and UI saves preserve unrelated override settings", async () => {
  await Effect.runPromise(Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "svipper-projects-test-" })
    const folders = ["product", "hardware", "personal"]
    for (const folder of folders) yield* fs.makeDirectory(path.join(root, folder))
    const config = path.join(root, "svipper.json")
    const override = path.join(root, "svipper-override.json")
    const base = '{"projects":{"Product":"product","Hardware":"hardware","Missing":"missing"}}'
    yield* fs.writeFileString(config, base)
    yield* fs.writeFileString(override, '{"stateDir":"state","custom":{"keep":true},"projects":{"Product":"personal"}}')
    const run = Effect.gen(function*() {
      const projects = yield* Projects
      const { projects: entries } = yield* projects.read
      expect(entries.map(({ name, path, source, available }) => [name, path, source, available])).toEqual([
        ["Product", "personal", "local", true],
        ["Hardware", "personal", "environment", true],
        ["Missing", "missing", "config", false],
      ])
      expect((yield* Effect.flip(projects.resolve())).message).toContain("Choose the project folder")
      expect((yield* Effect.flip(projects.resolve("Missing"))).message).toContain("is unavailable")
      expect((yield* Effect.flip(projects.save({ name: "Hardware", path: null }))).message).toContain("SVIPPER_PROJECTS")
      expect((yield* projects.resolve("Product")).directory).toBe(yield* fs.realPath(path.join(root, "personal")))
      expect(projectPermissionResource(path.join(root, "personal"))).toBe(`${path.join(root, "personal").split(path.sep).join("/")}/*`)
      expect(projectPermissionResource(path.join(root, "wide*"))).toBeNull()
      expect(projectPermissionResource(path.parse(root).root)).toBeNull()
      yield* projects.save({ name: "Tools", path: "hardware" })
      yield* projects.save({ name: "Product", path: null })
      expect((yield* projects.resolve("Product")).directory).toBe(yield* fs.realPath(path.join(root, "product")))
      expect(JSON.parse(yield* fs.readFileString(override))).toEqual({
        stateDir: "state", custom: { keep: true }, projects: { Tools: "hardware" },
      })
      expect(yield* fs.readFileString(config)).toBe(base)
    })
    yield* run.pipe(
      Effect.provide(projectsLayer(root)),
      Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env: { SVIPPER_PROJECTS: '{"Hardware":"personal"}' } })),
    )
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer)))
})
