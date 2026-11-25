import { BunHttpServer, BunRuntime, BunServices } from "@effect/platform-bun"
import type { EffectDrizzleQueryError } from "drizzle-orm/effect-core"
import { Config, Context, Effect, FileSystem, Layer, Path } from "effect"
import { HttpRouter, HttpServer, HttpServerRequest, HttpStaticServer } from "effect/http"
import { HttpApiBuilder, HttpApiError } from "effect/http-api"
import type { SqlError } from "effect/sql/SqlError"

import { claimAgentRun, completeAgentRun, enqueueAgentRun, listAgentRuns } from "./agent-queue"
import { Api } from "./api"
import { Database, configuredDatabaseLayer, readDatabaseStatus } from "./db"
import { enqueueImprovement, listImprovements } from "./improvements"
import { getTask, listTasks, saveTask } from "./task-store"

const hostname = "127.0.0.1"
const development = Bun.argv.includes("--dev")

const storageUnavailable = (message: string, error: unknown) => Effect.logError(message, error).pipe(
  Effect.andThen(Effect.fail(new HttpApiError.ServiceUnavailable({}))),
)

const handleStorage = (message: string) => <A, E>(operation: Effect.Effect<A, E | SqlError | EffectDrizzleQueryError>) =>
  operation.pipe(Effect.catchTag(["SqlError", "EffectDrizzleQueryError"], (error) => storageUnavailable(message, error)))

const StatusHandlers = HttpApiBuilder.group(Api, "system", (handlers) =>
  Effect.gen(function*() {
    const db = yield* Database
    return handlers.handle("status", () => readDatabaseStatus(db).pipe(
      Effect.tapError((error) => Effect.logError("SQLite status query failed", error)),
      Effect.mapError(() => new HttpApiError.ServiceUnavailable({})),
    ))
  }),
)

const TaskHandlers = HttpApiBuilder.group(Api, "tasks", (handlers) =>
  Effect.gen(function*() {
    const db = yield* Database
    const handleTaskStorage = handleStorage("Task storage failed")

    return handlers
      .handle("list", () => listTasks(db).pipe(handleTaskStorage))
      .handle("get", ({ params }) => getTask(db, params.id).pipe(handleTaskStorage))
      .handle("create", ({ payload }) => saveTask(db, payload).pipe(
        handleTaskStorage,
        Effect.catchTag("TaskNotFound", (error) => storageUnavailable("Task storage failed", error)),
      ))
      .handle("update", ({ params, payload }) =>
        saveTask(db, payload, { id: params.id, revision: payload.revision }).pipe(handleTaskStorage))
  }),
)

const AgentRunHandlers = HttpApiBuilder.group(Api, "agentRuns", (handlers) =>
  Effect.gen(function*() {
    const db = yield* Database
    const handleQueueStorage = handleStorage("Agent queue storage failed")

    return handlers
      .handle("list", () => listAgentRuns(db).pipe(handleQueueStorage))
      .handle("enqueue", ({ payload }) => enqueueAgentRun(db, payload.kind).pipe(handleQueueStorage))
      .handle("claim", ({ payload }) => claimAgentRun(db, payload.kind).pipe(handleQueueStorage))
      .handle("complete", ({ params }) => completeAgentRun(db, params.id).pipe(handleQueueStorage))
  }),
)

const requireLocalImproveRequest = Effect.gen(function*() {
  const { headers } = yield* HttpServerRequest.HttpServerRequest
  const { host, origin } = headers
  if (host === undefined || !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)
      || (origin !== undefined && origin !== `http://${host}`)) {
    return yield* new HttpApiError.Forbidden({})
  }
})

const ImproveHandlers = HttpApiBuilder.group(Api, "improve", (handlers) =>
  Effect.gen(function*() {
    const db = yield* Database
    const handleQueueStorage = handleStorage("Improve queue storage failed")
    return handlers
      .handle("list", () => requireLocalImproveRequest.pipe(
        Effect.andThen(listImprovements(db).pipe(handleQueueStorage)),
      ))
      .handle("enqueue", ({ payload }) => requireLocalImproveRequest.pipe(
        Effect.andThen(enqueueImprovement(db, payload).pipe(handleQueueStorage)),
      ))
  }),
)

const startVite = (root: string, port: number, apiUrl: string) =>
  Effect.gen(function*() {
    const vite = yield* Effect.tryPromise(() => import("vite"))
    const server = yield* Effect.acquireRelease(
      Effect.tryPromise(() => vite.createServer({
        root,
        server: {
          host: hostname,
          port,
          strictPort: true,
          proxy: { "^/api(?:/|$)": { target: apiUrl, changeOrigin: false } },
        },
      })),
      (server) => Effect.promise(() => server.close()),
    )
    yield* Effect.tryPromise(() => server.listen())
    yield* Effect.sync(() => server.printUrls())
  })

const program = Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = path.resolve(import.meta.dir, "..")
  const dist = path.join(root, "dist")
  const port = yield* Config.Port("PORT").pipe(Config.withDefault(development ? 5173 : 3000))

  if (!development && !(yield* fs.exists(path.join(dist, "index.html")))) {
    return yield* Effect.fail(new Error("Missing dist/index.html. Run bun run build before bun run start."))
  }

  const api = HttpApiBuilder.layer(Api, { openapiPath: "/api/openapi.json" }).pipe(
    Layer.provide(Layer.mergeAll(StatusHandlers, TaskHandlers, AgentRunHandlers, ImproveHandlers)),
    Layer.provide(configuredDatabaseLayer(root)),
  )
  const routes = development ? api : Layer.merge(api, HttpStaticServer.layer({ root: dist }))
  const server = HttpRouter.serve(routes, { disableListenLog: development }).pipe(
    Layer.provideMerge(BunHttpServer.layer({
      hostname,
      port: development ? 0 : port,
      idleTimeout: 10,
    })),
  )
  const services = yield* Layer.build(server)

  if (development) {
    const { address } = Context.get(services, HttpServer.HttpServer)
    yield* startVite(root, port, HttpServer.formatAddress(address))
  }

  yield* Effect.never
}).pipe(Effect.scoped, Effect.provide(BunServices.layer))

BunRuntime.runMain(program)
