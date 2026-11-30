import { Effect, Schema, Stream } from "effect"
import { SecureRandom } from "effect/crypto"
import { Command, Subscription } from "foldkit"

import {
  ChatModel, Improvement, ImprovementAlreadyQueued, ImprovementAlreadySubmitted, ImprovementInput, InvalidOpenCodeSelection,
  ImprovementAction, ImprovementControlConflict, ImprovementNotFailed, ImprovementNotFound,
  ImprovementOrder, ImprovementOrderConflict, ProjectError, ProjectTarget, TaskId,
} from "../api"
import { Message, type Model } from "./model"
import { BrowserApi } from "./services"

const alreadyQueued = (error: ImprovementAlreadyQueued) =>
  `This prompt already has an active run (#${error.id}).`

export const FetchImprovements = Command.define("FetchImprovements", {
  args: { version: Schema.Int },
  messages: [Message.ReceivedImprovements, Message.FailedToLoadImprovements],
  execute: ({ version }) => Effect.gen(function*() {
    const client = yield* BrowserApi
    return Message.ReceivedImprovements({ requests: yield* client.improve.list(), version })
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.catch(() => Effect.succeed(Message.FailedToLoadImprovements({ version }))),
  ),
})

export const queuedImprovements = (requests: readonly Improvement[]) =>
  requests.filter((run) => run.status === "queued").toSorted((a, b) => a.queuePosition - b.queuePosition || a.id - b.id)

export const QueueImprovement = Command.define("QueueImprovement", {
  args: { prompt: Schema.String, requestId: Schema.NullOr(TaskId), model: ChatModel, project: Schema.optionalKey(ProjectTarget) },
  messages: [Message.QueuedImprovement, Message.FailedToQueueImprovement],
  execute: ({ prompt, requestId, model, project }) => Effect.gen(function*() {
    const id = requestId ?? (yield* SecureRandom.SecureRandom.use((random) => random.uuidV4()))
    return yield* Effect.gen(function*() {
      const payload = yield* Schema.decodeUnknownEffect(ImprovementInput)({
        prompt, requestId: id, model, ...(project === undefined ? {} : { project }),
      })
      const client = yield* BrowserApi
      const request = yield* client.improve.enqueue({ headers: { "x-svipper-intent": "improve" }, payload })
      return Message.QueuedImprovement({ request })
    }).pipe(
      Effect.timeout("10 seconds"),
      Effect.catch((error) => Effect.succeed(Message.FailedToQueueImprovement({
        requestId: id,
        error: error instanceof ImprovementAlreadySubmitted
          ? "This request ID was already used with a different prompt or model. Edit the request and try again."
          : error instanceof ImprovementAlreadyQueued ? alreadyQueued(error)
          : error instanceof InvalidOpenCodeSelection ? "That model or reasoning level is unavailable. Choose another model or level."
          : error instanceof ProjectError ? error.message
          : "Could not confirm submission. You can retry with the same prompt.",
      }))),
    )
  }),
})

export const improveSubscriptions = Subscription.make<Model, Message>()((entry) => ({
  improveHistory: entry({ visible: Schema.Boolean }, {
    modelToDependencies: (model) => ({ visible: model.page === "improve" }),
    dependenciesToStream: ({ visible }) => visible
      ? Stream.tick("2 seconds").pipe(Stream.drop(1), Stream.map(Message.RefreshImprove))
      : Stream.empty,
  }),
}))

export const RetryImprovement = Command.define("RetryImprovement", {
  args: { id: Improvement.fields.id },
  messages: [Message.RetriedImprovement, Message.FailedToRetryImprovement],
  execute: ({ id }) => Effect.gen(function*() {
    const client = yield* BrowserApi
    const request = yield* client.improve.retry({ params: { id }, headers: { "x-svipper-intent": "improve" } })
    return Message.RetriedImprovement({ request })
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.catch((error) => Effect.succeed(Message.FailedToRetryImprovement({
      error: error instanceof ImprovementNotFound || error instanceof ImprovementNotFailed
        ? "This run is no longer eligible for retry. Refresh the run history."
        : error instanceof ImprovementAlreadyQueued ? alreadyQueued(error)
        : "Could not confirm the retry. You can retry again without creating a duplicate.",
    }))),
  ),
})

const queueMessages = [Message.ChangedImprovementQueue, Message.FailedToChangeImprovementQueue] as const

export const ControlImprovement = Command.define("ControlImprovement", {
  args: { id: Improvement.fields.id, action: ImprovementAction },
  messages: queueMessages,
  execute: ({ id, action }) => Effect.gen(function*() {
    const client = yield* BrowserApi
    const run = yield* client.improve.control({
      params: { id }, headers: { "x-svipper-intent": "improve" }, payload: { action },
    })
    return Message.ChangedImprovementQueue({ requests: [run] })
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.catch((error) => Effect.succeed(Message.FailedToChangeImprovementQueue({
      error: error instanceof ImprovementControlConflict || error instanceof ImprovementNotFound
        ? `Run #${id} changed before the action could be applied.`
        : `Could not confirm the action for run #${id}.`,
    }))),
  ),
})

export const ReorderImprovements = Command.define("ReorderImprovements", {
  args: ImprovementOrder.fields,
  messages: queueMessages,
  execute: (payload) => Effect.gen(function*() {
    const client = yield* BrowserApi
    const requests = yield* client.improve.reorder({ headers: { "x-svipper-intent": "improve" }, payload })
    return Message.ChangedImprovementQueue({ requests })
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.catch((error) => Effect.succeed(Message.FailedToChangeImprovementQueue({
      error: error instanceof ImprovementOrderConflict
        ? "The queue changed while you were reordering it. Try again."
        : "Could not confirm the new queue order.",
    }))),
  ),
})
