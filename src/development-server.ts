import { Context, Effect, Layer, type Cause, type Scope } from "effect"
import type { ViteDevServer } from "vite"

export class DevelopmentServer extends Context.Service<DevelopmentServer, {
  readonly start: (options: {
    readonly root: string
    readonly hostname: string
    readonly port: number
    readonly apiUrl: string
  }) => Effect.Effect<ViteDevServer, Cause.UnknownError, Scope.Scope>
}>()("svipper/DevelopmentServer") {
  static readonly layer = Layer.succeed(DevelopmentServer, DevelopmentServer.of({
    start: Effect.fn("DevelopmentServer.start")(function*({ root, hostname, port, apiUrl }) {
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
      if (port !== 0) yield* Effect.sync(() => server.printUrls())
      return server
    }),
  }))
}
