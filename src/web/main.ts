import { BrowserKeyValueStore } from "@effect/platform-browser"
import { Effect, Schema } from "effect"
import { HttpApiClient } from "effect/http-api"
import { KeyValueStore } from "effect/persistence"
import { Command, Http, type Runtime, type Update } from "foldkit"

import { Api, InvalidPrerequisites, TaskConflict, TaskInput, TaskNotFound } from "../api"
import { Draft, Message, Model, taskDraft, Theme } from "./model"
export { Message, Model } from "./model"
export { view } from "./view"

const themeKey = "svipper-theme"
export const Flags = Schema.Struct({ theme: Theme })
type Flags = typeof Flags.Type

export const flags: Effect.Effect<Flags> = Effect.gen(function*() {
  const store = yield* KeyValueStore.KeyValueStore
  const theme = yield* store.get(themeKey)
  return { theme: theme === "light" ? "light" as const : "dark" as const }
}).pipe(
  Effect.catch(() => Effect.succeed({ theme: "dark" as const })),
  Effect.provide(BrowserKeyValueStore.layerLocalStorage),
)

const StoreTheme = Command.define("StoreTheme", {
  args: { theme: Theme },
  messages: [Message.StoredTheme],
  execute: ({ theme }) => Effect.gen(function*() {
    const store = yield* KeyValueStore.KeyValueStore
    yield* store.set(themeKey, theme)
  }).pipe(
    Effect.ignore,
    Effect.as(Message.StoredTheme()),
    Effect.provide(BrowserKeyValueStore.layerLocalStorage),
  ),
})

const FetchTasks = Command.define("FetchTasks", {
  messages: [Message.ReceivedTasks, Message.FailedToLoadTasks],
  execute: Effect.gen(function*() {
    const client = yield* HttpApiClient.make(Api)
    return Message.ReceivedTasks({ tasks: yield* client.tasks.list() })
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.catch(() => Effect.succeed(Message.FailedToLoadTasks())),
    Effect.provide(Http.layer),
  ),
})

const SaveTask = Command.define("SaveTask", {
  args: { draft: Draft },
  messages: [Message.SavedTask, Message.FailedToSaveTask],
  execute: ({ draft }) => Effect.gen(function*() {
    const payload = yield* Schema.decodeUnknownEffect(TaskInput)({
      title: draft.title,
      description: draft.description,
      status: draft.status,
      priority: draft.priority,
      tags: draft.tags.split(",").map((tag) => tag.trim()).filter(Boolean),
      prerequisiteIds: draft.prerequisiteIds,
    })
    const client = yield* HttpApiClient.make(Api)
    const task = draft.id === null
      ? yield* client.tasks.create({ payload })
      : yield* client.tasks.update({
        params: { id: draft.id },
        payload: { ...payload, revision: draft.revision },
      })
    return Message.SavedTask({ task })
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.catch((error) => {
      let message = "Could not confirm the save. Refresh the graph to check the server state."
      if (error instanceof TaskConflict) {
        message = error.reason === "cycle"
          ? "That prerequisite would create a dependency cycle."
          : "This task changed elsewhere. Copy any edits you want to keep, discard the draft, and refresh."
      } else if (error instanceof InvalidPrerequisites) {
        message = "A selected prerequisite no longer exists. Refresh the graph and update the selection."
      } else if (error instanceof TaskNotFound) {
        message = "This task no longer exists. Refresh the graph."
      } else if (Schema.isSchemaError(error)) {
        message = error.message
      }
      return Effect.succeed(Message.FailedToSaveTask({ message }))
    }),
    Effect.provide(Http.layer),
  ),
})

export const init: Runtime.ApplicationInit<Model, Message, Flags> = ({ theme }) => ({
  model: { theme, tasks: [], loadState: "loading", draft: null, dirty: false, saving: false, error: null },
  commands: [FetchTasks()],
})

const openEditor = (model: Model, draft: Draft) => {
  if (model.saving) return { model }
  if (model.dirty) {
    return { model: { ...model, error: "Save or discard your changes before opening another task." } }
  }
  return { model: { ...model, draft, error: null } }
}

const editDraft = (model: Model, edit: (draft: Draft) => Draft) =>
  model.draft === null || model.saving
    ? { model }
    : { model: { ...model, draft: edit(model.draft), dirty: true, error: null } }

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message>>(message, {
    ClickedTheme: () => {
      const theme = model.theme === "dark" ? "light" : "dark"
      return { model: { ...model, theme }, commands: [StoreTheme({ theme })] }
    },
    StoredTheme: () => ({ model }),
    ClickedRefresh: () => model.saving || model.loadState === "loading"
      ? { model }
      : { model: { ...model, loadState: "loading" }, commands: [FetchTasks()] },
    ClickedNewTask: () => openEditor(model, taskDraft()),
    SelectedTask: ({ id }) => {
      if (model.draft?.id === id) return { model }
      const task = model.tasks.find((entry) => entry.id === id)
      return task === undefined ? { model } : openEditor(model, taskDraft(task))
    },
    ClosedEditor: () => model.saving
      ? { model }
      : { model: { ...model, draft: null, dirty: false, error: null } },
    ChangedText: ({ field, value }) => editDraft(model, (draft) => ({ ...draft, [field]: value })),
    ChangedStatus: ({ value }) => editDraft(model, (draft) => ({ ...draft, status: value })),
    ChangedPriority: ({ value }) => editDraft(model, (draft) => ({ ...draft, priority: value })),
    ToggledPrerequisite: ({ id }) => editDraft(model, (draft) => ({
      ...draft,
      prerequisiteIds: draft.prerequisiteIds.includes(id)
        ? draft.prerequisiteIds.filter((prerequisite) => prerequisite !== id)
        : [...draft.prerequisiteIds, id],
    })),
    SubmittedTask: () => model.draft === null || model.saving || !model.dirty || model.loadState === "loading"
      ? { model }
      : { model: { ...model, saving: true, error: null }, commands: [SaveTask({ draft: model.draft })] },
    ReceivedTasks: ({ tasks }) => {
      const current = tasks.find((task) => task.id === model.draft?.id)
      const draft = model.draft?.id != null && !model.dirty
        ? current === undefined ? null : taskDraft(current)
        : model.draft
      return { model: { ...model, tasks, loadState: "ready", draft } }
    },
    FailedToLoadTasks: () => ({ model: { ...model, loadState: "failed" } }),
    SavedTask: ({ task }) => ({
      model: {
        ...model,
        tasks: model.tasks.some((entry) => entry.id === task.id)
          ? model.tasks.map((entry) => entry.id === task.id ? task : entry)
          : [...model.tasks, task],
        draft: taskDraft(task),
        dirty: false,
        saving: false,
        error: null,
      },
    }),
    FailedToSaveTask: ({ message }) => ({ model: { ...model, saving: false, error: message } }),
  })
