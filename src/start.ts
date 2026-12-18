import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Cause, Effect, Exit, FileSystem, Path, Runtime } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"

import { configuredInstance } from "./feature-config"
import { canRun } from "./features"

const exited = (name: string, child: ChildProcessSpawner.ChildProcessHandle) => child.exitCode.pipe(
  Effect.flatMap((code) => Effect.fail(new Error(`Svipper ${name} exited (code ${code}).`))),
)

const program = Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const root = path.resolve(import.meta.dir, "..")
  const { features } = yield* configuredInstance(root)
  const handoff = yield* fs.makeTempDirectoryScoped({ prefix: "svipper-start-" })
  const readyFile = path.join(handoff, "web-ready")
  const dev = Bun.argv.includes("--dev")
  const childOptions = {
    cwd: root,
    extendEnv: true,
    stdin: "ignore",
    stdout: "inherit",
    stderr: "inherit",
    forceKillAfter: "25 seconds",
  } as const

  const web = yield* spawner.spawn(ChildProcess.make(
    process.execPath,
    dev ? ["--watch", "src/server.ts", "--dev"] : ["src/server.ts"],
    // Vite handles SIGTERM itself and can exit before the web server's Effect scope closes.
    { ...childOptions, killSignal: "SIGINT", env: { SVIPPER_WEB_READY_FILE: readyFile } },
  ))

  // Only start the worker once this web process has bound its port and migrated SQLite.
  const waitForWeb = Effect.gen(function*() {
    while (!(yield* fs.exists(readyFile))) yield* Effect.sleep("50 millis")
  }).pipe(Effect.timeout("30 seconds"))
  yield* Effect.raceFirst(waitForWeb, exited("web server", web))

  if (canRun(features.modes, "improve")) yield* spawner.spawn(ChildProcess.make(process.execPath, ["src/improve-worker.ts"], childOptions)).pipe(
    Effect.flatMap((worker) => exited("Improve worker", worker)),
    Effect.catch((error) => Effect.logError("Restart Svipper to start the Improve worker again.", error)),
    // Interrupt the worker monitor before its scope sends the shutdown signal to the child.
    Effect.scoped,
    Effect.forkScoped,
  )
  yield* exited("web server", web)
}).pipe(Effect.scoped, Effect.provide(BunServices.layer))

BunRuntime.runMain(program, {
  teardown: (exit, onExit) => {
    if (Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)) return onExit(0)
    Runtime.defaultTeardown(exit, onExit)
  },
})
