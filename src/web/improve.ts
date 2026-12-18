import { improveAgents } from "./access"
import { Effect, Schema, Stream } from "effect"
import { SecureRandom } from "effect/crypto"
import { Command, Subscription } from "foldkit"

import {
  ChatDelivery, ChatModel, ImproveInputAction, Improvement, ImprovementAlreadySubmitted, ImprovementInput, InvalidOpenCodeSelection, ImproveTaskChange, ImproveTaskConflict,
  ImprovementAction, ImprovementControlConflict, ImprovementNotFailed, ImprovementNotFound,
  ImprovementOrder, ImprovementOrderConflict, ProjectError, ProjectTarget, TaskId, type ImproveTask, type Task,
  improvementPermissionDetail,
} from "../api"
import { Message, type Model } from "./model"
import { BrowserApi } from "./services"

export const FetchImprovements = Command.define("FetchImprovements", {
  args: { version: Schema.Int },
  messages: [Message.ReceivedImprovements, Message.FailedToLoadImprovements],
  execute: ({ version }) => Effect.gen(function*() {
    const client = yield* BrowserApi
    return Message.ReceivedImprovements({ workspace: yield* client.improve.workspace(), version })
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.catch(() => Effect.succeed(Message.FailedToLoadImprovements({ version }))),
  ),
})

export const queuedImprovements = (requests: readonly Improvement[]) =>
  requests.filter((run) => run.status === "queued" && run.steeringOf == null).toSorted((a, b) => a.queuePosition - b.queuePosition || a.id - b.id)

export const QueueImprovement = Command.define("QueueImprovement", {
  args: { prompt: Schema.String, requestId: Schema.NullOr(TaskId), model: ChatModel, project: Schema.optionalKey(ProjectTarget),
    chatId: Schema.optionalKey(TaskId), delivery: Schema.optionalKey(ChatDelivery) },
  messages: [Message.QueuedImprovement, Message.FailedToQueueImprovement],
  execute: ({ prompt, requestId, model, project, chatId, delivery }) => Effect.gen(function*() {
    const id = requestId ?? (yield* SecureRandom.SecureRandom.use((random) => random.uuidV4()))
    return yield* Effect.gen(function*() {
      const payload = yield* Schema.decodeUnknownEffect(ImprovementInput)({
        prompt, requestId: id, model, ...(project === undefined ? {} : { project }), ...(chatId === undefined ? {} : { chatId }),
        ...(delivery === undefined ? {} : { delivery }),
      })
      const client = yield* BrowserApi
      const request = yield* client.improve.enqueue({ headers: { "x-svipper-intent": "improve" }, payload })
      return Message.QueuedImprovement({ request, ...(chatId === undefined ? {} : { chatId }) })
    }).pipe(
      Effect.timeout("10 seconds"),
      Effect.catch((error) => Effect.succeed(Message.FailedToQueueImprovement({
        requestId: id, ...(chatId === undefined ? {} : { chatId }),
        error: error instanceof ImprovementAlreadySubmitted
          ? "This request ID was already used with a different prompt or model. Edit the request and try again."
          : error instanceof InvalidOpenCodeSelection ? "That model or reasoning level is unavailable. Choose another model or level."
          : error instanceof ProjectError ? error.message
          : error instanceof ImproveTaskConflict ? "Reopen the improvement before sending another message."
          : "Could not confirm submission. You can retry with the same prompt.",
      }))),
    )
  }),
})

export const improveSubscriptions = Subscription.make<Model, Message>()((entry) => ({
  improveHistory: entry({ visible: Schema.Boolean }, {
    modelToDependencies: (model) => ({ visible: improveAgents() && model.page === "improve" }),
    dependenciesToStream: ({ visible }) => visible
      ? Stream.tick("2 seconds").pipe(Stream.drop(1), Stream.map(Message.RefreshImprove))
      : Stream.empty,
  }),
  usage: entry({ active: Schema.Boolean }, {
    modelToDependencies: ({ page, improve }) => ({
      active: improveAgents() && page === "improve" && improve.selected !== null && improve.requests.some(
        ({ chatId, status }) => chatId === improve.selected?.chatId && status === "running",
      ),
    }),
    dependenciesToStream: ({ active }) => active
      ? Stream.tick("8 seconds").pipe(Stream.drop(1), Stream.map(Message.RefreshImproveUsage)) : Stream.empty,
  }),
}))

const runActivity = (run: Improvement) => run.finishedAt ?? run.queuedAt

export const improveActiveChat = (task: ImproveTask, requests: readonly Improvement[]) => {
  const chats = new Map(task.chats.map((chat) => [chat.id, chat]))
  const latest = requests.reduce<Improvement | undefined>((latest, run) =>
    run.chatId != null && chats.has(run.chatId) && (latest === undefined || runActivity(run) > runActivity(latest)) ? run : latest, undefined)
  return (latest?.chatId == null ? undefined : chats.get(latest.chatId)) ?? task.chats[0]
}

export const improveTaskStatus = (task: ImproveTask, runs: readonly Improvement[]): Exclude<Task["status"], "blocked"> => {
  if (task.complete) return "done"
  if (runs.some(({ status }) => status === "running" || status === "queued")) return "in_progress"
  const byChat = Map.groupBy(runs, ({ chatId }) => chatId)
  const latest = [...byChat.values()].map((entries) => entries[0])
  if (latest.some((run) => run?.detail === improvementPermissionDetail)) return "waiting_on_input"
  return runs.length === 0 ? "todo" : "pending"
}

const saveImproveTask = (taskId: string, change: ImproveTaskChange) =>
  BrowserApi.use((client) => client.improve.changeTask({
    params: { id: taskId }, headers: { "x-svipper-intent": "improve" }, payload: change,
  })).pipe(
    Effect.timeout("10 seconds"),
    Effect.map((workspace) => Message.AppliedImproveTaskChange({ workspace, taskId, ...(change.action === "new_chat" ? { chatId: change.chatId } : {}) })),
    Effect.catch(() => Effect.succeed(Message.FailedImproveTaskChange({
      error: change.action === "new_chat" ? "Could not open a new chat. Try again." : "Could not save the change to this improvement.",
      ...(change.action === "new_chat" ? { newChatId: change.chatId } : {}),
    }))),
  )

export const ChangeImproveTask = Command.define("ChangeImproveTask", {
  args: { taskId: TaskId, change: ImproveTaskChange },
  messages: [Message.AppliedImproveTaskChange, Message.FailedImproveTaskChange],
  execute: ({ taskId, change }) => saveImproveTask(taskId, change),
})

export const CreateImproveChat = Command.define("CreateImproveChat", {
  args: { taskId: TaskId, retryId: Schema.NullOr(TaskId) },
  messages: [Message.AppliedImproveTaskChange, Message.FailedImproveTaskChange],
  execute: ({ taskId, retryId }) => Effect.gen(function*() {
    const chatId = retryId ?? (yield* SecureRandom.SecureRandom.use((random) => random.uuidV4()))
    return yield* saveImproveTask(taskId, { action: "new_chat", chatId })
  }),
})

export const FetchImproveUsage = Command.define("FetchImproveUsage", {
  args: { chatId: TaskId, version: Schema.Int },
  messages: [Message.ReceivedImproveUsage, Message.FailedImproveUsage],
  execute: ({ chatId, version }) => BrowserApi.use((client) => client.improve.chatUsage({ params: { chatId } })).pipe(
    Effect.timeout("9 seconds"),
    Effect.map((data) => Message.ReceivedImproveUsage({ chatId, version, data })),
    Effect.catch(() => Effect.succeed(Message.FailedImproveUsage({ chatId, version }))),
  ),
})

export const ChangeImproveInput = Command.define("ChangeImproveInput", {
  args: { id: Improvement.fields.id, action: ImproveInputAction, chatId: TaskId, text: Schema.String },
  messages: [Message.AppliedImproveInput, Message.FailedToChangeImprovementQueue],
  execute: ({ id, action, chatId, text }) => BrowserApi.use((client) => client.improve.changeInput({
    params: { id }, payload: { action }, headers: { "x-svipper-intent": "improve" },
  })).pipe(
    Effect.timeout("10 seconds"),
    Effect.map((workspace) => Message.AppliedImproveInput({ workspace, ...(action === "edit" ? { edit: { chatId, text } } : {}) })),
    Effect.catch(() => Effect.succeed(Message.FailedToChangeImprovementQueue({ error: "Could not update the queued message. It may have started." }))),
  ),
})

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
