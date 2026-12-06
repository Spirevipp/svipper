import { and, asc, desc, eq, getColumns, sql } from "drizzle-orm"
import type { EffectSQLiteBunDatabase } from "drizzle-orm/effect-sqlite-bun"
import { Clock, Effect, Layer } from "effect"
import { SecureRandom } from "effect/crypto"

import { agentRunPosition, claimAgentRun, nextAgentRunPosition } from "./agent-queue"
import {
  ImprovementAlreadySubmitted, ImprovementNotFailed, ImprovementNotFound,
  ImprovementControlConflict, ImprovementOrderConflict, ImproveTaskConflict, ChatNotFound, TaskNotFound, ProjectError, cancelledImprovementDetail,
  type Improvement, type ImprovementAction, type ImprovementInput, type ImprovementOrder, type ImprovementOutcome, type ImproveTaskChange, type ImproveInputAction,
} from "./api"
import { CompletionNotification } from "./completion-notification"
import { agentRuns, improveChats, improveTasks, improvements, metadataJobs } from "./schema"
import { Database, mapStorageError } from "./db"
import { queueMetadata, temporaryTitle } from "./metadata-store"
import { projectPermissionResource, type ResolveProject } from "./projects"
import { ImprovementStore, type ImprovementExecution } from "./services"

const readImprovements = (db: Pick<EffectSQLiteBunDatabase, "select">) =>
  db.select({
    ...getColumns(improvements), status: agentRuns.status, queuePosition: agentRunPosition,
    preparing: sql<boolean>`exists (select 1 from ${metadataJobs} where ${metadataJobs.improvementId} = ${improvements.id})`.mapWith(Boolean),
  }).from(improvements)
    .innerJoin(agentRuns, eq(agentRuns.id, improvements.id))

const listImprovements = (db: EffectSQLiteBunDatabase) =>
  readImprovements(db).where(eq(improvements.discarded, false)).orderBy(desc(improvements.id))

const workspace = (db: EffectSQLiteBunDatabase) => Effect.gen(function*() {
  const tasks = yield* db.select().from(improveTasks).orderBy(desc(improveTasks.createdAt), asc(improveTasks.id))
  const chats = yield* db.select({
    id: improveChats.id, taskId: improveChats.taskId, createdAt: improveChats.createdAt,
    model: improveChats.model, title: improveChats.title, context: improveChats.context,
  }).from(improveChats).orderBy(asc(improveChats.createdAt), asc(improveChats.id))
  const requests = yield* listImprovements(db)
  const firstRun = new Map<string, Improvement>()
  // The first prompt supplies the automatic title until a user names the chat.
  for (const run of requests) if (run.chatId !== null) firstRun.set(run.chatId, run)
  const byTask = Map.groupBy(chats, ({ taskId }) => taskId)
  return { requests, tasks: tasks.map(({ id, title, description, complete, project }) => ({
    id, title: title ?? firstRun.get(id)?.title ?? temporaryTitle(description, 110), description, complete, project,
    chats: (byTask.get(id) ?? []).map(({ taskId, ...chat }) => ({ ...chat, title: chat.title ?? firstRun.get(chat.id)?.title ?? null })),
  })) }
})

const readChatTask = (db: EffectSQLiteBunDatabase, chatId: string) =>
  db.select({ chat: improveChats, task: improveTasks }).from(improveChats)
    .innerJoin(improveTasks, eq(improveTasks.id, improveChats.taskId)).where(eq(improveChats.id, chatId)).get()

const taskBusy = (db: EffectSQLiteBunDatabase, taskId: string) =>
  db.select({ id: improvements.id }).from(improvements).innerJoin(improveChats, eq(improveChats.id, improvements.chatId))
    .innerJoin(agentRuns, eq(agentRuns.id, improvements.id))
    .where(and(eq(improveChats.taskId, taskId), sql`${agentRuns.status} <> 'done'`)).limit(1).get()
    .pipe(Effect.map((run) => run !== undefined))

const changeTask = (db: EffectSQLiteBunDatabase, id: string, change: ImproveTaskChange) =>
  db.transaction((tx) => Effect.gen(function*() {
    const task = yield* tx.select().from(improveTasks).where(eq(improveTasks.id, id)).get()
    if (task === undefined) return yield* new TaskNotFound({ id })
    if (change.action === "complete") {
      if (change.value && (yield* taskBusy(tx, id))) return yield* new ImproveTaskConflict({})
      yield* tx.update(improveTasks).set({ complete: change.value }).where(eq(improveTasks.id, id))
    } else if (change.action === "new_chat") {
      const owned = yield* readChatTask(tx, change.chatId)
      if (owned?.task.id === id) return { workspace: yield* workspace(tx), completed: false }
      if (owned !== undefined || task.complete) return yield* new ImproveTaskConflict({})
      const summaries = yield* tx.select({ chatId: improveChats.id, summary: improvements.detail })
        .from(improvements).innerJoin(improveChats, eq(improveChats.id, improvements.chatId))
        .where(and(eq(improveChats.taskId, id), eq(improvements.outcome, "succeeded"))).orderBy(desc(improvements.id))
      const latest = new Map<string, string>()
      for (const { chatId, summary } of summaries) if (summary && !latest.has(chatId)) latest.set(chatId, summary.slice(0, 2000))
      yield* tx.insert(improveChats).values({
        id: change.chatId, taskId: id, createdAt: yield* Clock.currentTimeMillis,
        context: { description: task.description, summaries: [...latest].slice(0, 12).map(([chatId, summary]) => ({ chatId, summary })) },
      })
    } else if (change.action === "rename" && change.chatId === undefined) {
      yield* tx.update(improveTasks).set({ title: change.title }).where(eq(improveTasks.id, id))
    } else {
      const chatId = change.chatId!
      const owned = yield* readChatTask(tx, chatId)
      if (owned?.task.id !== id) return yield* new ChatNotFound({ chatId })
      yield* tx.update(improveChats).set(change.action === "rename" ? { title: change.title } : { model: change.model }).where(eq(improveChats.id, chatId))
    }
    return { workspace: yield* workspace(tx), completed: change.action === "complete" && change.value && !task.complete }
  }))

const insertImprovement = Effect.fn("insertImprovement")(function*(
  tx: Pick<EffectSQLiteBunDatabase, "insert">,
  input: ImprovementInput,
  retryOf: number | null = null,
  title: string | null = null,
) {
  const run = yield* tx.insert(agentRuns).values({ kind: "BUILD", position: nextAgentRunPosition }).returning().get()
  if (run?.position == null) return yield* Effect.die("Improve queue insert did not return a position")
  const queuedAt = yield* Clock.currentTimeMillis
  const request = yield* tx.insert(improvements).values({
    ...input, id: run.id, queuedAt, retryOf, title: title ?? temporaryTitle(input.prompt, 110),
  }).returning().get()
  if (request === undefined) return yield* Effect.die("Improve request insert did not return a row")
  if (title === null) yield* queueMetadata(tx, { kind: "improve_title", improvementId: run.id })
  return { ...request, status: run.status, queuePosition: run.position, preparing: title === null } satisfies Improvement
})

const enqueueImprovement = (db: EffectSQLiteBunDatabase, input: ImprovementInput, resolveProject?: ResolveProject) =>
  db.transaction((tx) => Effect.gen(function*() {
    const existing = yield* readImprovements(tx).where(eq(improvements.requestId, input.requestId)).get()
    if (existing !== undefined) {
      if (existing.chatId !== (input.chatId ?? input.requestId)
        || existing.prompt !== input.prompt || existing.delivery !== (input.delivery ?? "queue")
        || existing.model?.providerID !== input.model?.providerID
        || existing.model?.id !== input.model?.id || existing.model?.variant !== input.model?.variant
        || (input.chatId === undefined && (existing.project?.name !== input.project?.name || existing.project?.directory !== input.project?.directory))) {
        return yield* new ImprovementAlreadySubmitted({})
      }
      return existing
    }
    if (input.chatId !== undefined) {
      const owned = yield* readChatTask(tx, input.chatId)
      if (owned === undefined) return yield* new ChatNotFound({ chatId: input.chatId })
      if (owned.task.complete || input.project !== undefined) return yield* new ImproveTaskConflict({})
      const prior = yield* tx.select({ id: improvements.id }).from(improvements).where(eq(improvements.chatId, input.chatId)).limit(1).get()
      return yield* insertImprovement(tx, {
        ...input, ...(owned.task.project === null ? {} : { project: owned.task.project }),
      }, null, prior === undefined ? null : temporaryTitle(input.prompt, 110))
    }
    if (input.project !== undefined) {
      const selected = yield* (resolveProject?.(input.project.name) ?? Effect.succeed(null))
      if (selected?.directory !== input.project.directory) {
        return yield* new ProjectError({ message: "The project folder changed. Review the project again before queueing this request." })
      }
      if (projectPermissionResource(selected.directory) === null) {
        return yield* new ProjectError({ message: "Choose a project subfolder with a path OpenCode can grant access to." })
      }
    }
    const createdAt = yield* Clock.currentTimeMillis
    yield* tx.insert(improveTasks).values({ id: input.requestId, description: input.prompt, project: input.project, createdAt })
    yield* tx.insert(improveChats).values({ id: input.requestId, taskId: input.requestId, model: input.model, createdAt })
    return yield* insertImprovement(tx, { ...input, chatId: input.requestId })
  }))

const retryImprovement = (db: EffectSQLiteBunDatabase, id: number, newId: Effect.Effect<string>) =>
  db.transaction((tx) => Effect.gen(function*() {
    const original = yield* readImprovements(tx).where(eq(improvements.id, id)).get()
    if (original === undefined) return yield* new ImprovementNotFound({ id })
    if (original.status !== "done" || original.outcome !== "failed") {
      return yield* new ImprovementNotFailed({ id })
    }
    const existing = yield* readImprovements(tx).where(eq(improvements.retryOf, id)).get()
    if (existing !== undefined) return existing
    if (original.chatId !== null && (yield* readChatTask(tx, original.chatId))?.task.complete) return yield* new ImprovementNotFailed({ id })

    const requestId = yield* newId
    return yield* insertImprovement(tx, {
      requestId, prompt: original.prompt, model: original.model, ...(original.project === null ? {} : { project: original.project }),
      ...(original.chatId === null ? {} : { chatId: original.chatId }),
    }, id, original.title)
  }))

const claimImprovement = (db: EffectSQLiteBunDatabase) =>
  db.transaction((tx) => Effect.gen(function*() {
    const run = yield* claimAgentRun(tx, "BUILD", "improve")
    if (run === null) return null
    const request = yield* readImprovements(tx).where(eq(improvements.id, run.id)).get()
    if (request === undefined) return yield* Effect.die("Claimed Improve request was missing")
    const chat = request.chatId === null ? undefined : (yield* readChatTask(tx, request.chatId))?.chat
    return { ...request, chatSessionId: chat?.sessionId ?? null, chatContext: chat?.context ?? null } satisfies ImprovementExecution
  }))

const recordImprovementSession = (db: EffectSQLiteBunDatabase, id: number, sessionId: string) =>
  db.transaction((tx) => Effect.gen(function*() {
    const run = yield* tx.update(improvements).set({ sessionId }).where(eq(improvements.id, id)).returning({ chatId: improvements.chatId }).get()
    if (run?.chatId != null) yield* tx.update(improveChats).set({ sessionId }).where(eq(improveChats.id, run.chatId))
  }))

const readControl = (db: EffectSQLiteBunDatabase, id: number) =>
  db.select({ control: improvements.control }).from(improvements).where(eq(improvements.id, id)).get().pipe(
    Effect.map((row) => row?.control ?? null),
  )

const controlImprovement = (db: EffectSQLiteBunDatabase, id: number, action: ImprovementAction) =>
  db.transaction((tx) => Effect.gen(function*() {
    const run = yield* readImprovements(tx).where(eq(improvements.id, id)).get()
    if (run === undefined || run.discarded) return yield* new ImprovementNotFound({ id })
    if (run.status === "queued" && run.steeringOf !== null) return yield* new ImprovementControlConflict({ id })
    const stopped = run.status === "done" && run.outcome === "stopped"
    if (action === "start" && stopped) {
      if (run.chatId !== null && (yield* readChatTask(tx, run.chatId))?.task.complete) return yield* new ImprovementControlConflict({ id })
      const resumed = yield* tx.update(agentRuns).set({ status: "queued", position: nextAgentRunPosition })
        .where(eq(agentRuns.id, id)).returning({ position: agentRuns.position }).get()
      if (resumed?.position == null) return yield* Effect.die("Restart did not assign a queue position")
      const reset = { control: null, outcome: null, detail: null, finishedAt: null }
      yield* tx.update(improvements).set(reset).where(eq(improvements.id, id))
      return { ...run, ...reset, status: "queued", queuePosition: resumed.position } satisfies Improvement
    }
    if (action === "cancel" && (run.status === "queued" || stopped)) {
      const finishedAt = yield* Clock.currentTimeMillis
      const result = {
        control: null, outcome: "cancelled",
        detail: stopped || run.sessionId !== null ? cancelledImprovementDetail : "Cancelled while queued.",
        finishedAt,
      } as const
      yield* tx.update(improvements).set(result).where(eq(improvements.id, id))
      yield* tx.update(agentRuns).set({ status: "done" }).where(eq(agentRuns.id, id))
      yield* tx.delete(metadataJobs).where(eq(metadataJobs.improvementId, id))
      return { ...run, ...result, status: "done", preparing: false } satisfies Improvement
    }
    if (run.status === "running" && action !== "start" && (run.control !== "cancel" || action === "cancel")) {
      yield* tx.update(improvements).set({ control: action }).where(eq(improvements.id, id))
      return { ...run, control: action }
    }
    return yield* new ImprovementControlConflict({ id })
  }))

const reorderImprovements = (db: EffectSQLiteBunDatabase, { expected, order }: ImprovementOrder) =>
  db.transaction((tx) => Effect.gen(function*() {
    const queued = yield* readImprovements(tx).where(and(eq(agentRuns.status, "queued"), sql`${improvements.steeringOf} is null`))
      .orderBy(asc(agentRunPosition), asc(improvements.id))
    const byId = new Map(queued.map((run) => [run.id, run]))
    if (queued.length !== expected.length || queued.some((run, index) => run.id !== expected[index])
        || order.length !== queued.length || new Set(order).size !== queued.length
        || order.some((id) => !byId.has(id))) {
      return yield* new ImprovementOrderConflict({})
    }

    // Reassign only the queued Improve slots in the shared BUILD queue.
    const reordered: Improvement[] = []
    for (const [index, id] of order.entries()) {
      const run = byId.get(id)!
      const queuePosition = queued[index]!.queuePosition
      if (queuePosition !== run.queuePosition) {
        yield* tx.update(agentRuns).set({ position: queuePosition }).where(eq(agentRuns.id, id))
      }
      reordered.push({ ...run, queuePosition })
    }
    return reordered
  }))

const changeInput = (db: EffectSQLiteBunDatabase, id: number, action: typeof ImproveInputAction.Type) =>
  db.transaction((tx) => Effect.gen(function*() {
    const run = yield* readImprovements(tx).where(eq(improvements.id, id)).get()
    if (run === undefined) return yield* new ImprovementNotFound({ id })
    if (run.discarded && action !== "steer") return yield* workspace(tx)
    if (run.status !== "queued" || run.steeringOf !== null || run.sessionId !== null) return yield* new ImprovementControlConflict({ id })
    if (action === "steer") {
      yield* tx.update(improvements).set({ delivery: "steer" }).where(eq(improvements.id, id))
    } else {
      yield* tx.update(improvements).set({ discarded: true }).where(eq(improvements.id, id))
      yield* tx.update(agentRuns).set({ status: "done" }).where(eq(agentRuns.id, id))
      yield* tx.delete(metadataJobs).where(eq(metadataJobs.improvementId, id))
    }
    return yield* workspace(tx)
  }))

const takeSteer = (db: EffectSQLiteBunDatabase, request: ImprovementExecution) =>
  db.transaction((tx) => Effect.gen(function*() {
    if (request.chatId == null) return null
    const current = yield* readImprovements(tx).where(eq(improvements.id, request.id)).get()
    if (current?.status !== "running" || current.control !== null || current.sessionId === null) return null
    const candidates = yield* readImprovements(tx).where(and(
      eq(improvements.chatId, request.chatId), eq(improvements.delivery, "steer"), eq(agentRuns.status, "queued"),
      sql`${improvements.steeringOf} is null and ${improvements.sessionId} is null`,
    )).orderBy(asc(agentRunPosition), asc(improvements.id))
    // Steering joins the running session and uses its model. A different model waits for the next turn.
    const next = candidates.find(({ model }) => model?.id === current.model?.id
      && model?.providerID === current.model?.providerID && model?.variant === current.model?.variant)
    if (next === undefined) return null
    const binding = { steeringOf: current.id, sessionId: current.sessionId }
    yield* tx.update(improvements).set(binding).where(eq(improvements.id, next.id))
    return { ...next, ...binding }
  }))

const finishImprovement = (
  db: EffectSQLiteBunDatabase,
  id: number,
  outcome: ImprovementOutcome,
  detail: string,
  steered?: ReadonlyMap<number, string>,
) => db.transaction((tx) => Effect.gen(function*() {
  const finishedAt = yield* Clock.currentTimeMillis
  const request = yield* readImprovements(tx).where(eq(improvements.id, id)).get()
  if (request?.status !== "running") return null
  const result = outcome === "stopped" && request.control === "cancel"
    ? { outcome: "cancelled", detail: cancelledImprovementDetail } as const
    : { outcome, detail }
  yield* tx.update(improvements).set({ ...result, finishedAt, control: null }).where(eq(improvements.id, id))
  const joined = yield* tx.select({ id: improvements.id }).from(improvements).where(eq(improvements.steeringOf, id))
  for (const input of joined) {
    const reply = steered?.get(input.id)
    const delivered = result.outcome === "succeeded" && reply !== undefined
    yield* tx.update(improvements).set({
      outcome: delivered ? "succeeded" : "interrupted", finishedAt,
      detail: delivered ? reply || null : "The running turn ended before this steered message could finish.",
    }).where(eq(improvements.id, input.id))
    yield* tx.update(agentRuns).set({ status: "done" }).where(eq(agentRuns.id, input.id))
  }
  yield* tx.update(agentRuns).set({ status: "done" })
    .where(and(eq(agentRuns.id, id), eq(agentRuns.status, "running")))
  return result.outcome
}))

export const improvementStoreLayer = Layer.effect(ImprovementStore, Effect.gen(function*() {
  const db = yield* Database
  const notify = yield* CompletionNotification
  const random = yield* SecureRandom.SecureRandom
  const newId = random.uuidV4()
  return ImprovementStore.of({
    list: mapStorageError(listImprovements(db)),
    workspace: mapStorageError(db.transaction(workspace)),
    changeTask: (id, change) => mapStorageError(changeTask(db, id, change)).pipe(
      Effect.tap(({ completed }) => completed ? notify("An Improve task was marked complete.") : Effect.void),
      Effect.map(({ workspace }) => workspace),
    ),
    enqueue: (input, resolveProject) => mapStorageError(enqueueImprovement(db, input, resolveProject)),
    retry: (id) => mapStorageError(retryImprovement(db, id, newId)),
    control: (id, action) => mapStorageError(controlImprovement(db, id, action)),
    readControl: (id) => mapStorageError(readControl(db, id)),
    changeInput: (id, action) => mapStorageError(changeInput(db, id, action)),
    takeSteer: (request) => mapStorageError(takeSteer(db, request)),
    reorder: (order) => mapStorageError(reorderImprovements(db, order)),
    claim: mapStorageError(claimImprovement(db)),
    recordSession: (id, sessionId) => mapStorageError(recordImprovementSession(db, id, sessionId)),
    finish: (id, outcome, detail, steered) => mapStorageError(finishImprovement(db, id, outcome, detail, steered)).pipe(
      Effect.tap((savedOutcome) => {
        switch (savedOutcome) {
          case "succeeded": return notify("An Improve reply is ready.")
          case "failed": return notify("An Improve run needs attention.")
          default: return Effect.void
        }
      }),
      Effect.map((savedOutcome) => savedOutcome !== null),
    ),
  })
}))
