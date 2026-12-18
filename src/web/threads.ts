import { taskAgents } from "./access"
import { Effect, Schema, Stream } from "effect"
import { SecureRandom } from "effect/crypto"
import { Command, Render, Subscription } from "foldkit"

import { ChatDelivery, ChatMode, ChatModel, ChatNotFound, ChatQueueChange, InvalidOpenCodeSelection, NewThread, ProjectError, ProjectName, ProjectPath, TaskId, TaskNotFound, ThreadConflict, ThreadMessageInput, TitleChange } from "../api"
import { Message, type Model } from "./model"
import { BrowserApi } from "./services"

export const emptyNewThread: Model["newThread"] = {
  text: "", source: null, idea: null, model: null, mode: "discussion", override: false, projectName: null, requestId: null, saving: false, error: null,
}
const intent = { "x-svipper-intent": "chat" } as const

const threadError = (error: unknown, fallback: string) => {
  if (error instanceof TaskNotFound) return "This task no longer exists. Refresh the task list."
  if (error instanceof ChatNotFound) return "This chat is no longer available. Reopen the task to refresh its chats."
  if (error instanceof InvalidOpenCodeSelection) return "That model is unavailable. Choose a model from an enabled provider."
  if (error instanceof ProjectError) return error.message
  if (Schema.isSchemaError(error)) return error.message
  if (error instanceof ThreadConflict) {
    switch (error.reason) {
      case "blocked": return "This task is blocked. Complete its prerequisites or update the task details before sending."
      case "complete": return "This task is complete. Reopen it before sending."
      case "request": return "This submission ID is already in use. Edit the text before retrying."
      case "prerequisite_limit": return "The source task has reached its prerequisite limit."
      case "chat_mode_locked": return "This chat already started in another mode. Reopen it or start a new chat."
      case "invalid_override": return "Override is available for builds."
      case "not_queued": return "This message is no longer waiting in the task queue."
      case "queue_changed": return "The queue changed while you were reordering it. Try again."
    }
  }
  return fallback
}

export const CreateThread = Command.define("CreateThread", {
  args: {
    text: Schema.String, requestId: Schema.NullOr(TaskId), source: NewThread.fields.source, model: ChatModel, projectName: Schema.NullOr(ProjectName),
    mode: ChatMode, override: Schema.Boolean, expectedProjectDirectory: Schema.NullOr(ProjectPath),
  },
  messages: [Message.CreatedThread, Message.FailedToCreateThread],
  execute: ({ text, requestId, source, model, projectName, mode, override, expectedProjectDirectory }) => Effect.gen(function*() {
    const id = requestId ?? (yield* SecureRandom.SecureRandom.use((random) => random.uuidV4()))
    return yield* Effect.gen(function*() {
      const payload = yield* Schema.decodeUnknownEffect(NewThread)({
        text, requestId: id, source, model, mode, override, ...(projectName === null ? {} : { projectName }),
        ...(expectedProjectDirectory === null ? {} : { expectedProjectDirectory }),
      })
      const client = yield* BrowserApi
      return Message.CreatedThread({ result: yield* client.tasks.createThread({ payload, headers: intent }) })
    }).pipe(
      Effect.timeout("10 seconds"),
      Effect.catch((error) => Effect.succeed(Message.FailedToCreateThread({
        requestId: id,
        error: threadError(error, "Could not confirm the chat was created. You can retry with the same prompt."),
      }))),
    )
  }),
})

export const SetTaskChatModel = Command.define("SetTaskChatModel", {
  args: { taskId: TaskId, chatId: TaskId, version: Schema.Int, model: ChatModel },
  messages: [Message.SavedTaskChatModel, Message.FailedToSaveTaskChatModel],
  execute: ({ taskId, chatId, version, model }) => Effect.gen(function*() {
    const client = yield* BrowserApi
    yield* client.tasks.setTaskChatModel({ params: { id: taskId, chatId }, payload: { model }, headers: intent })
    return Message.SavedTaskChatModel({ model, version })
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.catch((error) => Effect.succeed(Message.FailedToSaveTaskChatModel({
      version, error: threadError(error, "Could not save the chat model. Try again."),
    }))),
  ),
})

export const FetchTaskChat = Command.define("FetchTaskChat", {
  args: { taskId: TaskId, chatId: Schema.NullOr(TaskId), version: Schema.Int, background: Schema.Boolean },
  messages: [Message.ReceivedTaskChat, Message.FailedToLoadTaskChat],
  execute: ({ taskId, chatId, version, background }) => Effect.gen(function*() {
    const client = yield* BrowserApi
    const conversation = yield* client.tasks.taskChat({
      params: { id: taskId }, query: chatId === null ? {} : { chatId },
    })
    return Message.ReceivedTaskChat({ conversation, version, background })
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.catch(() => Effect.succeed(Message.FailedToLoadTaskChat({ version, background }))),
  ),
})

export const FetchChatUsage = Command.define("FetchChatUsage", {
  args: { taskId: TaskId, chatId: TaskId, version: Schema.Int },
  messages: [Message.ReceivedChatUsage, Message.FailedChatUsage],
  execute: ({ taskId, chatId, version }) => BrowserApi.use((client) => client.chatUsage.read({
    params: { id: taskId, chatId },
  })).pipe(
    Effect.timeout("10 seconds"), Effect.map((data) => Message.ReceivedChatUsage({ chatId, version, data })),
    Effect.catch(() => Effect.succeed(Message.FailedChatUsage({ chatId, version }))),
  ),
})

export const ChangeTitle = Command.define("ChangeTitle", {
  args: { taskId: TaskId, version: Schema.Int, change: TitleChange },
  messages: [Message.SavedTitleChange, Message.FailedTitleChange],
  execute: ({ taskId, version, change }) => Effect.gen(function*() {
    const client = yield* BrowserApi
    yield* client.tasks.changeTitle({ params: { id: taskId }, payload: change, headers: intent })
    return Message.SavedTitleChange({ version, change })
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.catch((error) => Effect.succeed(Message.FailedTitleChange({
      version, error: threadError(error, "Could not update the title. Try again."),
    }))),
  ),
})

export const FetchChatActivity = Command.define("FetchChatActivity", {
  args: { version: Schema.Int },
  messages: [Message.ReceivedChatActivity, Message.FailedToLoadChatActivity],
  execute: ({ version }) => Effect.gen(function*() {
    const client = yield* BrowserApi
    return Message.ReceivedChatActivity({ activity: yield* client.tasks.chatActivity(), version })
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.catch(() => Effect.succeed(Message.FailedToLoadChatActivity({ version }))),
  ),
})

export const OverrideQueuedBuild = Command.define("OverrideQueuedBuild", {
  args: { taskId: TaskId, chatId: TaskId, messageId: Schema.Int },
  messages: [Message.AppliedQueueOverride, Message.FailedQueueOverride],
  execute: ({ taskId, chatId, messageId }) => BrowserApi.use((client) => client.tasks.overrideQueuedBuild({
    params: { id: taskId, chatId, messageId }, headers: intent,
  })).pipe(
    Effect.timeout("10 seconds"),
    Effect.as(Message.AppliedQueueOverride({ messageId })),
    Effect.catch((error) => Effect.succeed(Message.FailedQueueOverride({
      messageId, error: threadError(error, "Could not confirm the override. Check the task queue and try again."),
    }))),
  ),
})

export const CreateTaskChat = Command.define("CreateTaskChat", {
  args: { taskId: TaskId, requestId: Schema.NullOr(TaskId), version: Schema.Int },
  messages: [Message.CreatedTaskChat, Message.FailedToCreateTaskChat],
  execute: ({ taskId, requestId, version }) => Effect.gen(function*() {
    const id = requestId ?? (yield* SecureRandom.SecureRandom.use((random) => random.uuidV4()))
    return yield* Effect.gen(function*() {
      const client = yield* BrowserApi
      const conversation = yield* client.tasks.createTaskChat({ params: { id: taskId }, payload: { requestId: id } })
      return Message.CreatedTaskChat({ conversation, version })
    }).pipe(
      Effect.timeout("10 seconds"),
      Effect.catch((error) => Effect.succeed(Message.FailedToCreateTaskChat({
        version, requestId: id,
        error: threadError(error, "Could not confirm the new chat. Try again to open it."),
      }))),
    )
  }),
})

export const RevealTaskChat = Command.define("RevealTaskChat", {
  messages: [Message.RevealedTaskChat],
  execute: Effect.gen(function*() {
    yield* Render.afterCommit
    const strip = document.querySelector<HTMLElement>(".thread__chat-strip")
    const selected = strip?.querySelector('[aria-current="true"]')
    if (strip && selected) {
      const viewport = strip.getBoundingClientRect()
      const title = selected.getBoundingClientRect()
      if (title.left < viewport.left) strip.scrollBy(title.left - viewport.left, 0)
      else if (title.right > viewport.right) strip.scrollBy(title.right - viewport.right, 0)
    }
    return Message.RevealedTaskChat()
  }),
})

export const SendThreadReply = Command.define("SendThreadReply", {
  args: { taskId: TaskId, chatId: TaskId, version: Schema.Int, text: Schema.String, requestId: Schema.NullOr(TaskId), mode: ChatMode, override: Schema.Boolean, delivery: ChatDelivery },
  messages: [Message.SentThreadReply, Message.FailedToSendThreadReply],
  execute: ({ taskId, chatId, version, text, requestId, mode, override, delivery }) => Effect.gen(function*() {
    const replyId = requestId ?? (yield* SecureRandom.SecureRandom.use((random) => random.uuidV4()))
    return yield* Effect.gen(function*() {
      const payload = yield* Schema.decodeUnknownEffect(ThreadMessageInput)({ text, requestId: replyId, mode, override, delivery })
      const client = yield* BrowserApi
      const message = yield* client.tasks.sendTaskChatMessage({ params: { id: taskId, chatId }, payload, headers: intent })
      return Message.SentThreadReply({ version, message, delivery })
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

export const ChangeChatQueue = Command.define("ChangeChatQueue", {
  args: { taskId: TaskId, chatId: TaskId, version: Schema.Int, change: ChatQueueChange },
  messages: [Message.AppliedChatQueueChange, Message.FailedChatQueueChange],
  execute: ({ taskId, chatId, version, change }) => {
    const request = BrowserApi.use((client) => client.tasks.changeChatQueue({
      params: { id: taskId, chatId }, payload: change, headers: intent,
    })).pipe(Effect.timeout("5 seconds"))
    const update = change.action === "edit" ? request.pipe(Effect.retry({
      times: 1, while: (error) => !(error instanceof ThreadConflict || error instanceof TaskNotFound || error instanceof ChatNotFound),
    })) : request
    return update.pipe(
      Effect.map((result) => Message.AppliedChatQueueChange({ version, result })),
      Effect.catch((error) => Effect.succeed(Message.FailedChatQueueChange({
        version, error: threadError(error, "Could not update the queued messages. Try again."),
      }))),
    )
  },
})

export const FocusChatDraft = Command.define("FocusChatDraft", {
  messages: [Message.FocusedChatDraft],
  execute: Render.afterCommit.pipe(Effect.andThen(Effect.sync(() => {
    document.querySelector<HTMLTextAreaElement>(":is(.chat-composer--chat, .chat-composer--improve-chat) .chat-composer__input")?.focus()
    return Message.FocusedChatDraft()
  }))),
})

export const chatSubscriptions = Subscription.make<Model, Message>()((entry) => ({
  taskQueue: entry({ active: Schema.Boolean }, {
    modelToDependencies: ({ page }) => ({ active: taskAgents() && page === "tasks" }),
    dependenciesToStream: ({ active }) => active
      ? Stream.tick("2 seconds").pipe(Stream.drop(1), Stream.map(Message.PollTaskQueue)) : Stream.empty,
  }),
  taskMetadata: entry({ active: Schema.Boolean }, {
    modelToDependencies: ({ page, thread, tasks, loadState }) => ({
      active: taskAgents() && (page === "graph" || page === "tasks") && thread === null && loadState === "ready"
        && tasks.some(({ metadataPending }) => metadataPending === true),
    }),
    dependenciesToStream: ({ active }) => active
      ? Stream.tick("2 seconds").pipe(Stream.drop(1), Stream.map(Message.RefreshTaskMetadata))
      : Stream.empty,
  }),
  chatPoll: entry({ active: Schema.Boolean }, {
    modelToDependencies: ({ page, thread }) => ({
      active: taskAgents() && page === "tasks" && thread?.loadState === "ready" &&
        (thread.metadataPending === true || thread.turnState === "queued" || thread.turnState === "running"),
    }),
    dependenciesToStream: ({ active }) => active
      ? Stream.tick("1 second").pipe(Stream.drop(1), Stream.map(Message.PollTaskChat))
      : Stream.empty,
  }),
  chatUsage: entry({ active: Schema.Boolean }, {
    modelToDependencies: ({ page, thread }) => ({
      active: taskAgents() && page === "tasks" && thread?.turnState === "running",
    }),
    dependenciesToStream: ({ active }) => active
      ? Stream.tick("8 seconds").pipe(Stream.drop(1), Stream.map(Message.RefreshChatUsage)) : Stream.empty,
  }),
}))
