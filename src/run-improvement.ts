import { Cause, Deferred, Effect, Exit, Fiber, Layer, Stream } from "effect"

import { hasOpenCodeModel, OpenCodeHost } from "./opencode-host"
import { ImprovementRunner, ImprovementStore, OpenCodeDefaultsStore, OpenCodeError, type RunResult } from "./services"

const interrupted: RunResult = {
  outcome: "interrupted",
  detail: "The worker stopped. Check the working tree before sending the request again.",
}

export const improvementRunnerLayer = (root: string) => Layer.effect(ImprovementRunner, Effect.gen(function*() {
  const openCode = yield* OpenCodeHost
  const defaults = yield* OpenCodeDefaultsStore
  return ImprovementRunner.of({
    run: (request, recordSession) => Effect.gen(function*() {
      const { model } = yield* defaults.read
      const client = yield* openCode.open(root)
      if (model !== null) {
        yield* client.ready
        if (!hasOpenCodeModel(yield* client.models, model)) {
          return {
            outcome: "failed",
            detail: "The saved OpenCode model or reasoning level is unavailable. Update the Improve defaults in Settings.",
          } satisfies RunResult
        }
      }
      const session = yield* client.createSession({
        title: `Svipper Improve #${request.id}`,
        model: model ?? undefined,
      })
      const stopSession = session.interrupt.pipe(Effect.andThen(session.wait))

      return yield* Effect.gen(function*() {
        yield* recordSession(session.id)
        const connected = yield* Deferred.make<void>()
        const subscription = yield* session.subscribe
        return yield* Effect.gen(function*() {
          const events = subscription.events.pipe(
            Stream.tap((event) => event === "connected" ? Deferred.succeed(connected, undefined) : Effect.void),
            Stream.filter((event) => event !== "connected"),
            Stream.runHead,
          )
          const listener = yield* Effect.forkScoped(events, { startImmediately: true })
          yield* Deferred.await(connected).pipe(Effect.timeout("15 seconds"))
          yield* session.prompt([
            "Implement the request in the Svipper repository, the task graph application.",
            "Follow repository instructions, preserve unrelated work, and keep changes in this checkout.",
            "Leave changes for review in the working tree. Summarize changes and verification when finished.",
            "",
            request.prompt,
          ].join("\n"))
          const terminal = yield* Fiber.join(listener)
          if (terminal._tag === "None") {
            return yield* new OpenCodeError({ cause: new Error("OpenCode event stream ended early") })
          }
          if (terminal.value === "permissionAsked") {
            yield* stopSession
            return {
              outcome: "failed",
              detail: "OpenCode requested a permission decision. Review the local OpenCode permissions and submit a new request.",
            } satisfies RunResult
          }
          yield* session.wait
          if (terminal.value === "interrupted") return interrupted
          if (terminal.value === "failed") {
            return {
              outcome: "failed",
              detail: "OpenCode could not finish the run. Check the configured model and the OpenCode session.",
            } satisfies RunResult
          }
          const detail = yield* session.summary
          return { outcome: "succeeded", detail: detail.slice(0, 8_000) || "OpenCode finished the run." } satisfies RunResult
        }).pipe(Effect.ensuring(subscription.close))
      }).pipe(
        Effect.timeout("30 minutes"),
        Effect.catchTag("TimeoutError", (cause) => Effect.fail(new OpenCodeError({ cause }))),
        Effect.onExit((exit) => Exit.isFailure(exit)
          ? stopSession.pipe(Effect.timeout("15 seconds"), Effect.ignore)
          : Effect.void),
      )
    }).pipe(Effect.scoped),
  })
}))

export const processNextImprovement = Effect.uninterruptibleMask((restore) => Effect.gen(function*() {
  const store = yield* ImprovementStore
  const runner = yield* ImprovementRunner
  const request = yield* store.claim
  if (request === null) return false

  const result = yield* restore(runner.run(request, (id) => store.recordSession(request.id, id))).pipe(Effect.exit)
  if (Exit.isSuccess(result)) {
    yield* store.finish(request.id, result.value.outcome, result.value.detail)
  } else if (Cause.hasInterruptsOnly(result.cause)) {
    yield* store.finish(request.id, interrupted.outcome, interrupted.detail)
    return yield* Effect.failCause(result.cause)
  } else {
    yield* Effect.logError("Improve run failed", { runId: request.id, cause: Cause.pretty(result.cause) })
    yield* store.finish(request.id, "failed", "OpenCode could not complete this request. Check the worker log.")
  }
  return true
}))
