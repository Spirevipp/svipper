import { test } from "bun:test"
import { Effect, Layer } from "effect"
import { HttpServer } from "effect/http"
import { HttpApiTest } from "effect/http-api"
import assert from "node:assert/strict"

import { Api, TaskConflict, type Task } from "./api"
import { TaskHandlers } from "./http-handlers"
import { Projects } from "./projects"
import { OpenCodeSettingsService, ProviderSettingsStore, TaskStore } from "./services"

test("task handlers use an injected store and preserve typed HTTP conflicts without a listener", async () => {
  const task: Task = {
    id: "68998f74-88c2-4cb9-b8ee-5babc92d642c", title: "Review the graph", description: "",
    status: "todo", priority: "normal", tags: [], prerequisiteIds: [], sourceTaskId: null, revision: 1, createdAt: 0, updatedAt: 0,
  }
  const handlers = TaskHandlers.pipe(Layer.provide([Layer.mock(TaskStore, {
    list: Effect.succeed([task]),
    update: (_, edit) => Effect.gen(function*() {
      assert.deepEqual(edit, { id: task.id, revision: 1 })
      return yield* new TaskConflict({ reason: "cycle" })
    }),
  }), Layer.mock(OpenCodeSettingsService, {}), Layer.mock(ProviderSettingsStore, {}), Layer.mock(Projects, {})]))

  await Effect.runPromise(Effect.gen(function*() {
    const client = yield* HttpApiTest.groups(Api, ["tasks"])
    assert.deepEqual(yield* client.tasks.list(), [task])
    const { id, createdAt: _createdAt, updatedAt: _updatedAt, ...payload } = task
    const error = yield* Effect.flip(client.tasks.update({ params: { id }, payload }))
    assert.ok(error instanceof TaskConflict)
    assert.equal(error.reason, "cycle")
  }).pipe(Effect.scoped, Effect.provide([handlers, HttpServer.layerServices])))
})
