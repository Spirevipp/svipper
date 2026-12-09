import { and, eq } from "drizzle-orm"
import { Context, Effect, Layer } from "effect"

import { ChatNotFound, type ChatKind, type ChatTranscript, type ChatUsage } from "./api"
import { Database, mapStorageError } from "./db"
import { OpenCodeHost } from "./opencode-host"
import { improveChats, taskChats, tasks } from "./schema"
import type { OpenCodeError, StorageError } from "./services"

export class ChatUsageReader extends Context.Service<ChatUsageReader, {
  readonly read: (taskId: string, chatId: string) => Effect.Effect<ChatUsage | null, ChatNotFound | OpenCodeError | StorageError>
  readonly readImprove: (chatId: string) => Effect.Effect<ChatUsage | null, ChatNotFound | OpenCodeError | StorageError>
  readonly transcript: (kind: ChatKind, chatId: string, from?: string) => Effect.Effect<ChatTranscript, ChatNotFound | OpenCodeError | StorageError>
}>()("svipper/ChatUsageReader") {}

export const chatUsageLayer = (root: string) => Layer.effect(ChatUsageReader, Effect.gen(function*() {
  const db = yield* Database
  const host = yield* OpenCodeHost
  const taskChat = (chatId: string, taskId?: string) => mapStorageError(db.select({
    sessionId: taskChats.sessionId, worktreeDirectory: taskChats.worktreeDirectory, project: tasks.project,
  }).from(taskChats).innerJoin(tasks, eq(tasks.id, taskChats.taskId))
    .where(and(eq(taskChats.id, chatId), taskId === undefined ? undefined : eq(taskChats.taskId, taskId))).get()).pipe(
    Effect.map((chat) => chat === undefined ? undefined : {
      sessionId: chat.sessionId, directory: chat.worktreeDirectory ?? chat.project?.directory ?? root,
    }),
  )
  const improveChat = (chatId: string) => mapStorageError(db.select({ sessionId: improveChats.sessionId })
    .from(improveChats).where(eq(improveChats.id, chatId)).get()).pipe(
    Effect.map((chat) => chat === undefined ? undefined : { sessionId: chat.sessionId, directory: root }),
  )
  return ChatUsageReader.of({
    transcript: (kind, chatId, from) => Effect.gen(function*() {
      const chat = yield* (kind === "task" ? taskChat(chatId) : improveChat(chatId))
      if (chat === undefined) return yield* new ChatNotFound({ chatId })
      if (chat.sessionId === null) return []
      const location = yield* host.shared(chat.directory)
      return yield* location.chatTranscript(chat.sessionId, kind, chatId, from)
    }),
    readImprove: (chatId) => Effect.gen(function*() {
      const chat = yield* improveChat(chatId)
      if (chat === undefined) return yield* new ChatNotFound({ chatId })
      if (chat.sessionId === null) return null
      const location = yield* host.shared(chat.directory)
      return yield* location.chatUsage(chat.sessionId)
    }),
    read: (taskId, chatId) => Effect.gen(function*() {
      const chat = yield* taskChat(chatId, taskId)
      if (chat === undefined) return yield* new ChatNotFound({ chatId })
      if (chat.sessionId === null) return null
      const location = yield* host.shared(chat.directory)
      return yield* location.chatUsage(chat.sessionId)
    }),
  })
}))
