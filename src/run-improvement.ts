import { Cause, Deferred, Effect, Exit, Fiber, FileSystem, Layer, Stream } from "effect"

import { cancelledImprovementDetail, type ImprovementPendingControl } from "./api"
import { hasOpenCodeModel, OpenCodeHost } from "./opencode-host"
import { projectDirectory } from "./projects"
import { ImprovementRunner, ImprovementStore, OpenCodeDefaultsStore, OpenCodeError, ProviderSettingsStore, type RunResult } from "./services"

const interrupted: RunResult = {
  outcome: "interrupted",
  detail: "The worker stopped. Check the working tree before sending the request again.",
}

const controlled = (control: ImprovementPendingControl): RunResult => control === "stop"
  ? { outcome: "stopped", detail: "Stopped. Start this run to continue from the saved session." }
  : { outcome: "cancelled", detail: cancelledImprovementDetail }

export const improvementRunnerLayer = (root: string) => Layer.effect(ImprovementRunner, Effect.gen(function*() {
  const fs = yield* FileSystem.FileSystem
  const openCode = yield* OpenCodeHost
  const defaults = yield* OpenCodeDefaultsStore
  const providers = yield* ProviderSettingsStore
  return ImprovementRunner.of({
    run: (request, recordSession, readControl) => Effect.gen(function*() {
      const initialControl = yield* readControl
      if (initialControl !== null) return controlled(initialControl)

      const resuming = request.sessionId !== null
      const project = request.project
      if (project != null && (yield* projectDirectory(project.directory).pipe(Effect.provideService(FileSystem.FileSystem, fs))) !== project.directory) {
        return {
          outcome: "failed", detail: `Restore the project folder at ${project.directory} before retrying this request.`,
        } satisfies RunResult
      }
      const saved = !resuming && request.model == null ? yield* defaults.read : undefined
      const model = resuming ? null : request.model ?? saved?.improveModel ?? saved?.model ?? null
      const client = yield* openCode.open(root)
      if (model !== null) {
        yield* client.ready
        if ((request.model != null && (yield* providers.disabled).includes(model.providerID))
          || !hasOpenCodeModel(yield* client.models, model)) {
          return {
            outcome: "failed",
            detail: "The OpenCode model or reasoning level is unavailable. Check Settings or queue a request with another model.",
          } satisfies RunResult
        }
      }
      const session = yield* request.sessionId === null
        ? client.createSession({
          title: request.title ?? `Svipper Improve #${request.id}`, model: model ?? undefined,
          ...(project == null ? {} : { projectDirectory: project.directory }),
        })
        : client.openSession(request.sessionId)
      const stopSession = session.interrupt.pipe(
        Effect.andThen(session.wait),
        Effect.timeout("15 seconds"),
        Effect.catchTag("TimeoutError", (cause) => Effect.fail(new OpenCodeError({ cause }))),
      )
      const awaitControl = Effect.gen(function*() {
        for (;;) {
          const control = yield* readControl
          if (control !== null) return { control }
          yield* Effect.sleep("250 millis")
        }
      })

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
          const beforePrompt = yield* readControl
          if (beforePrompt !== null) return controlled(beforePrompt)

          // Wait for admission before observing controls so an interrupt cannot overtake the prompt.
          yield* session.prompt([
            "Implement the request in the Svipper repository, the task graph application.",
            project == null ? "Follow repository instructions, preserve unrelated work, and keep changes in this checkout."
              : `Follow repository instructions and preserve unrelated work. Use this checkout and the attached project folder at ${project.directory} for the integration.`,
            "Leave changes for review in the working tree. Summarize changes and verification when finished.",
            ...(resuming ? ["Continue the original request using the history in this OpenCode session. Inspect the current checkout and preserve any work already done."] : []),
            "",
            request.prompt,
          ].join("\n"))
          const result = yield* Effect.raceFirst(
            Fiber.join(listener).pipe(Effect.map((terminal) => ({ terminal }))),
            awaitControl,
          )
          if ("control" in result) {
            yield* stopSession
            return controlled(result.control)
          }
          const { terminal } = result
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
          ? stopSession.pipe(Effect.ignore)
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

  const result = yield* restore(runner.run(
    request, (id) => store.recordSession(request.id, id), store.readControl(request.id),
  )).pipe(Effect.exit)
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
