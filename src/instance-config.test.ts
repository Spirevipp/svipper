import { BunServices } from "@effect/platform-bun"
import { expect, test } from "bun:test"
import { ConfigProvider, Effect, FileSystem, Path } from "effect"

import { readInstanceConfig } from "./instance-config"
import { projectPermissionResource, Projects, projectsLayer } from "./projects"

test("only local overrides select bind addresses and invalid lists fail closed", async () => {
  await Effect.runPromise(Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "svipper-bind-" })
    const read = readInstanceConfig(root).pipe(
      Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env: {} })),
    )
    const override = (settings: unknown) => fs.writeFileString(root + "/svipper-override.json", JSON.stringify(settings))
    yield* fs.writeFileString(root + "/svipper.json", '{"bindInterface":"0.0.0.0"}')
    expect((yield* read).bindInterfaces).toEqual(["127.0.0.1"])
    yield* override({ bindInterface: "0.0.0.0" })
    expect((yield* read).bindInterfaces).toEqual(["0.0.0.0"])
    yield* override({ bindInterface: ["127.0.0.1", "10.0.0.8", "10.0.0.8"] })
    expect((yield* read).bindInterfaces).toEqual(["127.0.0.1", "10.0.0.8"])
    for (const bindInterface of [[], null, "10.0.0.0/24", "999.2.3.4", ["10.0.0.1", ""], ["0.0.0.0", "127.0.0.1"]]) {
      yield* override({ bindInterface })
      expect(String(yield* Effect.flip(read))).toContain("svipper-override.json")
    }
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer)))
})

test("state and Ideas settings follow file and environment override precedence", async () => {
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
    expect((yield* read()).ideasDir).toBe("ideas")
    expect((yield* read({ SVIPPER_CONFIG_PATH: "config" })).stateDir).toBe(path.join(root, ".svipper"))

    yield* fs.writeFileString(path.join(root, "svipper.json"), '{"stateDir":"base-state","ideasDir":"docs/ideas"}')
    expect((yield* read()).stateDir).toBe(path.join(root, "base-state"))
    expect((yield* read()).ideasDir).toBe("docs/ideas")
    yield* fs.writeFileString(path.join(root, "svipper-override.json"), '{"stateDir":"local-state","ideasDir":"local-ideas"}')
    expect((yield* read()).stateDir).toBe(path.join(root, "local-state"))
    expect((yield* read()).ideasDir).toBe("local-ideas")
    expect((yield* read({ SVIPPER_IDEAS_DIR: "team/ideas" })).ideasDir).toBe("team/ideas")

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
    yield* fs.writeFileString(override, '{"stateDir":"state","ideasDir":"notes","bindInterface":["10.0.0.8","127.0.0.1"],"features":{"tasks":"readonly"},"custom":{"keep":true},"projects":{"Product":"personal"}}')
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
      yield* projects.save({ name: "Tools", path: "hardware", createOnly: true })
      expect((yield* Effect.flip(projects.save({ name: "Missing", path: "hardware", createOnly: true }))).message).toContain("already exists")
      expect((yield* Effect.flip(projects.save({ name: "Tools", path: "personal", createOnly: true }))).message).toContain("already exists")
      yield* projects.save({ name: "Product", path: null })
      expect((yield* projects.resolve("Product")).directory).toBe(yield* fs.realPath(path.join(root, "product")))
      expect(JSON.parse(yield* fs.readFileString(override))).toEqual({
        stateDir: "state", ideasDir: "notes", bindInterface: ["10.0.0.8", "127.0.0.1"], features: { tasks: "readonly" }, custom: { keep: true }, projects: { Tools: "hardware" },
      })
      expect(yield* fs.readFileString(config)).toBe(base)
    })
    yield* run.pipe(
      Effect.provide(projectsLayer(root)),
      Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env: { SVIPPER_PROJECTS: '{"Hardware":"personal"}' } })),
    )
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer)))
})

test("Ideas paths resolve from each project and keep distinct projects separate", async () => {
  await Effect.runPromise(Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "svipper-ideas-path-test-" })
    const product = path.join(root, "product")
    const hardware = path.join(root, "hardware")
    yield* fs.makeDirectory(product)
    yield* fs.makeDirectory(hardware)
    const config = path.join(root, "svipper.json")
    const outside = path.join(root, "shared-notes")
    const check = Effect.gen(function*() {
      const projects = yield* Projects
      yield* fs.writeFileString(config, JSON.stringify({ ideasDir: "docs/ideas", projects: { Product: "./product", Hardware: "./hardware" } }))
      const first = yield* projects.resolveIdeas("Product")
      const second = yield* projects.resolveIdeas("Hardware")
      expect(first.ideasDirectory).toBe(path.join(yield* fs.realPath(product), "docs", "ideas"))
      expect(second.ideasDirectory).toBe(path.join(yield* fs.realPath(hardware), "docs", "ideas"))

      yield* fs.writeFileString(config, JSON.stringify({ ideasDir: outside, projects: { Product: "./product", Hardware: "./hardware" } }))
      expect((yield* Effect.flip(projects.resolveIdeas("Product"))).message).toContain("resolve to the same Ideas folder")

      yield* fs.writeFileString(config, JSON.stringify({ ideasDir: outside, projects: { Product: "./product" } }))
      expect((yield* projects.resolveIdeas()).ideasDirectory).toBe(outside)
    })
    yield* check.pipe(
      Effect.provide(projectsLayer(root)),
      Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env: {} })),
    )
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer)))
})
