import { Effect, Schema } from "effect"
import { SecureRandom } from "effect/crypto"
import { Command } from "foldkit"

import { NewThread, TaskId, TaskNotFound, ThreadConflict, ThreadMessageInput } from "../api"
import { Message, type Model } from "./model"
import { BrowserApi } from "./services"

export const emptyNewThread: Model["newThread"] = {
  text: "", source: null, requestId: null, saving: false, error: null,
}

const threadError = (error: unknown, fallback: string) => {
  if (error instanceof TaskNotFound) return "This task no longer exists. Refresh the task list."
  if (Schema.isSchemaError(error)) return error.message
  if (error instanceof ThreadConflict) {
    switch (error.reason) {
      case "blocked": return "This task is blocked. Complete its prerequisites or update the task details before sending."
      case "complete": return "This task is complete. Reopen it before sending."
      case "request": return "This submission ID is already in use. Edit the text before retrying."
      case "prerequisite_limit": return "The source task has reached its prerequisite limit."
    }
  }
  return fallback
}

export const CreateThread = Command.define("CreateThread", {
  args: {
    text: Schema.String, requestId: Schema.NullOr(TaskId), source: NewThread.fields.source,
  },
  messages: [Message.CreatedThread, Message.FailedToCreateThread],
  execute: ({ text, requestId, source }) => Effect.gen(function*() {
    const id = requestId ?? (yield* SecureRandom.SecureRandom.use((random) => random.uuidV4()))
    return yield* Effect.gen(function*() {
      const payload = yield* Schema.decodeUnknownEffect(NewThread)({ text, requestId: id, source })
      const client = yield* BrowserApi
      return Message.CreatedThread({ result: yield* client.tasks.createThread({ payload }) })
    }).pipe(
      Effect.timeout("10 seconds"),
      Effect.catch((error) => Effect.succeed(Message.FailedToCreateThread({
        requestId: id,
        error: threadError(error, "Could not confirm the chat was created. You can retry with the same prompt."),
      }))),
    )
  }),
})

export const FetchThreadMessages = Command.define("FetchThreadMessages", {
  args: { id: TaskId, version: Schema.Int },
  messages: [Message.ReceivedThreadMessages, Message.FailedToLoadThreadMessages],
  execute: ({ id, version }) => Effect.gen(function*() {
    const client = yield* BrowserApi
    return Message.ReceivedThreadMessages({ version, messages: yield* client.tasks.threadMessages({ params: { id } }) })
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.catch(() => Effect.succeed(Message.FailedToLoadThreadMessages({ version }))),
  ),
})

export const SendThreadReply = Command.define("SendThreadReply", {
  args: { id: TaskId, version: Schema.Int, text: Schema.String, requestId: Schema.NullOr(TaskId) },
  messages: [Message.SentThreadReply, Message.FailedToSendThreadReply],
  execute: ({ id, version, text, requestId }) => Effect.gen(function*() {
    const replyId = requestId ?? (yield* SecureRandom.SecureRandom.use((random) => random.uuidV4()))
    return yield* Effect.gen(function*() {
      const payload = yield* Schema.decodeUnknownEffect(ThreadMessageInput)({ text, requestId: replyId })
      const client = yield* BrowserApi
      return Message.SentThreadReply({ version, message: yield* client.tasks.sendThreadMessage({ params: { id }, payload }) })
    }).pipe(
      Effect.timeout("10 seconds"),
      Effect.catch((error) => Effect.succeed(Message.FailedToSendThreadReply({
        version,
        requestId: replyId,
        error: threadError(error, "Could not confirm the message was saved. You can retry sending it."),
      }))),
    )
  }),
})
