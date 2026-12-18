import { BunHttpServer, BunRuntime, BunServices } from "@effect/platform-bun"
import { Config, Context, Effect, FileSystem, Layer, Option, Path } from "effect"
import { SecureRandom } from "effect/crypto"
import { HttpRouter, HttpServer, HttpServerResponse, HttpStaticServer } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"

import { featureGuard, featureRoute } from "./feature-http"
import { agentQueueFor } from "./agent-queue"
import { Api } from "./api"
import { chatTurnStoreLayer } from "./chat-turn-store"
import { chatUsageLayer } from "./chat-usage"
import { CompletionNotification, notifyCompletion } from "./completion-notification"
import { configuredDatabaseLayer, storageStatusLayer } from "./db"
import { DevelopmentServer } from "./development-server"
import { httpHandlers, ideaHandlers } from "./http-handlers"
import { improvementStoreLayer } from "./improvements"
import { configuredInstance } from "./feature-config"
import { canRun } from "./features"
import { listenOnInterface, listenerUrls } from "./lan-server"
import { openCodeDefaultsStoreLayer } from "./opencode-defaults"
import { disabledOpenCode, openCodeHostLayer } from "./opencode-host"
import { openCodeSettingsLayer } from "./opencode-settings"
import { providerSettingsStoreLayer } from "./provider-settings"
import { projectsLayer } from "./projects"
import { runChatWorker } from "./run-chat"
import { runMetadataWorker } from "./run-metadata"
import { taskStoreFor } from "./task-store"
import { tokenUsageStoreLayer } from "./token-usage"

const hostname = "127.0.0.1"
const development = Bun.argv.includes("--dev")

const program = Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const root = path.resolve(import.meta.dir, "..")
  const { stateDir, bindInterfaces, features } = yield* configuredInstance(root)
  const shared = bindInterfaces.length > 1 || bindInterfaces[0] !== hostname
  const dist = path.join(root, "dist")
  const port = yield* Config.Port("PORT").pipe(Config.withDefault(development ? 5173 : 3000))

  if (!development && !(yield* fs.exists(path.join(dist, "index.html")))) {
    return yield* Effect.fail(new Error("Missing dist/index.html. Run bun run build before bun run start."))
  }

  const stores = Layer.mergeAll(
    storageStatusLayer, taskStoreFor(features.modes.agents === true), agentQueueFor(features.modes.improve === true),
    improvementStoreLayer, openCodeDefaultsStoreLayer, providerSettingsStoreLayer,
    chatTurnStoreLayer, tokenUsageStoreLayer,
  )
    .pipe(
      Layer.provideMerge(configuredDatabaseLayer(root, stateDir)),
      Layer.provide(Layer.succeed(CompletionNotification, notifyCompletion)),
      Layer.provide(SecureRandom.layerWebCrypto),
    )
  const openCode = features.modes.agents ? openCodeHostLayer(stateDir, true).pipe(Layer.provide(stores)) : disabledOpenCode
  const settings = openCodeSettingsLayer(root).pipe(Layer.provide(openCode))
  const chatUsage = chatUsageLayer(root).pipe(Layer.provide([stores, openCode]))
  const chats = !canRun(features.modes, "tasks") ? Layer.empty : Layer.effectDiscard(Effect.all([
    Effect.forkScoped(runChatWorker(root, stateDir)), Effect.forkScoped(runMetadataWorker(root, "tasks")),
  ])).pipe(Layer.provide([stores, openCode]))
  const api = HttpApiBuilder.layer(Api, { openapiPath: "/api/openapi.json" }).pipe(
    Layer.provide(featureGuard(features.modes)),
    Layer.provide([httpHandlers, ideaHandlers(stateDir)]),
    Layer.provide([stores, settings, chatUsage, chats, projectsLayer(root)]),
  )
  const appRoutes = Layer.mergeAll(api, featureRoute(features))
  const routes = development ? appRoutes : Layer.mergeAll(
    appRoutes,
    HttpRouter.add("GET", "/api", HttpServerResponse.empty({ status: 404 })),
    HttpRouter.add("GET", "/api/*", HttpServerResponse.empty({ status: 404 })),
    HttpStaticServer.layer({ root: dist, spa: true }),
  )
  const server = HttpRouter.serve(routes, { disableListenLog: development || shared }).pipe(
    Layer.provideMerge(BunHttpServer.layer({
      hostname,
      port: development || shared ? 0 : port,
      idleTimeout: 10,
    })),
  )
  const services = yield* Layer.build(server)

  const { address } = Context.get(services, HttpServer.HttpServer)
  if (!("port" in address)) return yield* Effect.die(new Error("Expected a TCP listener."))
  const frontend = development ? yield* Effect.gen(function*() {
    const vite = yield* DevelopmentServer
    return yield* vite.start({ root, hostname, port: shared ? 0 : port, apiUrl: HttpServer.formatAddress(address) })
  }) : undefined

  if (shared) {
    for (const ip of bindInterfaces) {
      yield* Effect.acquireRelease(
        Effect.tryPromise(() => listenOnInterface(ip, port, address.port, frontend)),
        listener => Effect.sync(() => { listener.close() }),
      )
    }
    yield* Effect.logWarning(`HTTP without authentication on ${bindInterfaces.join(", ")}\n${listenerUrls(bindInterfaces, port).join("\n")}`)
  }

  const readyFile = yield* Config.option(Config.String("SVIPPER_WEB_READY_FILE"))
  if (Option.isSome(readyFile)) yield* fs.writeFileString(readyFile.value, "ready")

  yield* Effect.never
}).pipe(Effect.scoped, Effect.provide(BunServices.layer))

BunRuntime.runMain(program.pipe(Effect.provide(DevelopmentServer.layer)))
