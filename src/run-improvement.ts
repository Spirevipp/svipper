import { OpenCode } from "@opencode/sdk"
import type { EffectSQLiteBunDatabase } from "drizzle-orm/effect-sqlite-bun"
import { Cause, Deferred, Effect, Exit, Fiber, Stream } from "effect"

import type { Improvement, ImprovementOutcome, OpenCodeModel } from "./api"
import { claimImprovement, finishImprovement, recordImprovementSession } from "./improvements"
import { hasOpenCodeModel } from "./opencode-defaults"
import { waitForOpenCodeLocation } from "./opencode-settings"

type RunResult = { readonly outcome: ImprovementOutcome; readonly detail: string }
export type RunImprovement = (
  request: Improvement,
  recordSession: (sessionId: string) => Effect.Effect<void, unknown>,
) => Effect.Effect<RunResult, unknown>

const terminalEvents = [
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
  "permission.asked",
] as const

const interrupted: RunResult = {
  outcome: "interrupted",
  detail: "The worker stopped. Check the working tree before sending the request again.",
}

export const openCodeRunner = (root: string, options?: OpenCode.CreateOptions, model?: OpenCodeModel): RunImprovement =>
  (request, recordSession) =>
  Effect.gen(function*() {
    // Keep the SDK's pinned Effect runtime on its side of the Promise API.
    const opencode = yield* Effect.acquireRelease(
      Effect.tryPromise(() => OpenCode.create(options)),
      (host) => Effect.tryPromise(() => host.close()).pipe(Effect.orDie),
    )
    const location = { directory: root }
    if (model !== undefined) {
      yield* waitForOpenCodeLocation(opencode, location)
      const { data } = yield* Effect.tryPromise((signal) => opencode.model.list({ location, types: ["chat"] }, { signal }))
      if (!hasOpenCodeModel(data, model)) {
        return {
          outcome: "failed",
          detail: "The saved OpenCode model or reasoning level is unavailable. Update the Improve defaults in Settings.",
        } satisfies RunResult
      }
    }
    const session = yield* Effect.tryPromise((signal) => opencode.sessions.create({
      title: `Svipper Improve #${request.id}`,
      location,
      agent: "build",
      model: model === undefined ? undefined : { ...model, variant: model.variant ?? undefined },
      permissions: [
        { action: "external_directory", resource: "*", effect: "deny" },
        { action: "shell", resource: "git push *", effect: "deny" },
        { action: "question", resource: "*", effect: "deny" },
      ],
    }, { signal }))
    const sessionID = session.id
    const wait = { sessionID }
    const waitForSession = Effect.tryPromise((signal) => opencode.sessions.wait(wait, { signal }))
    const stopSession = Effect.tryPromise((signal) => opencode.sessions.interrupt(wait, { signal })).pipe(
      Effect.andThen(waitForSession),
    )
    const connection = new AbortController()

    return yield* Effect.gen(function*() {
      yield* recordSession(sessionID)
      const connected = yield* Deferred.make<void>()
      const events = Stream.fromAsyncIterable(
        opencode.events.subscribe({ types: terminalEvents, signal: connection.signal }),
        (error) => new Error("OpenCode event stream failed", { cause: error }),
      ).pipe(
        Stream.tap((event) => event.type === "server.connected" ? Deferred.succeed(connected, undefined) : Effect.void),
        Stream.filter((event) => event.type !== "server.connected"
          && terminalEvents.some((type) => type === event.type)
          && event.data.sessionID === sessionID),
        Stream.runHead,
      )
      const listener = yield* Effect.forkScoped(events, { startImmediately: true })
      yield* Deferred.await(connected).pipe(Effect.timeout("15 seconds"))
      yield* Effect.tryPromise((signal) => opencode.sessions.prompt({
        sessionID,
        text: [
          "Implement the request in the Svipper repository, the task graph application.",
          "Follow repository instructions, preserve unrelated work, and keep changes in this checkout.",
          "Leave changes for review in the working tree. Summarize changes and verification when finished.",
          "",
          request.prompt,
        ].join("\n"),
      }, { signal }))
      const terminal = yield* Fiber.join(listener)
      if (terminal._tag === "None") return yield* Effect.fail(new Error("OpenCode event stream ended early"))
      const event = terminal.value
      if (event.type === "permission.asked") {
        yield* stopSession
        return {
          outcome: "failed",
          detail: "OpenCode requested a permission decision. Review the local OpenCode permissions and submit a new request.",
        } satisfies RunResult
      }
      yield* waitForSession
      if (event.type === "session.execution.interrupted") return interrupted
      if (event.type === "session.execution.failed") {
        return {
          outcome: "failed",
          detail: "OpenCode could not finish the run. Check the configured model and the OpenCode session.",
        } satisfies RunResult
      }

      const messages = yield* Effect.tryPromise((signal) => opencode.sessions.context(wait, { signal }))
      const lastText = messages.findLast((message) => message.type === "assistant"
        && message.content.some((content) => content.type === "text"))
      const detail = lastText?.type === "assistant"
        ? lastText.content.flatMap((content) => content.type === "text" ? [content.text] : []).join("\n\n").trim()
        : ""
      return { outcome: "succeeded", detail: detail.slice(0, 8_000) || "OpenCode finished the run." } satisfies RunResult
    }).pipe(
      Effect.timeout("30 minutes"),
      Effect.ensuring(Effect.sync(() => connection.abort())),
      Effect.onExit((exit) => Exit.isFailure(exit)
        ? stopSession.pipe(Effect.timeout("15 seconds"), Effect.ignore)
        : Effect.void),
    )
  }).pipe(Effect.scoped)

export const processNextImprovement = (db: EffectSQLiteBunDatabase, run: RunImprovement) =>
  Effect.uninterruptibleMask((restore) => Effect.gen(function*() {
    const request = yield* claimImprovement(db)
    if (request === null) return false

    const result = yield* restore(run(request, (id) => recordImprovementSession(db, request.id, id))).pipe(Effect.exit)
    if (Exit.isSuccess(result)) {
      yield* finishImprovement(db, request.id, result.value.outcome, result.value.detail)
    } else if (Cause.hasInterruptsOnly(result.cause)) {
      yield* finishImprovement(db, request.id, interrupted.outcome, interrupted.detail)
      return yield* Effect.failCause(result.cause)
    } else {
      yield* Effect.logError("Improve run failed", { runId: request.id, cause: Cause.pretty(result.cause) })
      yield* finishImprovement(db, request.id, "failed", "OpenCode could not complete this request. Check the worker log.")
    }
    return true
  }))
