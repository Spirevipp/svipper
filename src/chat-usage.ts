import { and, eq } from "drizzle-orm"
import { Context, Effect, Layer } from "effect"

import { ChatNotFound, type ChatUsage } from "./api"
import { Database, mapStorageError } from "./db"
import { OpenCodeHost } from "./opencode-host"
import { improveChats, taskChats, tasks } from "./schema"
import type { OpenCodeError, StorageError } from "./services"

export class ChatUsageReader extends Context.Service<ChatUsageReader, {
  readonly read: (taskId: string, chatId: string) => Effect.Effect<ChatUsage | null, ChatNotFound | OpenCodeError | StorageError>
  readonly readImprove: (chatId: string) => Effect.Effect<ChatUsage | null, ChatNotFound | OpenCodeError | StorageError>
}>()("svipper/ChatUsageReader") {}

export const chatUsageLayer = (root: string) => Layer.effect(ChatUsageReader, Effect.gen(function*() {
  const db = yield* Database
  const host = yield* OpenCodeHost
  return ChatUsageReader.of({
    readImprove: (chatId) => Effect.gen(function*() {
      const chat = yield* mapStorageError(db.select({ sessionId: improveChats.sessionId })
        .from(improveChats).where(eq(improveChats.id, chatId)).get())
      if (chat === undefined) return yield* new ChatNotFound({ chatId })
      if (chat.sessionId === null) return null
      const location = yield* host.shared(root)
      return yield* location.chatUsage(chat.sessionId)
    }),
    read: (taskId, chatId) => Effect.gen(function*() {
      const chat = yield* mapStorageError(db.select({
        sessionId: taskChats.sessionId, worktreeDirectory: taskChats.worktreeDirectory, project: tasks.project,
      }).from(taskChats).innerJoin(tasks, eq(tasks.id, taskChats.taskId))
        .where(and(eq(taskChats.taskId, taskId), eq(taskChats.id, chatId))).get())
      if (chat === undefined) return yield* new ChatNotFound({ chatId })
      if (chat.sessionId === null) return null
      const location = yield* host.shared(chat.worktreeDirectory ?? chat.project?.directory ?? root)
      return yield* location.chatUsage(chat.sessionId)
    }),
  })
}))
