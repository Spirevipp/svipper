import { and, asc, eq, inArray, sql } from "drizzle-orm"
import type { EffectSQLiteBunDatabase } from "drizzle-orm/effect-sqlite-bun"
import { Clock, Effect, Layer } from "effect"
import { SecureRandom } from "effect/crypto"

import { InvalidPrerequisites, TaskConflict, TaskNotFound, type Task, type TaskInput } from "./api"
import { taskDependencies, taskTags, tasks } from "./schema"
import { Database, mapStorageError } from "./db"
import { TaskStore } from "./services"

type TaskReader = Pick<EffectSQLiteBunDatabase, "select">
type TaskRow = typeof tasks.$inferSelect

const toTask = (row: TaskRow, tags: readonly string[], prerequisites: readonly string[]): Task => ({
  ...row,
  tags: tags.toSorted(),
  prerequisiteIds: prerequisites.toSorted(),
})

const readTasks = Effect.fn("readTasks")(function*(db: TaskReader, id?: string) {
  const rows = yield* db.select().from(tasks)
    .where(id === undefined ? undefined : eq(tasks.id, id))
    .orderBy(asc(tasks.createdAt), asc(tasks.id))
  if (rows.length === 0) return []

  const tags = yield* db.select().from(taskTags)
    .where(id === undefined ? undefined : eq(taskTags.taskId, id))
  const prerequisites = yield* db.select().from(taskDependencies)
    .where(id === undefined ? undefined : eq(taskDependencies.taskId, id))
  const tagsByTask = Map.groupBy(tags, (tag) => tag.taskId)
  const prerequisitesByTask = Map.groupBy(prerequisites, (dependency) => dependency.taskId)

  return rows.map((row) => toTask(
    row,
    tagsByTask.get(row.id)?.map(({ tag }) => tag) ?? [],
    prerequisitesByTask.get(row.id)?.map(({ prerequisiteId }) => prerequisiteId) ?? [],
  ))
})

const listTasks = (db: EffectSQLiteBunDatabase) => db.transaction((tx) => readTasks(tx))

const getTask = (db: EffectSQLiteBunDatabase, id: string) =>
  db.transaction((tx) => Effect.gen(function*() {
    const [task] = yield* readTasks(tx, id)
    if (task === undefined) return yield* new TaskNotFound({ id })
    return task
  }))

const saveTask = (
  db: EffectSQLiteBunDatabase,
  input: TaskInput,
  newId: Effect.Effect<string>,
  edit?: { readonly id: string; readonly revision: number },
) => db.transaction((tx) => Effect.gen(function*() {
  const id = edit?.id ?? (yield* newId)
  const now = yield* Clock.currentTimeMillis
  const values = {
    title: input.title,
    description: input.description,
    status: input.status,
    priority: input.priority,
    updatedAt: now,
  }
  const row = edit === undefined
    ? yield* tx.insert(tasks).values({ ...values, id, createdAt: now }).returning().get()
    : yield* tx.update(tasks).set({ ...values, revision: edit.revision + 1 })
      .where(and(eq(tasks.id, id), eq(tasks.revision, edit.revision))).returning().get()
  if (row === undefined) {
    if (edit === undefined) return yield* Effect.die("Task insert did not return a row")
    const existing = yield* tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, id)).get()
    if (existing === undefined) return yield* new TaskNotFound({ id })
    return yield* new TaskConflict({ reason: "stale" })
  }

  const tags = [...new Map(input.tags.map((tag) => [tag.toLowerCase(), tag])).values()]
  const prerequisites = [...new Set(input.prerequisiteIds)]
  if (prerequisites.length > 0) {
    const existing = yield* tx.select({ id: tasks.id }).from(tasks).where(inArray(tasks.id, prerequisites))
    const known = new Set(existing.map((task) => task.id))
    const missing = prerequisites.filter((prerequisiteId) => !known.has(prerequisiteId))
    if (missing.length > 0) return yield* new InvalidPrerequisites({ ids: missing })

    // A new prerequisite must never reach the edited task via its own prerequisites.
    const cycle = yield* tx.get(sql`
      WITH RECURSIVE ancestry(id) AS (
        SELECT ${tasks.id} FROM ${tasks} WHERE ${inArray(tasks.id, prerequisites)}
        UNION
        SELECT ${taskDependencies.prerequisiteId}
        FROM ${taskDependencies} JOIN ancestry ON ${taskDependencies.taskId} = ancestry.id
      )
      SELECT id FROM ancestry WHERE id = ${id} LIMIT 1
    `)
    if (cycle !== undefined) return yield* new TaskConflict({ reason: "cycle" })
  }

  if (edit !== undefined) {
    yield* tx.delete(taskTags).where(eq(taskTags.taskId, id))
    yield* tx.delete(taskDependencies).where(eq(taskDependencies.taskId, id))
  }
  if (tags.length > 0) yield* tx.insert(taskTags).values(tags.map((tag) => ({ taskId: id, tag })))
  if (prerequisites.length > 0) {
    yield* tx.insert(taskDependencies).values(prerequisites.map((prerequisiteId) => ({ taskId: id, prerequisiteId })))
  }
  return toTask(row, tags, prerequisites)
}))

const removeTask = (db: EffectSQLiteBunDatabase, id: string, revision: number) =>
  db.transaction((tx) => Effect.gen(function*() {
    const task = yield* tx.select({ revision: tasks.revision }).from(tasks).where(eq(tasks.id, id)).get()
    if (task === undefined) return yield* new TaskNotFound({ id })
    if (task.revision !== revision) return yield* new TaskConflict({ reason: "stale" })

    const incomingLink = eq(taskDependencies.prerequisiteId, id)
    const dependentIds = tx.select({ id: taskDependencies.taskId }).from(taskDependencies).where(incomingLink)
    const now = yield* Clock.currentTimeMillis
    yield* tx.update(tasks).set({ revision: sql`${tasks.revision} + 1`, updatedAt: now })
      .where(inArray(tasks.id, dependentIds))
    yield* tx.delete(taskDependencies).where(incomingLink)
    yield* tx.delete(tasks).where(eq(tasks.id, id))
  }))

export const taskStoreLayer = Layer.effect(TaskStore, Effect.gen(function*() {
  const db = yield* Database
  const random = yield* SecureRandom.SecureRandom
  const newId = random.uuidV4()
  return TaskStore.of({
    list: mapStorageError(listTasks(db)),
    get: (id) => mapStorageError(getTask(db, id)),
    create: (input) => mapStorageError(saveTask(db, input, newId)).pipe(Effect.catchTag("TaskNotFound", Effect.die)),
    update: (input, edit) => mapStorageError(saveTask(db, input, newId, edit)),
    remove: (id, revision) => mapStorageError(removeTask(db, id, revision)),
  })
}))
