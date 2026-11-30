import { BunServices } from "@effect/platform-bun"
import { expect, test } from "bun:test"
import { ConfigProvider, Effect, FileSystem, Path } from "effect"

import { readInstanceConfig } from "./instance-config"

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

    expect(yield* read()).toEqual({ stateDir: path.join(root, ".svipper") })
    expect(yield* read({ SVIPPER_CONFIG_PATH: "config" })).toEqual({ stateDir: path.join(root, ".svipper") })

    yield* fs.writeFileString(path.join(root, "svipper.json"), '{"stateDir":"base-state"}')
    expect(yield* read()).toEqual({ stateDir: path.join(root, "base-state") })
    yield* fs.writeFileString(path.join(root, "svipper-override.json"), '{"stateDir":"local-state"}')
    expect(yield* read()).toEqual({ stateDir: path.join(root, "local-state") })

    yield* fs.writeFileString(path.join(configDir, "svipper.json"), '{"stateDir":"directory-state"}')
    yield* fs.writeFileString(path.join(configDir, "custom.json"), '{"stateDir":"file-state"}')
    expect(yield* read({ SVIPPER_CONFIG_PATH: "config" })).toEqual({ stateDir: path.join(configDir, "directory-state") })
    expect(yield* read({ SVIPPER_CONFIG_PATH: "config/custom.json" })).toEqual({ stateDir: path.join(configDir, "file-state") })

    yield* fs.writeFileString(path.join(configDir, "svipper-override.json"), '{"stateDir":"override-state"}')
    expect(yield* read({ SVIPPER_CONFIG_PATH: "config/custom.json" })).toEqual({ stateDir: path.join(configDir, "override-state") })
    expect(yield* read({ SVIPPER_CONFIG_PATH: "config/custom.json", SVIPPER_STATE_DIR: "../env-state" }))
      .toEqual({ stateDir: path.join(root, "env-state") })
    expect(yield* read({ SVIPPER_STATE_DIR: configDir })).toEqual({ stateDir: configDir })

    const missing = yield* Effect.flip(read({ SVIPPER_CONFIG_PATH: "missing.json" }))
    expect(String(missing)).toContain("Could not open SVIPPER_CONFIG_PATH")
    yield* fs.writeFileString(path.join(configDir, "custom.json"), '{"stateDir":42}')
    const invalid = yield* Effect.flip(read({ SVIPPER_CONFIG_PATH: "config/custom.json" }))
    expect(String(invalid)).toContain("Could not load Svipper config at")
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer)))
})
