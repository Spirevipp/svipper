import { Effect, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Command, type Runtime, type Update } from "foldkit"

import { InvalidPrerequisites, TaskConflict, TaskId, TaskInput, TaskNotFound } from "../api"
import { isGraphRoot } from "./graph"
import {
  ControlImprovement, FetchImprovements, QueueImprovement, queuedImprovements, ReorderImprovements, RetryImprovement,
} from "./improve"
import { Draft, Message, Model, taskDraft, Theme } from "./model"
import { refreshSettings, updateSettings } from "./settings"
import { initialSettings } from "./settings-model"
import { BrowserApi, type BrowserResources } from "./services"
export { Message, Model } from "./model"
export { view } from "./view"

const themeKey = "svipper-theme"
export const Flags = Schema.Struct({ theme: Theme })
type Flags = typeof Flags.Type

export const flags: Effect.Effect<Flags, never, KeyValueStore.KeyValueStore> = Effect.gen(function*() {
  const store = yield* KeyValueStore.KeyValueStore
  const theme = yield* store.get(themeKey)
  return { theme: theme === "light" ? "light" as const : "dark" as const }
}).pipe(
  Effect.catch(() => Effect.succeed({ theme: "dark" as const })),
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
  ),
})

const FetchTasks = Command.define("FetchTasks", {
  messages: [Message.ReceivedTasks, Message.FailedToLoadTasks],
  execute: Effect.gen(function*() {
    const client = yield* BrowserApi
    return Message.ReceivedTasks({ tasks: yield* client.tasks.list() })
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.catch(() => Effect.succeed(Message.FailedToLoadTasks())),
  ),
})

const SaveTask = Command.define("SaveTask", {
  args: { draft: Draft },
  messages: [Message.SavedTask, Message.FailedTaskAction],
  execute: ({ draft }) => Effect.gen(function*() {
    const payload = yield* Schema.decodeUnknownEffect(TaskInput)({
      title: draft.title,
      description: draft.description,
      status: draft.status,
      priority: draft.priority,
      tags: draft.tags.split(",").map((tag) => tag.trim()).filter(Boolean),
      prerequisiteIds: draft.prerequisiteIds,
    })
    const client = yield* BrowserApi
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
      return Effect.succeed(Message.FailedTaskAction({ message }))
    }),
  ),
})

const RemoveTask = Command.define("RemoveTask", {
  args: { id: TaskId, revision: Schema.Int },
  messages: [Message.RemovedTask, Message.FailedTaskAction],
  execute: ({ id, revision }) => Effect.gen(function*() {
    const client = yield* BrowserApi
    yield* client.tasks.remove({ params: { id }, query: { revision } }).pipe(
      Effect.catchTag("TaskNotFound", () => Effect.void),
    )
    return Message.RemovedTask({ id })
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.catch((error) => Effect.succeed(Message.FailedTaskAction({
      message: error instanceof TaskConflict
        ? "This task changed elsewhere. Close the editor and refresh before removing it."
        : "Could not confirm the removal. Refresh the graph to check the server state.",
    }))),
  ),
})

export const init: Runtime.ApplicationInit<Model, Message, Flags, BrowserResources> = ({ theme }) => ({
  model: {
    theme, page: "graph", tasks: [], graphRootId: null, loadState: "loading", draft: null,
    graphTransition: { version: 0, active: false, fromRootId: null },
    dirty: false, taskAction: "idle", error: null,
    settings: initialSettings,
    improve: {
      requests: [], prompt: "", requestId: null, sending: false, loading: false, loadVersion: 0,
      loaded: false, loadFailed: false, sendError: null, retrying: null, retryError: null,
      queueMutation: false, queueError: null, draggedId: null, dropTarget: null,
    },
  },
  commands: [FetchTasks()],
})

const validGraphRoot = (tasks: Model["tasks"], id: Model["graphRootId"]) =>
  id !== null && tasks.some((task) => task.id === id && isGraphRoot(task)) ? id : null

const withTasks = (model: Model, tasks: Model["tasks"]) => ({
  ...model, tasks,
  graphRootId: validGraphRoot(tasks, model.graphRootId),
  graphTransition: { ...model.graphTransition, active: false, fromRootId: null },
})

const openEditor = (model: Model, draft: Draft) => {
  if (model.taskAction !== "idle") return { model }
  if (model.dirty) {
    return { model: { ...model, error: "Save or discard your changes before opening another task." } }
  }
  return { model: { ...model, draft, error: null } }
}

const editDraft = (model: Model, edit: (draft: Draft) => Draft) =>
  model.draft === null || model.taskAction !== "idle"
    ? { model }
    : { model: { ...model, draft: edit(model.draft), dirty: true, error: null } }

const refreshImprovements = (model: Model) =>
  model.improve.loading || model.improve.sending || model.improve.queueMutation || model.improve.draggedId !== null
    ? { model }
    : {
      model: { ...model, improve: { ...model.improve, loading: true } },
      commands: [FetchImprovements({ version: model.improve.loadVersion })],
    }

const beginQueueChange = (model: Model) => ({
  ...model,
  improve: {
    ...model.improve,
    queueMutation: true,
    queueError: null,
    draggedId: null,
    dropTarget: null,
    loading: false,
    loadVersion: model.improve.loadVersion + 1,
  },
})

const moveImprovement = (model: Model, id: number | null, target: number) => {
  const next = { ...model, improve: { ...model.improve, draggedId: null, dropTarget: null } }
  if (id === null || id === target || model.improve.queueMutation) return { model: next }
  const expected = queuedImprovements(model.improve.requests).map((run) => run.id)
  const from = expected.indexOf(id)
  const to = expected.indexOf(target)
  if (from === -1 || to === -1) return { model: next }
  const order = expected.filter((runId) => runId !== id)
  order.splice(to, 0, id)
  return { model: beginQueueChange(next), commands: [ReorderImprovements({ expected, order })] }
}

export const update = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message, BrowserResources>>(message, {
    SettingsEvent: ({ event }) => {
      const next = updateSettings(model.settings, event)
      return { ...next, model: { ...model, settings: next.model } }
    },
    SelectedPage: ({ page }) => {
      const next = {
        ...model, page,
        graphTransition: page === "graph" ? model.graphTransition
          : { ...model.graphTransition, active: false, fromRootId: null },
        improve: { ...model.improve, draggedId: null, dropTarget: null },
      }
      if (page === "settings") {
        const settings = refreshSettings(model.settings)
        return { ...settings, model: { ...next, settings: settings.model } }
      }
      return page === "improve" ? refreshImprovements(next) : { model: next }
    },
    ChangedImprovePrompt: ({ prompt }) => model.improve.sending
      ? { model }
      : { model: { ...model, improve: { ...model.improve, prompt, requestId: null, sendError: null } } },
    SubmittedImprove: () => {
      const { prompt, requestId, sending } = model.improve
      if (sending || prompt.trim().length === 0 || prompt.length > 12_000) return { model }
      return {
        model: { ...model, improve: { ...model.improve, sending: true, sendError: null } },
        commands: [QueueImprovement({ prompt, requestId })],
      }
    },
    RefreshImprove: () => model.page === "improve" ? refreshImprovements(model) : { model },
    ReceivedImprovements: ({ requests, version }) => {
      if (version !== model.improve.loadVersion) return { model }
      const received = new Set(requests.map((request) => request.id))
      const accepted = model.improve.requests.filter((request) => !received.has(request.id))
      return { model: {
        ...model,
        improve: { ...model.improve, requests: [...accepted, ...requests], loading: false, loaded: true, loadFailed: false },
      } }
    },
    FailedToLoadImprovements: ({ version }) => version !== model.improve.loadVersion ? { model } : ({
      model: { ...model, improve: { ...model.improve, loading: false, loadFailed: true } },
    }),
    QueuedImprovement: ({ request }) => ({
      model: { ...model, improve: {
        ...model.improve,
        requests: [request, ...model.improve.requests.filter((previous) => previous.id !== request.id)],
        prompt: "",
        requestId: null,
        sending: false,
        loaded: true,
        sendError: null,
      } },
    }),
    FailedToQueueImprovement: ({ requestId, error }) => ({
      model: { ...model, improve: { ...model.improve, sending: false, requestId, sendError: error } },
    }),
    ClickedRetryImprovement: ({ id }) => model.improve.retrying !== null ? { model } : {
      model: { ...model, improve: { ...model.improve, retrying: id, retryError: null } },
      commands: [RetryImprovement({ id })],
    },
    RetriedImprovement: ({ request }) => ({
      model: { ...model, improve: {
        ...model.improve,
        requests: model.improve.requests.some((run) => run.id === request.id)
          ? model.improve.requests
          : [request, ...model.improve.requests].sort((a, b) => b.id - a.id),
        retrying: null,
        retryError: null,
      } },
    }),
    FailedToRetryImprovement: ({ error }) => ({
      model: { ...model, improve: { ...model.improve, retrying: null, retryError: error } },
    }),
    ClickedImprovementControl: ({ id, action }) => model.improve.queueMutation ? { model } : {
      model: beginQueueChange(model),
      commands: [ControlImprovement({ id, action })],
    },
    DraggedImprovement: ({ id }) => model.improve.queueMutation ? { model } : ({
      model: { ...model, improve: { ...model.improve, draggedId: id } },
    }),
    EnteredImprovementDropTarget: ({ id }) => model.improve.draggedId === null || model.improve.draggedId === id
      ? { model }
      : { model: { ...model, improve: { ...model.improve, dropTarget: id } } },
    LeftImprovementDropTarget: ({ id }) => model.improve.dropTarget !== id
      ? { model }
      : { model: { ...model, improve: { ...model.improve, dropTarget: null } } },
    EndedImprovementDrag: () => ({
      model: { ...model, improve: { ...model.improve, draggedId: null, dropTarget: null } },
    }),
    DroppedImprovement: ({ target }) => moveImprovement(model, model.improve.draggedId, target),
    MovedImprovement: ({ id, target }) => moveImprovement(model, id, target),
    ChangedImprovementQueue: ({ requests }) => {
      const changed = new Map(requests.map((run) => [run.id, run]))
      return refreshImprovements({ ...model, improve: {
        ...model.improve,
        requests: model.improve.requests.map((run) => changed.get(run.id) ?? run),
        queueMutation: false,
      } })
    },
    FailedToChangeImprovementQueue: ({ error }) => refreshImprovements({
      ...model, improve: { ...model.improve, queueMutation: false, queueError: error },
    }),
    ClickedTheme: () => {
      const theme = model.theme === "dark" ? "light" : "dark"
      return { model: { ...model, theme }, commands: [StoreTheme({ theme })] }
    },
    StoredTheme: () => ({ model }),
    FinishedGraphTransition: ({ version }) => model.graphTransition.active && version === model.graphTransition.version
      ? { model: { ...model, graphTransition: { version, active: false, fromRootId: null } } }
      : { model },
    SelectedGraphRoot: ({ id }) => {
      const graphRootId = validGraphRoot(model.tasks, id)
      if (graphRootId === model.graphRootId) return { model }
      const graphTransition = {
        version: model.graphTransition.version + 1,
        active: true,
        fromRootId: model.graphTransition.active ? null : model.graphRootId,
      }
      return { model: { ...model, graphRootId, graphTransition } }
    },
    ClickedRefresh: () => model.taskAction !== "idle" || model.loadState === "loading"
      ? { model }
      : { model: { ...model, loadState: "loading" }, commands: [FetchTasks()] },
    ClickedNewTask: () => openEditor(model, taskDraft()),
    SelectedTask: ({ id }) => {
      if (model.draft?.id === id) return { model }
      const task = model.tasks.find((entry) => entry.id === id)
      return task === undefined ? { model } : openEditor(model, taskDraft(task))
    },
    ClosedEditor: () => model.taskAction !== "idle"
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
    SubmittedTask: () => model.draft === null || model.taskAction !== "idle" || !model.dirty || model.loadState === "loading"
      ? { model }
      : { model: { ...model, taskAction: "saving", error: null }, commands: [SaveTask({ draft: model.draft })] },
    ClickedRemoveTask: () => model.draft?.id == null || model.taskAction !== "idle" || model.loadState === "loading"
      ? { model }
      : { model: { ...model, taskAction: "confirmingRemoval", error: null } },
    CancelledTaskRemoval: () => model.taskAction === "confirmingRemoval"
      ? { model: { ...model, taskAction: "idle" } }
      : { model },
    ConfirmedTaskRemoval: () => {
      const draft = model.draft
      if (draft?.id == null || model.taskAction !== "confirmingRemoval") return { model }
      return {
        model: { ...model, taskAction: "removing" },
        commands: [RemoveTask({ id: draft.id, revision: draft.revision })],
      }
    },
    ReceivedTasks: ({ tasks }) => {
      const current = tasks.find((task) => task.id === model.draft?.id)
      const draft = model.draft?.id != null && !model.dirty
        ? current === undefined ? null : taskDraft(current)
        : model.draft
      return { model: { ...withTasks(model, tasks), loadState: "ready", draft } }
    },
    FailedToLoadTasks: () => ({ model: { ...model, loadState: "failed" } }),
    SavedTask: ({ task }) => {
      const tasks = model.tasks.some((entry) => entry.id === task.id)
        ? model.tasks.map((entry) => entry.id === task.id ? task : entry)
        : [...model.tasks, task]
      return { model: { ...withTasks(model, tasks), draft: taskDraft(task), dirty: false, taskAction: "idle", error: null } }
    },
    RemovedTask: ({ id }) => {
      const tasks = model.tasks.filter((task) => task.id !== id).map((task) => ({
        ...task,
        prerequisiteIds: task.prerequisiteIds.filter((prerequisite) => prerequisite !== id),
      }))
      return {
        model: { ...withTasks(model, tasks), loadState: "loading", draft: null, dirty: false, taskAction: "idle", error: null },
        commands: [FetchTasks()],
      }
    },
    FailedTaskAction: ({ message }) => ({ model: { ...model, taskAction: "idle", error: message } }),
  })
