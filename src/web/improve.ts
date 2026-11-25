import { Effect, Schema, Stream } from "effect"
import { SecureRandom } from "effect/crypto"
import { Command, Subscription } from "foldkit"

import {
  Improvement, ImprovementAlreadyQueued, ImprovementAlreadySubmitted, ImprovementInput,
  ImprovementNotFailed, ImprovementNotFound, TaskId,
} from "../api"
import { Message, type Model } from "./model"
import { BrowserApi } from "./services"

const alreadyQueued = (error: ImprovementAlreadyQueued) =>
  `This prompt already has an active run (#${error.id}).`

export const FetchImprovements = Command.define("FetchImprovements", {
  messages: [Message.ReceivedImprovements, Message.FailedToLoadImprovements],
  execute: Effect.gen(function*() {
    const client = yield* BrowserApi
    return Message.ReceivedImprovements({ requests: yield* client.improve.list() })
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.catch(() => Effect.succeed(Message.FailedToLoadImprovements())),
  ),
})

export const QueueImprovement = Command.define("QueueImprovement", {
  args: { prompt: Schema.String, requestId: Schema.NullOr(TaskId) },
  messages: [Message.QueuedImprovement, Message.FailedToQueueImprovement],
  execute: ({ prompt, requestId }) => Effect.gen(function*() {
    const id = requestId ?? (yield* SecureRandom.SecureRandom.use((random) => random.uuidV4()))
    return yield* Effect.gen(function*() {
      const payload = yield* Schema.decodeUnknownEffect(ImprovementInput)({ prompt, requestId: id })
      const client = yield* BrowserApi
      const request = yield* client.improve.enqueue({ headers: { "x-svipper-intent": "improve" }, payload })
      return Message.QueuedImprovement({ request })
    }).pipe(
      Effect.timeout("10 seconds"),
      Effect.catch((error) => Effect.succeed(Message.FailedToQueueImprovement({
        requestId: id,
        error: error instanceof ImprovementAlreadySubmitted
          ? "This request ID was already used with different text. Edit the prompt before submitting again."
          : error instanceof ImprovementAlreadyQueued ? alreadyQueued(error)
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
