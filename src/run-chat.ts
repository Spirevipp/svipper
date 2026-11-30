import { Cause, Deferred, Effect, Exit, Fiber, Option, Stream } from "effect"
import { join } from "node:path"

import { ChatTurnStore, type ChatTurn } from "./chat-turn-store"
import { prepareChatWorktree } from "./chat-worktree"
import { hasOpenCodeModel, OpenCodeHost, type OpenCodeChatSession } from "./opencode-host"
import { projectDirectory } from "./projects"
import { OpenCodeDefaultsStore, ProviderSettingsStore } from "./services"

const interrupted = { state: "interrupted" } as const
const failed = { state: "failed" } as const
const modelUnavailable = { state: "model_unavailable" } as const
const chatMessageId = (chatId: string, id: number) => `msg_svipper_${chatId}_${id}`

const send = (session: OpenCodeChatSession, turn: ChatTurn) => Effect.gen(function*() {
  const store = yield* ChatTurnStore
  const messageId = (id: number) => chatMessageId(turn.chatId, id)
  const steered: number[] = []
  const stop = session.interrupt.pipe(Effect.andThen(session.wait),
    Effect.andThen(Effect.suspend(() => session.cancelPending([turn.id, ...steered].map(messageId)))),
    Effect.timeout("10 seconds"), Effect.ignore,
  )
  return yield* Effect.gen(function*() {
    const subscription = yield* session.subscribe
    const connected = yield* Deferred.make<void>()
    const terminal = subscription.events.pipe(
      Stream.tap((event) => event === "connected" ? Deferred.succeed(connected, undefined) : Effect.void),
      Stream.filter((event) => event !== "connected"), Stream.runHead,
    )
    const listener = yield* Effect.forkScoped(terminal, { startImmediately: true })
    yield* Deferred.await(connected).pipe(Effect.timeout("15 seconds"))
    yield* session.prompt(turn.text, messageId(turn.id), turn.delivery)
    const checkTerminal = Fiber.join(listener).pipe(Effect.map(Option.some))
    const outcome = yield* Effect.gen(function*() {
      for (;;) {
        const terminal = yield* Effect.raceFirst(checkTerminal, Effect.sleep("150 millis").pipe(Effect.as(Option.none())))
        if (Option.isSome(terminal)) return terminal.value
        const input = yield* store.takeSteer(turn)
        if (input === undefined) continue
        steered.push(input.id)
        yield* session.prompt(input.text, messageId(input.id), "steer").pipe(Effect.timeout("15 seconds"))
      }
    })
    if (outcome._tag === "None" || outcome.value === "permissionAsked") {
      yield* stop
      return failed
    }
    yield* session.wait
    const text = yield* session.replyTo(messageId(turn.id))
    const steeredReplies = new Map<number, string>()
    for (const id of steered) steeredReplies.set(id, yield* session.replyTo(messageId(id)))
    const state = outcome.value === "succeeded" ? "answered" : outcome.value
    return { state, text, steeredReplies } as const
  }).pipe(
    Effect.timeout("30 minutes"),
    Effect.onExit((exit) => Exit.isFailure(exit) ? stop : Effect.void),
    Effect.scoped,
  )
})

const runTurn = (root: string, stateDir: string, turn: ChatTurn) => Effect.gen(function*() {
  const store = yield* ChatTurnStore
  const host = yield* OpenCodeHost
  const providers = yield* ProviderSettingsStore
  const defaults = yield* OpenCodeDefaultsStore
  const run = Effect.gen(function*() {
    const project = turn.project?.directory ?? root
    if (turn.project !== null && (yield* projectDirectory(project)) !== project) {
      return { state: "project_unavailable" } as const
    }
    const directory = turn.mode === "worktree" ? yield* prepareChatWorktree(project, stateDir, turn.chatId, turn.worktreeDirectory) : project
    if (directory === null) return { state: "worktree_unavailable" } as const
    if (turn.mode === "worktree" && turn.worktreeDirectory === null) yield* store.bindWorktree(turn, directory)
    const client = yield* host.open(directory)
    yield* client.ready
    const saved = turn.model === null ? yield* defaults.read : undefined
    const model = turn.model ?? saved?.chatModel ?? saved?.model ?? (yield* client.defaultModel)
    if (model === null || (yield* providers.disabled).includes(model.providerID)
      || !hasOpenCodeModel(yield* client.models, model)) return modelUnavailable
    // Reuse the same ID if the SDK created it just before a crash while binding the chat.
    const id = turn.sessionId ?? `ses_svipper_${turn.chatId}`
    const session = yield* client.chatSession({ id, title: turn.title, create: turn.sessionId === null, model, readOnly: turn.mode === "discussion" })
    const abandoned = yield* store.abandonedInputs(turn.chatId)
    yield* session.cancelPending(abandoned.map((id) => chatMessageId(turn.chatId, id)))
    if (turn.sessionId === null) {
      const history = yield* store.previousMessages(turn.chatId)
      yield* session.setContext([
        ...(turn.mode === "discussion" ? ["This is a read-only discussion. Inspect and discuss the project without changing files."] : []),
        "The following task context and earlier messages are background for the current user request.",
        JSON.stringify({
          description: turn.context.description,
          previousChatSummaries: turn.context.summaries,
          sourceTask: turn.context.sourceTask,
          earlierMessages: history.map(({ role, text }) => ({ role, text: text.slice(0, 3000) })),
        }, null, 2),
      ].join("\n\n"))
      yield* store.bindSession(turn, session.id)
    }
    if (turn.sessionId !== null || turn.handoffs.length > 0) {
      yield* session.setHandoffs(turn.handoffs.length === 0 ? "" : [
        "The following saved handoffs from completed child tasks are background for the current user request.",
        JSON.stringify(turn.handoffs.slice(-12).map(({ taskId, title, summary }) => ({
          taskId, title, summary: summary.text,
        }))),
      ].join("\n\n"))
    }
    return (yield* store.renew(turn)) ? yield* send(session, turn) : interrupted
  }).pipe(Effect.scoped)
  const monitor = Effect.gen(function*() {
    for (;;) {
      yield* Effect.sleep("1 second")
      if (!(yield* store.renew(turn))) return interrupted
    }
  })
  return yield* Effect.raceFirst(run, monitor)
})

const processTurn = (root: string, stateDir: string, turn: ChatTurn) => Effect.uninterruptibleMask((restore) => Effect.gen(function*() {
  const store = yield* ChatTurnStore
  const exit = yield* restore(runTurn(root, stateDir, turn)).pipe(Effect.exit)
  if (Exit.isSuccess(exit)) {
    yield* store.finish(turn, exit.value)
  } else if (Cause.hasInterruptsOnly(exit.cause)) {
    yield* store.finish(turn, interrupted)
    return yield* Effect.failCause(exit.cause)
  } else {
    yield* store.finish(turn, failed)
    yield* Effect.logWarning(`OpenCode did not finish chat turn ${turn.id}`)
  }
}))

const nextTurn = ChatTurnStore.use((store) => store.recover.pipe(Effect.andThen(store.claim)))

export const processNextChatTurn = (root: string, stateDir = join(root, ".svipper")) => Effect.gen(function*() {
  const turn = yield* nextTurn
  if (turn !== undefined) yield* processTurn(root, stateDir, turn)
})

export const runChatWorker = (root: string, stateDir: string) => Effect.uninterruptibleMask((restore) => Effect.gen(function*() {
  const turn = yield* nextTurn
  if (turn === undefined) return yield* restore(Effect.sleep("500 millis"))
  yield* Effect.forkScoped(restore(processTurn(root, stateDir, turn)).pipe(
    Effect.catch(() => Effect.logWarning(`Could not process chat turn ${turn.id}`)),
  ), { startImmediately: true })
})).pipe(
  Effect.catch(() => Effect.logWarning("Could not process the chat queue").pipe(Effect.andThen(Effect.sleep("500 millis")))),
  Effect.forever,
)
