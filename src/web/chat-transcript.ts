import { modes } from "./access"
import { Effect, Schema, Stream } from "effect"
import { Command, Subscription } from "foldkit"

import { ChatKind, TaskId } from "../api"
import { Message, type Model } from "./model"
import { BrowserApi } from "./services"

const target = (model: Model) => {
  if (!modes.agents) return null
  const { thread, improve, page } = model
  if (page === "tasks" && thread?.loadState === "ready" && thread.chatId !== null) {
    return { kind: "task" as const, chatId: thread.chatId, active: thread.turnState === "running" || thread.turnState === "queued" }
  }
  if (page === "improve" && improve.selected !== null) {
    const { chatId } = improve.selected
    return { kind: "improve" as const, chatId, active: improve.requests.some((run) => run.chatId === chatId && run.status !== "done") }
  }
  return null
}

const FetchChatTranscript = Command.define("FetchChatTranscript", {
  args: { kind: ChatKind, chatId: TaskId, from: Schema.optionalKey(Schema.String), version: Schema.Int },
  messages: [Message.ReceivedChatTranscript],
  execute: ({ kind, chatId, from, version }) => BrowserApi.use((client) => client.chatTranscript.read({
    params: { kind, chatId }, query: from === undefined ? {} : { from },
  })).pipe(
    Effect.timeout("10 seconds"),
    Effect.map((data) => Message.ReceivedChatTranscript({ version, data })),
    Effect.catch(() => Effect.succeed(Message.ReceivedChatTranscript({ version, data: null }))),
  ),
})

export const refreshChatTranscript = (model: Model, force: boolean) => {
  const current = target(model)
  if (current === null) return { model }
  const { kind, chatId } = current
  const { chatTranscript } = model
  const sameChat = chatTranscript.kind === kind && chatTranscript.chatId === chatId
  if (sameChat && chatTranscript.loading && !force) return { model }
  const data = sameChat ? chatTranscript.data : []
  const from = data.at(-1)?.inputId
  const version = chatTranscript.version + 1
  return {
    model: { ...model, chatTranscript: { kind, chatId, data, version, loading: true, failed: false } },
    commands: [FetchChatTranscript({ kind, chatId, version, ...(from === undefined ? {} : { from }) })],
  }
}

export const receiveChatTranscript = (model: Model, message: Extract<Message, { _tag: "ReceivedChatTranscript" }>) => {
  const { chatTranscript } = model
  if (message.version !== chatTranscript.version) return { model }
  const anchor = chatTranscript.data.at(-1)?.inputId
  const data = anchor !== undefined && message.data?.[0]?.inputId === anchor
    ? [...chatTranscript.data.slice(0, -1), ...message.data]
    : message.data ?? chatTranscript.data
  return { model: { ...model, chatTranscript: { ...chatTranscript, data, loading: false, failed: message.data === null } } }
}

export const visibleChatTranscript = (model: Model, kind: ChatKind, chatId: string | null) => {
  const { chatTranscript } = model
  return chatTranscript.kind === kind && chatTranscript.chatId === chatId ? chatTranscript : null
}

export const chatTranscriptSubscriptions = Subscription.make<Model, Message>()((entry) => ({
  chatTranscript: entry({ chat: Schema.NullOr(Schema.Struct({ kind: ChatKind, chatId: TaskId, active: Schema.Boolean })) }, {
    modelToDependencies: (model) => ({ chat: target(model) }),
    dependenciesToStream: ({ chat }) => chat === null ? Stream.empty : Stream.concat(
      Stream.succeed(Message.RefreshChatTranscript({ force: true })),
      chat.active ? Stream.tick("1 second").pipe(Stream.drop(1), Stream.map(() => Message.RefreshChatTranscript({ force: false }))) : Stream.empty,
    ),
  }),
}))
