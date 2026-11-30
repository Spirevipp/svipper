import { Cause, Deferred, Effect, Exit, Fiber, FileSystem, Layer, Option, Stream } from "effect"

import { cancelledImprovementDetail, improvementPermissionDetail, type ImprovementPendingControl } from "./api"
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
    run: (request, recordSession, readControl, takeSteer) => Effect.gen(function*() {
      const initialControl = yield* readControl
      if (initialControl !== null) return controlled(initialControl)

      const resuming = request.sessionId !== null
      const savedSessionId = request.sessionId ?? request.chatSessionId ?? null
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
      const session = yield* savedSessionId === null
        ? client.createSession({
          title: request.title ?? `Svipper Improve #${request.id}`, model: model ?? undefined,
          ...(request.chatId == null ? {} : { id: `ses_svipper_improve_${request.chatId}` }),
          ...(project == null ? {} : { projectDirectory: project.directory }),
        })
        : client.openSession(savedSessionId, model ?? undefined)
      const steered = new Map<number, string>()
      const messageId = `msg_svipper_improve_${request.id}${resuming ? `_${crypto.randomUUID()}` : ""}`
      const stopSession = session.interrupt.pipe(
        Effect.andThen(session.wait),
        Effect.andThen(Effect.suspend(() => session.cancelPending?.([messageId, ...steered.values()]) ?? Effect.void)),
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
        if (savedSessionId === null && request.chatContext != null && session.setContext !== undefined) {
          yield* session.setContext([
            "The following original Improve prompt and earlier chat results are background for the current request.",
            JSON.stringify(request.chatContext, null, 2),
          ].join("\n\n"))
        }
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
          const instructions = [
            "Implement the request in the Svipper repository, the task graph application.",
            project == null ? "Follow repository instructions, preserve unrelated work, and keep changes in this checkout."
              : `Follow repository instructions and preserve unrelated work. Use this checkout and the attached project folder at ${project.directory} for the integration.`,
            "Leave changes for review in the working tree. Summarize changes and verification when finished.",
            ...(resuming ? ["Continue the original request using the history in this OpenCode session. Inspect the current checkout and preserve any work already done."] : []),
            "",
            request.prompt,
          ].join("\n")
          yield* session.prompt(savedSessionId !== null && !resuming ? request.prompt : instructions, messageId)
          const terminalOrControl = Effect.raceFirst(
            Fiber.join(listener).pipe(Effect.map((terminal) => ({ terminal }))), awaitControl,
          )
          const watcher = yield* Effect.forkScoped(terminalOrControl, { startImmediately: true })
          const result = yield* Effect.gen(function*() {
            const terminal = Fiber.join(watcher)
            if (takeSteer === undefined || session.replyTo === undefined) return yield* terminal
            for (;;) {
              const ready = yield* Effect.raceFirst(terminal.pipe(Effect.map(Option.some)),
                Effect.sleep("150 millis").pipe(Effect.as(Option.none())))
              if (Option.isSome(ready)) return ready.value
              const input = yield* takeSteer
              if (input === null) continue
              const steerId = `msg_svipper_improve_${input.id}`
              steered.set(input.id, steerId)
              yield* session.prompt(input.prompt, steerId, "steer").pipe(Effect.timeout("15 seconds"))
            }
          })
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
              detail: improvementPermissionDetail,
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
          const detail = yield* (session.replyTo?.(messageId) ?? session.summary)
          const replies = new Map<number, string>()
          if (session.replyTo !== undefined) {
            for (const [id, steerId] of steered) replies.set(id, (yield* session.replyTo(steerId)).slice(0, 8_000))
          }
          return {
            outcome: "succeeded", detail: detail.slice(0, 8_000) || "OpenCode finished the run.",
            ...(replies.size === 0 ? {} : { steered: replies }),
          } satisfies RunResult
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
    request, (id) => store.recordSession(request.id, id), store.readControl(request.id), store.takeSteer(request),
  )).pipe(Effect.exit)
  if (Exit.isSuccess(result)) {
    yield* store.finish(request.id, result.value.outcome, result.value.detail, result.value.steered)
  } else if (Cause.hasInterruptsOnly(result.cause)) {
    yield* store.finish(request.id, interrupted.outcome, interrupted.detail)
    return yield* Effect.failCause(result.cause)
  } else {
    yield* Effect.logError("Improve run failed", { runId: request.id, cause: Cause.pretty(result.cause) })
    yield* store.finish(request.id, "failed", "OpenCode could not complete this request. Check the worker log.")
  }
  return true
}))
