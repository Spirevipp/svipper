import { landingPage, modes, pageEnabled, routeEnabled, sectionEnabled, setupEnabled, taskAgents } from "./access"
import { Effect, Option, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Command, Render, type Runtime, type Update } from "foldkit"

import {
  ChatModel, ExecutionSettings, InvalidPrerequisites, OpenCodeModel, ProjectName, ProjectPath, TaskConflict, TaskId, TaskInput, TaskNotFound, ThreadTextLimit,
  type ChatQueueChange, type ImproveTaskChange, type Task, type TitleChange,
} from "../api"
import { isClosedIdea } from "../ideas-contract"
import { changeComposerModel, composerModelAvailable, effectiveComposerModel } from "./chat-composer"
import { ChatPreferences, defaultChatPreferences, sameChatShortcut } from "./chat-preferences"
import { receiveChatTranscript, refreshChatTranscript } from "./chat-transcript"
import { executionSettingsDraft, FetchExecutionSettings, SaveExecutionSettings } from "./execution-settings"
import { graphRootForTask, graphRoots, layoutGraph } from "./graph"
import { MeasureGraphChatOrigin } from "./graph-chat-transition"
import { FocusIdeaControl, ideaAnchorId, ideaBackId, ideaOpenId } from "./idea-preview"
import {
  ChangeImproveInput, ChangeImproveTask, ControlImprovement, CreateImproveChat, FetchImproveUsage, FetchImprovements, improveActiveChat,
  QueueImprovement, queuedImprovements, ReorderImprovements, RetryImprovement,
} from "./improve"
import {
  applySavedIdea, canDragIdeas, clearIdeaDrag, currentIdea, defaultIdeasProject, dropIdea, ideaPrompt, ideasFolderChanged, initialIdeas, loadIdeas, readIdeasPreferences,
  sameIdeaTarget, selectIdeasView, startIdeaEditor, submitIdea,
} from "./ideas"
import { Draft, IdeasPreferences, Message, Model, Page, taskDraft, Theme, ThemePreferences } from "./model"
import { readLocation, RestoreLocation, routeForModel, WriteLocation } from "./navigation"
import { parseRoute, routePath } from "./routes"
import { canStartInProject, FetchProjects, FocusProjectControl, integrationPrompt, SaveProject, selectedSetupProject, selectedThreadProject } from "./projects"
import { refreshSettings, updateSettings } from "./settings"
import { initialSettings, sameModel } from "./settings-model"
import { BrowserApi, type BrowserResources } from "./services"
import { FetchProviderUsage } from "./provider-usage"
import { taskStatus, unmetPrerequisites } from "./task-status"
import { activeTheme, LoadTheme, readSystemTheme, StoreTheme } from "./theme"
import { ChangeChatQueue, ChangeTitle, CreateTaskChat, CreateThread, emptyNewThread, FetchChatActivity, FetchChatUsage, FetchTaskChat, FocusChatDraft, OverrideQueuedBuild, RevealTaskChat, SendThreadReply, SetTaskChatModel } from "./threads"
export { Message, Model } from "./model"
export { view } from "./view"

const improveModelKey = "svipper-improve-model"
const setupDismissedKey = "svipper-setup-dismissed"
const preferredProjectKey = "svipper-preferred-project"
const chatPreferencesKey = "svipper-chat-preferences"
const decodeImproveModel = Schema.decodeUnknownOption(Schema.fromJsonString(OpenCodeModel))
const decodeChatPreferences = Schema.decodeUnknownOption(Schema.fromJsonString(ChatPreferences))
export const Flags = Schema.Struct({
  theme: ThemePreferences, systemTheme: Theme, improveModel: ChatModel, setupDismissed: Schema.Boolean, preferredProject: Schema.NullOr(ProjectName),
  chatPreferences: ChatPreferences, ideasPreferences: IdeasPreferences,
  location: Schema.Struct({ path: Schema.String, position: Schema.NullOr(Schema.Int) }),
})
type Flags = typeof Flags.Type

export const flags: Effect.Effect<Flags, never, KeyValueStore.KeyValueStore> = Effect.gen(function*() {
  const store = yield* KeyValueStore.KeyValueStore
  const theme = yield* LoadTheme
  const improveModel = yield* store.get(improveModelKey).pipe(Effect.catch(() => Effect.succeed(undefined)))
  const setupDismissed = yield* store.get(setupDismissedKey).pipe(Effect.catch(() => Effect.succeed(undefined)))
  const preferred = yield* store.get(preferredProjectKey).pipe(Effect.catch(() => Effect.succeed(undefined)))
  const chatPreferences = yield* store.get(chatPreferencesKey).pipe(Effect.catch(() => Effect.succeed(undefined)))
  return {
    theme, systemTheme: readSystemTheme(),
    improveModel: Option.getOrNull(decodeImproveModel(improveModel)),
    setupDismissed: setupDismissed === "true",
    preferredProject: Schema.is(ProjectName)(preferred) ? preferred : null,
    chatPreferences: Option.getOrElse(decodeChatPreferences(chatPreferences), () => defaultChatPreferences),
    ideasPreferences: yield* readIdeasPreferences,
    location: readLocation(),
  }
})

const StoreChatPreferences = Command.define("StoreChatPreferences", {
  args: { preferences: ChatPreferences },
  messages: [Message.StoredChatPreferences],
  execute: ({ preferences }) => KeyValueStore.KeyValueStore.use((store) => store.set(chatPreferencesKey, JSON.stringify(preferences))).pipe(
    Effect.ignore, Effect.as(Message.StoredChatPreferences()),
  ),
})

const RevealSettingsSection = Command.define("RevealSettingsSection", {
  messages: [Message.RevealedSettingsSection],
  execute: Render.afterCommit.pipe(Effect.andThen(Effect.sync(() => {
    const layout = document.querySelector(".settings__layout")
    if (layout !== null && layout.getBoundingClientRect().top < 0) layout.scrollIntoView({ block: "start" })
    return Message.RevealedSettingsSection()
  }))),
})

const StoreSetupPreference = Command.define("StoreSetupPreference", {
  messages: [Message.StoredSetupPreference],
  execute: KeyValueStore.KeyValueStore.use((store) => store.set(setupDismissedKey, "true")).pipe(
    Effect.ignore, Effect.as(Message.StoredSetupPreference()),
  ),
})

const StorePreferredProject = Command.define("StorePreferredProject", {
  args: { name: ProjectName },
  messages: [Message.StoredPreferredProject],
  execute: ({ name }) => KeyValueStore.KeyValueStore.use((store) => store.set(preferredProjectKey, name)).pipe(
    Effect.ignore, Effect.as(Message.StoredPreferredProject()),
  ),
})

const StoreImproveModel = Command.define("StoreImproveModel", {
  args: { model: ChatModel },
  messages: [Message.StoredImproveModel],
  execute: ({ model }) => KeyValueStore.KeyValueStore.use((store) => model === null
    ? store.remove(improveModelKey) : store.set(improveModelKey, JSON.stringify(model))).pipe(
    Effect.ignore,
    Effect.as(Message.StoredImproveModel()),
  ),
})

const FetchTasks = Command.define("FetchTasks", {
  args: { background: Schema.Boolean },
  messages: [Message.ReceivedTasks, Message.FailedToLoadTasks],
  execute: ({ background }) => Effect.gen(function*() {
    const client = yield* BrowserApi
    return Message.ReceivedTasks({ tasks: yield* client.tasks.list(), background })
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.catch(() => Effect.succeed(Message.FailedToLoadTasks({ background }))),
  ),
})

const SaveTask = Command.define("SaveTask", {
  args: { draft: Draft, keepEditor: Schema.Boolean },
  messages: [Message.SavedTask, Message.FailedTaskAction],
  execute: ({ draft, keepEditor }) => Effect.gen(function*() {
    const payload = yield* Schema.decodeUnknownEffect(TaskInput)({
      title: draft.title,
      description: draft.description,
      status: draft.status,
      priority: draft.priority,
      tags: draft.tags.split(",").map((tag) => tag.trim()).filter(Boolean),
      prerequisiteIds: draft.prerequisiteIds,
    })
    const client = yield* BrowserApi
    const task = yield* client.tasks.update({
      params: { id: draft.id },
      payload: { ...payload, revision: draft.revision },
    })
    return Message.SavedTask({ task, keepEditor })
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
        ? error.reason === "chat_running" ? "Pause this task and wait for its chats to stop before removing it."
          : "This task changed elsewhere. Close the editor and refresh before removing it."
        : "Could not confirm the removal. Refresh the graph to check the server state.",
    }))),
  ),
})

export const init: Runtime.ApplicationInit<Model, Message, Flags, BrowserResources> = ({ theme, systemTheme, improveModel, setupDismissed, preferredProject, chatPreferences, ideasPreferences, location }) => {
  const model: Model = {
    theme, systemTheme, page: landingPage(), pageEntrance: "initial", tasks: [], graphRootId: null, graphTaskId: null, loadState: "loading", draft: null,
    navigation: { path: location.path, position: location.position ?? 0, pending: null, error: null },
    taskList: { query: "", activity: [], expandedTaskIds: [], loadState: "loading", version: 0, overridingMessages: [], overrideError: null },
    graphTransition: { version: 0, active: false, fromRootId: null },
    graphPreview: null,
    dirty: false, taskAction: "idle", error: null,
    newThread: emptyNewThread, thread: null, threadVersion: 0, chatUsageVersion: 0,
    chatTranscript: { kind: null, chatId: null, data: [], version: 0, loading: false, failed: false },
    settings: initialSettings,
    ideas: { ...initialIdeas, preferences: ideasPreferences },
    settingsSection: "all",
    providerUsage: { data: null, loading: true, failed: false },
    chatPreferences, editingChatShortcut: null, chatShortcutError: null,
    execution: { data: null, parallelLimit: "", overrideIgnoresLimit: false, busy: false, error: null },
    projects: { data: null, loading: false, saving: false, error: null, draft: null, preferred: preferredProject },
    setup: { step: null, dismissed: setupDismissed, layout: "", projectName: null, error: null },
    improve: {
      model: improveModel,
      project: null,
      requests: [], prompt: "", requestId: null, sending: false, loading: false, loadVersion: 0,
      query: "", tasks: [], selected: null, expanded: [], usageVersion: 0,
      loaded: false, loadFailed: false, sendError: null, retrying: null, retryError: null,
      queueMutation: false, queueError: null, draggedId: null, dropTarget: null,
    },
  }
  const settings = ensureSettingsPageData(model)
  const activity = modes.tasks ? refreshChatActivity(settings.model) : { model: settings.model, commands: [] }
  const improve = modes.improve ? refreshImprovements(activity.model) : { model: activity.model, commands: [] }
  const initial = activateRoute(improve.model, location.path, location.position ?? 0)
  return {
    model: { ...initial.model, pageEntrance: "initial" },
    commands: [
      ...(location.position === null && initial.model.navigation.path === location.path ? [WriteLocation({ path: location.path, position: 0, replace: true })] : []),
      ...(modes.tasks ? [FetchTasks({ background: false })] : []), ...(modes.agents ? [FetchProviderUsage()] : []),
      ...settings.commands, ...activity.commands, ...(improve.commands ?? []), ...(initial.commands ?? []),
    ],
  }
}

const validGraphRoot = (tasks: Model["tasks"], id: Model["graphRootId"]) =>
  id !== null && graphRoots(tasks).some((task) => task.id === id) ? id : null

const saveTheme = (model: Model, theme: ThemePreferences) => ({
  model: { ...model, theme }, commands: [StoreTheme({ theme })],
})

const withTasks = (model: Model, tasks: Model["tasks"]) => ({
  ...model, tasks,
  graphRootId: validGraphRoot(tasks, model.graphRootId),
  graphTaskId: tasks.some(({ id }) => id === model.graphTaskId) ? model.graphTaskId : null,
  graphPreview: null,
  graphTransition: { ...model.graphTransition, active: false, fromRootId: null },
})

const editDraft = (model: Model, edit: (draft: Draft) => Draft) =>
  model.draft === null || model.taskAction !== "idle"
    ? { model }
    : { model: { ...model, draft: edit(model.draft), dirty: true, error: null } }

const hasActiveTaskAction = (model: Model) =>
  model.taskAction !== "idle" || model.newThread.saving || model.thread?.sending === true || model.thread?.creatingChat === true
  || model.thread?.savingModel === true || model.thread?.savingTitle === true || model.thread?.queueBusy === true

const canLeaveTask = (model: Model) => !model.dirty && !hasActiveTaskAction(model)
const navigateToPage = (model: Model, page: Model["page"]): Model => page === model.page ? model : {
  ...model,
  page,
  ideas: { ...model.ideas, preview: null },
  pageEntrance: Page.literals.indexOf(page) > Page.literals.indexOf(model.page) ? "right" : "left",
}

const canOpenIdea = (model: Model, id: number) => model.page === "ideas" && model.ideas.editor === null
  && !model.ideas.saving && model.ideas.data?.ideas.some((idea) => idea.id === id) === true

const canPreviewIdea = (model: Model, id: number) => canOpenIdea(model, id)
  && model.ideas.preferences.view === "kanban" && model.ideas.selected === null && model.ideas.draggedId === null

const canPreviewGraphTask = (model: Model, id: string) => model.page === "graph"
  && !model.graphTransition.active && model.tasks.some((task) => task.id === id)

const openGraphTask = (model: Model, id: string) => ({
  model: { ...model, graphTaskId: id, graphPreview: { id, pinned: true } },
  commands: [MeasureGraphChatOrigin({ id })],
})

const openIdea = (model: Model, id: number, fromList = false) => {
  if (!canOpenIdea(model, id) || model.ideas.selected === id) return { model }
  return {
    model: { ...model, ideas: { ...model.ideas, selected: id, preview: null } },
    commands: fromList && model.ideas.selected !== null ? [] : [FocusIdeaControl({ id: ideaBackId })],
  }
}

const unsavedTask = (model: Model) => ({
  model: model.dirty ? { ...model, error: "Save or discard your changes before leaving task details." } : model,
})

const currentTask = (model: Model) => model.tasks.find((task) => task.id === model.thread?.taskId)

const emptyChat = {
  messages: [], context: null, model: null, turnState: null, reply: "", requestId: null, error: null,
  mode: "build", modeLocked: false, modeChoice: null, override: false, worktreeDirectory: null,
  polling: false, savingModel: false, titleEditor: null, savingTitle: false, metadataPending: false, handoffs: [],
  queueBusy: false, queueDragged: null, queueTarget: null,
  usage: { open: false, data: null, loading: false, failed: false },
} as const

const refreshChatUsage = (model: Model, supersede = false) => {
  if (!modes.agents) return { model, commands: [] }
  const { thread } = model
  if (thread === null || thread.chatId === null || thread.loadState !== "ready"
    || (thread.usage.loading && !supersede)) return { model, commands: [] }
  const version = model.chatUsageVersion + 1
  return {
    model: { ...model, chatUsageVersion: version, thread: { ...thread, usage: { ...thread.usage, loading: true, failed: false } } },
    commands: [FetchChatUsage({ taskId: thread.taskId, chatId: thread.chatId, version })],
  }
}

const refreshProviderUsage = (model: Model) => !modes.agents || model.providerUsage.loading ? { model, commands: [] } : {
  model: { ...model, providerUsage: { ...model.providerUsage, loading: true, failed: false } },
  commands: [FetchProviderUsage()],
}

const changeChatQueue = (model: Model, change: ChatQueueChange) => {
  const { thread } = model
  if (thread === null || thread.chatId === null || thread.loadState !== "ready" || hasActiveTaskAction(model)) return { model }
  const version = model.threadVersion + 1
  return {
    model: { ...model, threadVersion: version, thread: {
      ...thread, queueBusy: true, queueDragged: null, queueTarget: null, polling: false, error: null,
    } },
    commands: [ChangeChatQueue({ taskId: thread.taskId, chatId: thread.chatId, version, change })],
  }
}

const moveChatInput = (model: Model, id: number | null, target: number) => {
  const { thread } = model
  if (thread === null || id === null || id === target) return { model }
  const expected = thread.messages.filter(({ turnState }) => turnState === "queued").map(({ id }) => id)
  const to = expected.indexOf(target)
  if (to === -1 || !expected.includes(id)) return { model }
  const order = expected.filter((entry) => entry !== id).toSpliced(to, 0, id)
  return changeChatQueue(model, { action: "reorder", expected, order })
}

const saveChatPreferences = (model: Model, preferences: ChatPreferences) => ({
  model: { ...model, chatPreferences: preferences, editingChatShortcut: null, chatShortcutError: null },
  commands: [StoreChatPreferences({ preferences })],
})

const refreshModelCatalog = (model: Model) => {
  if (!modes.agents) return { model, commands: [] }
  const settings = refreshSettings(model.settings)
  return { ...settings, model: { ...model, settings: settings.model } }
}

const ensureModelCatalog = (model: Model) => model.settings.data === null ? refreshModelCatalog(model) : { model, commands: [] }

const refreshProjects = (model: Model) => (!modes["settings.projects"] && !modes.ideas && !modes["tasks.new"]) || model.projects.loading || model.projects.saving
  ? { model, commands: [] }
  : { model: { ...model, projects: { ...model.projects, loading: true, error: null } }, commands: [FetchProjects()] }

const ensureSetupData = (model: Model) => {
  const project = model.projects.data === null ? refreshProjects(model) : { model, commands: [] }
  const catalog = ensureModelCatalog(project.model)
  return { model: catalog.model, commands: [...project.commands, ...(catalog.commands ?? [])] }
}

const refreshExecutionSettings = (model: Model) => model.execution.busy ? { model, commands: [] } : {
  model: { ...model, execution: { ...model.execution, busy: true, error: null } },
  commands: [FetchExecutionSettings()],
}

const ensureSettingsPageData = (model: Model) => {
  const setup = ensureSetupData(model)
  if (!modes.agents || setup.model.execution.data !== null) return setup
  const execution = refreshExecutionSettings(setup.model)
  return { model: execution.model, commands: [...setup.commands, ...execution.commands] }
}

const openSetup = (model: Model) => ensureSettingsPageData({
  ...navigateToPage(model, "settings"), setup: { ...model.setup, step: "connections", error: null },
})

const checkFirstRun = (model: Model) =>
  setupEnabled() && model.navigation.path === "/" && model.page === "graph" && model.pageEntrance === "initial" && model.loadState === "ready" &&
    model.tasks.length === 0 && model.projects.data !== null && !model.setup.dismissed
    ? openSetup(model) : { model }

const openThread = (
  model: Model, id: string,
  { chatId = null, entrance = model.thread === null ? "slide" : "none" }: {
    chatId?: string | null
    entrance?: NonNullable<Model["thread"]>["entrance"]
  } = {},
) => {
  const version = model.threadVersion + 1
  const settings = ensureModelCatalog(model)
  return {
    model: {
      ...navigateToPage(model, "tasks"), draft: null, dirty: false, error: null, threadVersion: version, graphTaskId: null,
      settings: settings.model.settings,
      graphPreview: null,
      graphTransition: { ...model.graphTransition, active: false, fromRootId: null },
      thread: {
        ...emptyChat, taskId: id, chatId, chats: [], listOpen: false, entrance,
        loadState: "loading" as const, sending: false, creatingChat: false, createChatRequestId: null,
      },
    },
    commands: [FetchTaskChat({ taskId: id, chatId, version, background: false }), ...(settings.commands ?? [])],
  }
}

const refreshChatActivity = (model: Model) => {
  const version = model.taskList.version + 1
  return {
    model: { ...model, taskList: { ...model.taskList, version, loadState: "loading" as const } },
    commands: [FetchChatActivity({ version })],
  }
}

const mergeTasks = (tasks: Model["tasks"], ...updates: readonly Task[]) => {
  const byId = new Map(tasks.map((task) => [task.id, task]))
  for (const task of updates) byId.set(task.id, task)
  return [...byId.values()]
}

const syncConversationTask = (model: Model, task: Task): Model => {
  const current = model.tasks.find(({ id }) => id === task.id)
  if (current !== undefined && (current.revision > task.revision
    || (current.revision === task.revision && current.metadataPending === task.metadataPending))) return model
  return {
    ...model, tasks: mergeTasks(model.tasks, task),
    draft: model.draft?.id === task.id && !model.dirty && model.taskAction === "idle" ? taskDraft(task) : model.draft,
  }
}

const canSubmitText = (text: string) => text.trim().length > 0 && text.length <= ThreadTextLimit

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

const moveImprovement = (model: Model, id: number | null, target: number, withinChat = false) => {
  const next = { ...model, improve: { ...model.improve, draggedId: null, dropTarget: null } }
  if (id === null || id === target || model.improve.queueMutation) return { model: next }
  const queued = queuedImprovements(model.improve.requests)
  const expected = queued.map((run) => run.id)
  const scoped = withinChat ? queued.filter(({ chatId }) => chatId === model.improve.selected?.chatId).map(({ id }) => id) : expected
  const from = scoped.indexOf(id)
  const to = scoped.indexOf(target)
  if (from === -1 || to === -1) return { model: next }
  const changed = scoped.filter((runId) => runId !== id)
  changed.splice(to, 0, id)
  const moved = new Set(scoped)
  let index = 0
  const order = expected.map((runId) => moved.has(runId) ? changed[index++]! : runId)
  return { model: beginQueueChange(next), commands: [ReorderImprovements({ expected, order })] }
}

const emptyImproveUsage = { open: false, data: null, loading: false, failed: false }

const refreshImproveUsage = (model: Model, supersede = false) => {
  if (!modes.agents) return { model, commands: [] }
  const { selected, usageVersion } = model.improve
  if (selected === null || selected.usage.loading && !supersede) return { model, commands: [] }
  const version = usageVersion + 1
  return {
    model: { ...model, improve: { ...model.improve, usageVersion: version,
      selected: { ...selected, usage: { ...selected.usage, loading: true, failed: false } } } },
    commands: [FetchImproveUsage({ chatId: selected.chatId, version })],
  }
}

const openImprovement = (model: Model, taskId: string, chatId?: string) => {
  const { improve } = model
  const task = improve.tasks.find(({ id }) => id === taskId)
  const chat = task === undefined ? undefined : chatId === undefined
    ? improveActiveChat(task, improve.requests) : task.chats.find(({ id }) => id === chatId)
  if (chat === undefined) return { model, commands: [] }
  if (improve.selected?.chatId === chat.id) return { model: { ...model, improve: {
    ...improve, selected: { ...improve.selected, listOpen: false },
  } }, commands: [] }
  return refreshImproveUsage({ ...model, improve: {
    ...improve,
    selected: { taskId, chatId: chat.id, listOpen: false, slide: improve.selected === null, reply: "",
      requestId: null, sendError: null, newChatId: null, titleEditor: null, usage: emptyImproveUsage },
  } })
}

const changeImproveTask = (model: Model, change: ImproveTaskChange) => {
  const { selected, queueMutation, sending } = model.improve
  if (selected === null || queueMutation || sending) return { model }
  const next = beginQueueChange(model)
  return { model: change.action === "model" ? {
    ...next, improve: { ...next.improve, selected: { ...selected, requestId: null, sendError: null } },
  } : next,
    commands: [ChangeImproveTask({ taskId: selected.taskId, change })] }
}

type NavigationUpdate = Update.Return<Model, Message, BrowserResources>

const finishRoute = (model: Model, error: string | null = null): Model => ({
  ...model, navigation: { ...model.navigation, pending: null, error },
})

const resolveRoute = (model: Model): NavigationUpdate => {
  const route = model.navigation.pending
  if (route === null) return { model }
  switch (route.page) {
    case "graph": {
      if (route.rootId !== null && model.loadState === "loading") return { model }
      const root = validGraphRoot(model.tasks, route.rootId)
      const error = route.rootId !== null && root === null ? "This graph tree is unavailable." : null
      return { model: finishRoute({ ...model, graphRootId: root }, error) }
    }
    case "tasks": {
      if (route.taskId === null || model.thread?.taskId === route.taskId && model.thread.chatId === route.chatId) {
        return { model: finishRoute(model) }
      }
      return openThread(finishRoute(model), route.taskId, { chatId: route.chatId, entrance: "none" })
    }
    case "improve": {
      if (route.taskId === null) return { model: finishRoute(model) }
      if (!model.improve.loaded) {
        if (model.improve.loadFailed && !model.improve.loading) return { model: finishRoute(model, "Could not load this Improve conversation.") }
        return refreshImprovements(model)
      }
      const opened = openImprovement(model, route.taskId, route.chatId ?? undefined)
      return { ...opened, model: finishRoute(opened.model, opened.model.improve.selected === null ? "This Improve task or chat is unavailable." : null) }
    }
    case "ideas": {
      if (model.projects.data === null) {
        return model.projects.error !== null && !model.projects.loading
          ? { model: finishRoute(model, "Could not load the projects for this Ideas board.") }
          : refreshProjects(model)
      }
      const name = route.project ?? defaultIdeasProject(model)
      if (name !== null && !model.projects.data.projects.some((project) => project.name === name)) {
        return { model: finishRoute(model, "This Ideas project is unavailable.") }
      }
      const { ideas } = model
      if (ideas.projectName !== name || ideas.data === null && !ideas.loading && ideas.error === null) return loadIdeas(model, name)
      if (ideas.loading) return { model }
      if (ideas.data === null) return { model: finishRoute(model, "Could not load this Ideas board.") }
      const ideaId = route.ideaId
      if (ideaId === null) return { model: finishRoute(model) }
      if (!ideas.data.ideas.some(({ id }) => id === ideaId)) return { model: finishRoute(model, "This Idea is unavailable.") }
      return openIdea(finishRoute(model), ideaId)
    }
    case "settings": return ensureSettingsPageData(finishRoute({
      ...model, settingsSection: route.section, editingChatShortcut: null, chatShortcutError: null,
      setup: { ...model.setup, step: route.setupStep },
    }))
    case "new": return { model: finishRoute(model) }
  }
}

const activateRoute = (model: Model, path: string, position: number): NavigationUpdate => {
  const route = parseRoute(path)
  if (route !== null && !routeEnabled(route)) {
    const fallback = route.page === "settings" ? "/settings" : "/" + landingPage()
    const next = activateRoute(model, fallback, position)
    return { model: next.model, commands: [...(next.commands ?? []), WriteLocation({ path: fallback, position, replace: true })] }
  }
  const navigation = { path, position, pending: route, error: null }
  if (route === null) return { model: { ...navigateToPage(model, landingPage()), navigation: { ...navigation, error: "This page could not be found." } } }
  const next: Model = {
    ...navigateToPage(clearIdeaDrag(model), route.page), navigation, draft: null, error: null,
    thread: route.page === "tasks" && route.taskId !== null ? model.thread : null,
    graphTaskId: null, graphPreview: null,
    graphTransition: { ...model.graphTransition, active: false, fromRootId: null },
    setup: { ...model.setup, step: null },
    improve: { ...model.improve, selected: route.page === "improve" ? null : model.improve.selected, draggedId: null, dropTarget: null },
    ideas: route.page === "ideas" ? { ...model.ideas, selected: null, preview: null } : { ...model.ideas, preview: null },
  }
  if (route.page !== "ideas") return resolveRoute(next)
  const chosen = selectIdeasView(next, route.view)
  const resolved = resolveRoute(chosen.model)
  return { model: resolved.model, commands: [...("commands" in chosen ? chosen.commands : []), ...(resolved.commands ?? [])] }
}

const changeRoute = (model: Model, path: string, position: number | null): NavigationUpdate => {
  if (path === model.navigation.path) return { model: position === null ? model : {
    ...model, navigation: { ...model.navigation, position },
  } }
  const editingIdea = model.page === "ideas" && model.ideas.editor !== null
  const blocked = !canLeaveTask(model) || model.ideas.saving || editingIdea || model.improve.sending || model.improve.queueMutation
  if (!blocked) return activateRoute(model, path, position ?? model.navigation.position)
  const offset = position === null ? 0 : model.navigation.position - position
  const current = editingIdea
    ? { ...model, ideas: { ...model.ideas, error: "Save or cancel your Idea draft before leaving." } }
    : unsavedTask(model).model
  return { model: current, commands: [offset === 0
    ? WriteLocation({ path: model.navigation.path, position: model.navigation.position, replace: true })
    : RestoreLocation({ offset })] }
}

const updateModel = (model: Model, message: Message) =>
  Message.match<Update.Return<Model, Message, BrowserResources>>(message, {
    ChangedRoute: ({ path, position }) => changeRoute(model, path, position),
    UpdatedRouteHistory: () => ({ model }),
    RefreshChatTranscript: ({ force }) => refreshChatTranscript(model, force),
    ReceivedChatTranscript: (response) => receiveChatTranscript(model, response),
    SettingsEvent: ({ event }) => {
      const next = updateSettings(model.settings, event)
      return { ...next, model: { ...model, settings: next.model } }
    },
    RefreshProviderUsage: () => refreshProviderUsage(model),
    ReceivedProviderUsage: ({ data }) => ({ model: { ...model, providerUsage: { data, loading: false, failed: false } } }),
    FailedProviderUsage: () => ({ model: { ...model, providerUsage: { ...model.providerUsage, loading: false, failed: true } } }),
    SelectedSettingsSection: ({ section }) => !sectionEnabled(section) || section === model.settingsSection ? { model } : {
      model: { ...model, settingsSection: section, editingChatShortcut: null, chatShortcutError: null },
      commands: [RevealSettingsSection()],
    },
    RevealedSettingsSection: () => ({ model }),
    ChangedComposerSelection: ({ target, field, value }) => {
      if (target === "improve-chat") {
        const selected = model.improve.selected
        const chat = model.improve.tasks.find(({ id }) => id === selected?.taskId)?.chats.find(({ id }) => id === selected?.chatId)
        if (chat === undefined) return { model }
        const selection = changeComposerModel(model.settings, target, chat.model, field, value)
        return selection === undefined || sameModel(selection, chat.model) ? { model }
          : changeImproveTask(model, { action: "model", chatId: chat.id, model: selection })
      }
      if (model.settings.busy) return { model }
      if (target === "new") {
        const selection = changeComposerModel(model.settings, "new", model.newThread.model, field, value)
        return model.newThread.saving || selection === undefined ? { model } : {
          model: { ...model, newThread: { ...model.newThread, model: selection, requestId: null, error: null } },
        }
      }
      if (target === "improve") {
        const selection = changeComposerModel(model.settings, "improve", model.improve.model, field, value)
        if (model.improve.sending || selection === undefined || sameModel(selection, model.improve.model)) return { model }
        return {
          model: { ...model, improve: { ...model.improve, model: selection, requestId: null, sendError: null } },
          commands: [StoreImproveModel({ model: selection })],
        }
      }
      const { thread } = model
      if (thread === null || thread.chatId === null || thread.loadState !== "ready" || hasActiveTaskAction(model)) return { model }
      const selection = changeComposerModel(model.settings, "chat", thread.model, field, value)
      if (selection === undefined || sameModel(selection, thread.model)) return { model }
      return {
        model: { ...model, thread: { ...thread, savingModel: true, error: null } },
        commands: [SetTaskChatModel({ taskId: thread.taskId, chatId: thread.chatId, model: selection, version: model.threadVersion })],
      }
    },
    TrackedTabIndicator: () => ({ model }),
    MountedSearchSelect: () => ({ model }),
    MountedHoverDropdown: () => ({ model }),
    SelectedDefaultChatDelivery: ({ delivery }) => saveChatPreferences(model, { ...model.chatPreferences, delivery }),
    EditingChatShortcut: ({ role }) => ({ model: { ...model, editingChatShortcut: role, chatShortcutError: null } }),
    RecordedChatShortcut: ({ shortcut }) => {
      const role = model.editingChatShortcut
      if (role === null) return { model }
      if (!shortcut.primary && !shortcut.alt && shortcut.key.length === 1) return { model: {
        ...model, chatShortcutError: "Add Ctrl, Cmd, or Alt to use a character as a shortcut.",
      } }
      const other = model.chatPreferences.shortcuts[role === "default" ? "alternate" : "default"]
      if (sameChatShortcut(shortcut, other)) return { model: { ...model, chatShortcutError: "This shortcut is already assigned." } }
      return saveChatPreferences(model, { ...model.chatPreferences, shortcuts: { ...model.chatPreferences.shortcuts, [role]: shortcut } })
    },
    ResetChatShortcuts: () => saveChatPreferences(model, { ...model.chatPreferences, shortcuts: defaultChatPreferences.shortcuts }),
    StoredChatPreferences: () => ({ model }),
    RefreshExecutionSettings: () => refreshExecutionSettings(model),
    ReceivedExecutionSettings: ({ data }) => ({ model: { ...model, execution: {
      data, parallelLimit: String(data.parallelLimit), overrideIgnoresLimit: data.overrideIgnoresLimit, busy: false, error: null,
    } } }),
    FailedExecutionSettings: ({ error }) => ({ model: { ...model, execution: { ...model.execution, busy: false, error } } }),
    ChangedParallelLimit: ({ value }) => model.execution.busy ? { model } : {
      model: { ...model, execution: { ...model.execution, parallelLimit: value, error: null } },
    },
    ToggledOverrideLimit: () => model.execution.busy ? { model } : {
      model: { ...model, execution: { ...model.execution, overrideIgnoresLimit: !model.execution.overrideIgnoresLimit, error: null } },
    },
    SubmittedExecutionSettings: () => {
      const candidate = executionSettingsDraft(model.execution)
      if (model.execution.busy || model.execution.data === null || !Schema.is(ExecutionSettings)(candidate)) return { model }
      return { model: { ...model, execution: { ...model.execution, busy: true, error: null } }, commands: [SaveExecutionSettings(candidate)] }
    },
    SelectedIdeasView: ({ view }) => selectIdeasView(model, view),
    StoredIdeasPreferences: () => ({ model }),
    DraggedIdea: ({ id }) => canDragIdeas(model.ideas) ? {
      model: { ...model, ideas: { ...model.ideas, draggedId: id, dropTarget: null, preview: null } },
    } : { model },
    EnteredIdeaDropTarget: ({ target }) => model.ideas.draggedId !== null && !sameIdeaTarget(model.ideas.dropTarget, target) ? {
      model: { ...model, ideas: { ...model.ideas, dropTarget: target } },
    } : { model },
    LeftIdeaDropTarget: ({ target }) => sameIdeaTarget(model.ideas.dropTarget, target) ? {
      model: { ...model, ideas: { ...model.ideas, dropTarget: null } },
    } : { model },
    EndedIdeaDrag: () => ({ model: clearIdeaDrag(model) }),
    DroppedIdea: ({ target }) => dropIdea(model, model.ideas.draggedId, target),
    ReorderedIdea: ({ id, target }) => dropIdea(model, id, target),
    RefreshIdeas: () => model.projects.data === null ? refreshProjects(model) : loadIdeas(model),
    SelectedIdeasProject: ({ name }) => model.ideas.editor !== null || model.ideas.saving
      || !model.projects.data?.projects.some((project) => project.name === name) ? { model } : loadIdeas(model, name),
    ReceivedIdeas: ({ data, version }) => {
      if (version !== model.ideas.version) return { model }
      const { ideas } = model
      const sameFolder = ideas.data?.ideasDirectory === data.ideasDirectory
      const selected = sameFolder && data.ideas.some(({ id }) => id === ideas.selected) ? ideas.selected : null
      const error = ideas.editor !== null && ideas.editor.ideasDirectory !== data.ideasDirectory ? ideasFolderChanged : null
      return { model: { ...model, ideas: { ...ideas, data, selected, loading: false, error } } }
    },
    FailedIdeas: ({ error, version }) => version !== model.ideas.version ? { model } : ({
      model: { ...model, ideas: { ...model.ideas, loading: false, saving: false, placement: model.ideas.editor === null ? null : model.ideas.placement, error } },
    }),
    ChangedIdeaSearch: ({ query }) => ({ model: { ...model, ideas: { ...model.ideas, query, preview: null } } }),
    PreviewedHoveredIdea: ({ id }) => {
      const { ideas } = model
      if (!canPreviewIdea(model, id) || ideas.preview?.pinned || ideas.preview?.id === id) return { model }
      return { model: { ...model, ideas: { ...ideas, preview: { id, pinned: false } } } }
    },
    ClickedIdea: ({ id }) => {
      const { ideas } = model
      if (!canPreviewIdea(model, id)) return { model }
      if (ideas.preview?.id === id) return openIdea(model, id)
      return {
        model: { ...model, ideas: { ...ideas, preview: { id, pinned: true } } },
        commands: [FocusIdeaControl({ id: ideaOpenId, keyboardSource: ideaAnchorId(id) })],
      }
    },
    DismissedIdeaPreview: ({ id }) => model.ideas.preview?.id !== id ? { model } : ({
      model: { ...model, ideas: { ...model.ideas, preview: null } },
    }),
    FocusedIdeaControl: () => ({ model }),
    SelectedIdea: ({ id, fromList }) => openIdea(model, id, fromList),
    ClearedIdeaSelection: () => {
      const { ideas } = model
      if (ideas.editor !== null || ideas.selected === null) return { model }
      return {
        model: { ...model, ideas: { ...ideas, selected: null, preview: null } },
        commands: [FocusIdeaControl({ id: ideaAnchorId(ideas.selected) })],
      }
    },
    StartedIdea: () => startIdeaEditor(model, "create"),
    EditedIdea: () => startIdeaEditor(model, "edit", currentIdea(model.ideas)),
    ClosedIdea: () => startIdeaEditor(model, "close", currentIdea(model.ideas)),
    RevisedIdea: () => {
      const idea = currentIdea(model.ideas)
      return idea !== undefined && isClosedIdea(idea.status) ? startIdeaEditor(model, "create", idea) : { model }
    },
    CancelledIdeaEdit: () => model.ideas.saving ? { model } : ({
      model: { ...model, ideas: { ...model.ideas, editor: null, placement: null, error: null } },
    }),
    ChangedIdeaField: ({ field, text }) => model.ideas.editor === null || model.ideas.saving ? { model } : ({
      model: { ...model, ideas: { ...model.ideas, editor: { ...model.ideas.editor, [field]: text }, error: null } },
    }),
    ChangedIdeaOpenStatus: ({ status }) => model.ideas.editor?.action !== "edit" || model.ideas.saving ? { model } : ({
      model: { ...model, ideas: { ...model.ideas, editor: { ...model.ideas.editor, openStatus: status } } },
    }),
    ChangedIdeaClosedStatus: ({ status }) => model.ideas.editor?.action !== "close" || model.ideas.saving ? { model } : ({
      model: { ...model, ideas: { ...model.ideas, editor: { ...model.ideas.editor, closedStatus: status } } },
    }),
    SubmittedIdea: () => submitIdea(model),
    SavedIdea: ({ idea, version }) => applySavedIdea(model, idea, version),
    StartedIdeaTask: () => {
      if (!canLeaveTask(model)) return unsavedTask(model)
      const { ideas, newThread } = model
      const idea = currentIdea(ideas)
      if (ideas.data === null || ideas.loading || ideas.editor !== null || idea === undefined) return { model }
      return ensureSetupData({
        ...navigateToPage(model, "new"), thread: null, draft: null, error: null,
        newThread: { ...newThread, source: null, projectName: ideas.projectName, requestId: null, error: null,
          idea: { id: idea.id, title: idea.title, file: idea.file, description: idea.description,
            projectName: ideas.projectName, directory: ideas.data.project.directory },
        },
      })
    },
    DetachedIdea: () => model.newThread.saving ? { model } : ({
      model: { ...model, newThread: { ...model.newThread, idea: null, requestId: null, error: null } },
    }),
    RefreshProjectSettings: () => refreshProjects(model),
    ReceivedProjects: ({ data }) => {
      const next = checkFirstRun({ ...model, projects: { ...model.projects, data, loading: false, error: null } })
      const board = next.model.navigation.pending?.page === "ideas" ? { model: next.model, commands: [] } : loadIdeas(next.model)
      return { model: board.model, commands: [...("commands" in next ? next.commands : []), ...board.commands] }
    },
    FailedProjectSettings: ({ error }) => ({
      model: { ...model, projects: { ...model.projects, loading: false, saving: false, error } },
    }),
    StartedProject: () => model.projects.data === null || model.projects.loading || model.projects.saving ? { model } : ({
      model: { ...model, projects: { ...model.projects, draft: { name: "", path: "", editing: false }, error: null } },
      commands: [FocusProjectControl({ control: "name" })],
    }),
    ChangedProjectDraft: ({ field, value }) => {
      const { draft, loading, saving } = model.projects
      if (draft === null || loading || saving || (draft.editing && field === "name")) return { model }
      return { model: { ...model, projects: { ...model.projects, draft: { ...draft, [field]: value }, error: null } } }
    },
    EditedProject: ({ name }) => {
      const { data, loading, saving } = model.projects
      const project = data?.projects.find((entry) => entry.name === name)
      return loading || saving || project === undefined || project.source === "environment" ? { model } : {
        model: { ...model, projects: { ...model.projects, draft: { name, path: project.path, editing: true }, error: null } },
        commands: [FocusProjectControl({ control: "path" })],
      }
    },
    CancelledProjectDraft: () => model.projects.loading || model.projects.saving ? { model } : ({
      model: { ...model, projects: { ...model.projects, draft: null, error: null } },
      commands: [FocusProjectControl({ control: "add" })],
    }),
    FocusedProjectControl: () => ({ model }),
    SubmittedProject: () => {
      const { draft, saving, loading } = model.projects
      if (draft === null || saving || loading) return { model }
      const name = draft.editing ? draft.name : draft.name.trim()
      const path = draft.path.trim()
      if (!Schema.is(ProjectName)(name) || !Schema.is(ProjectPath)(path)) return { model }
      return {
        model: { ...model, projects: { ...model.projects, saving: true, error: null } },
        commands: [SaveProject(draft.editing ? { name, path } : { name, path, createOnly: true })],
      }
    },
    RemovedProjectOverride: ({ name }) => model.projects.loading || model.projects.saving ? { model } : {
      model: { ...model, projects: { ...model.projects, saving: true, error: null } },
      commands: [SaveProject({ name, path: null })],
    },
    SavedProjectSettings: ({ data }) => {
      const next = loadIdeas({ ...model, projects: { ...model.projects, data, saving: false, error: null, draft: null } })
      return model.projects.draft === null ? next : { ...next, commands: [...next.commands, FocusProjectControl({ control: "add" })] }
    },
    SelectedThreadProject: ({ name }) => {
      if (model.newThread.saving || model.newThread.idea !== null) return { model }
      const remember = name !== null && model.newThread.source === null
      return {
        model: {
          ...model, newThread: { ...model.newThread, projectName: name, requestId: null, error: null },
          projects: remember ? { ...model.projects, preferred: name } : model.projects,
        },
        commands: remember ? [StorePreferredProject({ name })] : [],
      }
    },
    StoredPreferredProject: () => ({ model }),
    OpenedSetup: () => canLeaveTask(model) ? openSetup(model) : unsavedTask(model),
    SelectedSetupStep: ({ step }) => ({ model: { ...model, setup: { ...model.setup, step, error: null } } }),
    ChangedSetupLayout: ({ text }) => ({ model: { ...model, setup: { ...model.setup, layout: text, error: null } } }),
    SelectedSetupProject: ({ name }) => ({ model: { ...model, setup: { ...model.setup, projectName: name, error: null } } }),
    StoredSetupPreference: () => ({ model }),
    DismissedSetup: () => ({
      model: { ...model, setup: { ...model.setup, step: null, dismissed: true } },
      commands: [StoreSetupPreference()],
    }),
    FinishedSetup: () => {
      const next = ensureSetupData({
        ...navigateToPage(model, "new"), setup: { ...model.setup, step: null, dismissed: true },
      })
      return { ...next, commands: [...next.commands, StoreSetupPreference()] }
    },
    DraftedSetupImprovement: () => {
      if (model.improve.sending || model.improve.prompt.trim() !== "") {
        return { model: { ...model, setup: { ...model.setup, error: "Save or clear your existing Improve draft first." } } }
      }
      const prompt = integrationPrompt(model)
      const project = selectedSetupProject(model)
      if (prompt === null || project === undefined || !canSubmitText(prompt)) return { model }
      const selection = composerModelAvailable(model.settings, "improve", model.improve.model) ? model.improve.model : null
      const next = {
        ...navigateToPage(model, "improve"), setup: { ...model.setup, step: null, dismissed: true },
        improve: { ...model.improve, selected: null, prompt, project: { name: project.name, directory: project.directory }, model: selection, requestId: null, sendError: null },
      }
      const queue = next.improve.loaded ? { model: next } : refreshImprovements(next)
      return { ...queue, commands: [...(queue.commands ?? []), StoreSetupPreference()] }
    },
    SelectedPage: ({ page }) => {
      if (!pageEnabled(page)) return { model }
      if (page === "graph" && model.page === "graph" && model.navigation.error === null && model.navigation.pending === null) return { model }
      if (!canLeaveTask(model)) return unsavedTask(model)
      const next = {
        ...navigateToPage(clearIdeaDrag(model), page), navigation: { ...model.navigation, pending: null, error: null },
        thread: null, draft: null, error: null, graphTaskId: null,
        graphPreview: null,
        graphTransition: page === "graph" ? model.graphTransition
          : { ...model.graphTransition, active: false, fromRootId: null },
        improve: { ...model.improve, draggedId: null, dropTarget: null },
      }
      if (page === "settings") return ensureSettingsPageData(next)
      if (page === "new") return ensureSetupData(next)
      if (page === "ideas") return next.projects.data === null ? refreshProjects(next) : loadIdeas(next)
      if (page === "tasks") {
        const activity = next.taskList.loadState === "failed" ? refreshChatActivity(next) : { model: next, commands: [] }
        return next.loadState === "failed" ? {
          model: { ...activity.model, loadState: "loading" }, commands: [...activity.commands, FetchTasks({ background: false })],
        } : activity
      }
      if (page === "graph") return next.loadState === "ready"
        ? { model: next, commands: [FetchTasks({ background: true })] } : { model: next }
      if (page !== "improve") return { model: next }
      const queue = next.improve.loaded ? { model: next } : refreshImprovements(next)
      const catalog = ensureModelCatalog(queue.model)
      return { model: catalog.model, commands: [...(queue.commands ?? []), ...(catalog.commands ?? [])] }
    },
    ChangedImprovePrompt: ({ prompt }) => model.improve.sending
      ? { model }
      : { model: { ...model, improve: { ...model.improve, prompt, requestId: null, sendError: null } } },
    RemovedImproveProject: () => model.improve.sending ? { model } : {
      model: { ...model, improve: { ...model.improve, project: null, requestId: null, sendError: null } },
    },
    StoredImproveModel: () => ({ model }),
    OpenedImprove: ({ id, chatId }) => model.improve.sending || model.improve.queueMutation
      ? { model } : openImprovement(model, id, chatId),
    ClosedImprove: () => model.improve.sending || model.improve.queueMutation ? { model } : {
      model: { ...model, improve: { ...model.improve, selected: null } },
    },
    ToggledImproveList: () => {
      const { selected } = model.improve
      return selected === null ? { model } : { model: { ...model, improve: {
        ...model.improve, selected: { ...selected, listOpen: !selected.listOpen, slide: false },
      } } }
    },
    ChangedImproveSearch: ({ query }) => ({ model: { ...model, improve: { ...model.improve, query } } }),
    ToggledImproveChats: ({ id }) => ({
      model: { ...model, improve: { ...model.improve, expanded: model.improve.expanded.includes(id)
        ? model.improve.expanded.filter((taskId) => taskId !== id) : [...model.improve.expanded, id] } },
    }),
    ChangedImproveReply: ({ text }) => {
      const { selected } = model.improve
      return selected === null || model.improve.sending ? { model } : { model: { ...model, improve: {
        ...model.improve, selected: { ...selected, reply: text, requestId: null, sendError: null },
      } } }
    },
    ClickedNewImproveChat: () => {
      const { selected, sending, queueMutation } = model.improve
      if (selected === null || queueMutation || sending) return { model }
      return { model: beginQueueChange(model), commands: [CreateImproveChat({ taskId: selected.taskId, retryId: selected.newChatId })] }
    },
    ChangedImproveTask: ({ change }) => changeImproveTask(model, change),
    AppliedImproveTaskChange: ({ workspace, taskId, chatId }) => {
      const { selected } = model.improve
      const next = { ...model, improve: {
        ...model.improve, ...workspace, loaded: true, loadFailed: false, queueMutation: false,
        selected: selected === null ? null : { ...selected, titleEditor: null, newChatId: null },
      } }
      return chatId === undefined || selected?.taskId !== taskId ? { model: next } : openImprovement(next, taskId, chatId)
    },
    FailedImproveTaskChange: ({ error, newChatId }) => {
      const { selected } = model.improve
      return { model: { ...model, improve: { ...model.improve, queueMutation: false, queueError: error,
        selected: selected === null || newChatId === undefined ? selected : { ...selected, newChatId },
      } } }
    },
    OpenedImproveTitle: ({ target, text }) => model.improve.selected === null ? { model } : {
      model: { ...model, improve: { ...model.improve, selected: { ...model.improve.selected, titleEditor: { target, text } } } },
    },
    ChangedImproveTitle: ({ text }) => {
      const { selected } = model.improve
      return selected === null || selected.titleEditor === null ? { model } : {
        model: { ...model, improve: { ...model.improve, selected: { ...selected, titleEditor: { ...selected.titleEditor, text } } } },
      }
    },
    ClosedImproveTitle: () => model.improve.selected === null ? { model } : {
      model: { ...model, improve: { ...model.improve, selected: { ...model.improve.selected, titleEditor: null } } },
    },
    SubmittedImproveTitle: () => {
      const { selected } = model.improve
      const title = selected?.titleEditor?.text.trim() ?? ""
      if (selected === null || title === "" || title.length > 160) return { model }
      return changeImproveTask(model, { action: "rename", title,
        ...(selected.titleEditor?.target === "chat" ? { chatId: selected.chatId } : {}),
      })
    },
    SubmittedImproveReply: ({ delivery }) => {
      const { improve, settings } = model
      const { selected, sending, queueMutation } = improve
      const task = improve.tasks.find(({ id }) => id === selected?.taskId)
      const chat = task?.chats.find(({ id }) => id === selected?.chatId)
      if (selected === null || task === undefined || chat === undefined || task.complete || sending || queueMutation || settings.busy
        || !canSubmitText(selected.reply) || !composerModelAvailable(settings, "improve-chat", chat.model)) return { model }
      return {
        model: { ...model, improve: { ...improve, sending: true, selected: { ...selected, sendError: null } } },
        commands: [QueueImprovement({ prompt: selected.reply, requestId: selected.requestId, chatId: chat.id, delivery,
          model: effectiveComposerModel(settings, "improve-chat", chat.model) })],
      }
    },
    ChangedImproveInput: ({ id, action }) => {
      const { selected, queueMutation, sending, requests } = model.improve
      const run = requests.find((entry) => entry.id === id && entry.chatId === selected?.chatId)
      if (selected === null || run === undefined || queueMutation || sending || action === "edit" && selected.reply.trim() !== "") return { model }
      return { model: beginQueueChange(model), commands: [ChangeImproveInput({ id, action, chatId: selected.chatId, text: run.prompt })] }
    },
    AppliedImproveInput: ({ workspace, edit }) => {
      const { selected } = model.improve
      const edited = edit !== undefined && selected?.chatId === edit.chatId
      return { model: { ...model, improve: { ...model.improve, ...workspace, queueMutation: false,
        selected: edited ? { ...selected, reply: edit.text, requestId: null, sendError: null } : selected,
      } }, ...(edited && model.page === "improve" ? { commands: [FocusChatDraft()] } : {}) }
    },
    ToggledImproveUsage: ({ chatId, open }) => {
      const { selected } = model.improve
      if (selected?.chatId !== chatId || selected.usage.open === open) return { model }
      const next = { ...model, improve: { ...model.improve, selected: { ...selected, usage: { ...selected.usage, open } } } }
      return open && selected.usage.data === null ? refreshImproveUsage(next) : { model: next }
    },
    RefreshImproveUsage: () => refreshImproveUsage(model),
    ReceivedImproveUsage: ({ chatId, version, data }) => {
      const { selected, usageVersion } = model.improve
      return selected?.chatId !== chatId || version !== usageVersion ? { model } : {
        model: { ...model, improve: { ...model.improve, selected: { ...selected, usage: { ...selected.usage, data, loading: false, failed: false } } } },
      }
    },
    FailedImproveUsage: ({ chatId, version }) => {
      const { selected, usageVersion } = model.improve
      return selected?.chatId !== chatId || version !== usageVersion ? { model } : {
        model: { ...model, improve: { ...model.improve, selected: { ...selected, usage: { ...selected.usage, loading: false, failed: true } } } },
      }
    },
    SubmittedImprove: () => {
      const { prompt, project, requestId, sending, queueMutation } = model.improve
      if (sending || queueMutation || model.settings.busy || !canSubmitText(prompt)
        || !composerModelAvailable(model.settings, "improve", model.improve.model)) return { model }
      return {
        model: { ...model, improve: { ...model.improve, sending: true, sendError: null } },
        commands: [QueueImprovement({
          prompt, requestId, model: effectiveComposerModel(model.settings, "improve", model.improve.model),
          ...(project === null ? {} : { project }),
        })],
      }
    },
    RefreshImprove: () => model.page === "improve" ? refreshImprovements(model) : { model },
    ReceivedImprovements: ({ workspace, version }) => {
      if (version !== model.improve.loadVersion) return { model }
      const { selected } = model.improve
      const active = model.improve.requests.filter(({ chatId, status }) => chatId === selected?.chatId && status !== "done")
      const finished = workspace.requests.some(({ id, status }) => status === "done" && active.some((run) => run.id === id))
      const next = { ...model, improve: { ...model.improve, ...workspace, loading: false, loaded: true, loadFailed: false } }
      if (!finished) return { model: next }
      const usage = refreshImproveUsage(next, true)
      const provider = refreshProviderUsage(usage.model)
      return { model: provider.model, commands: [...usage.commands, ...provider.commands] }
    },
    FailedToLoadImprovements: ({ version }) => version !== model.improve.loadVersion ? { model } : ({
      model: { ...model, improve: { ...model.improve, loading: false, loadFailed: true } },
    }),
    QueuedImprovement: ({ request, chatId }) => {
      const { improve } = model
      const next: Model = { ...model, improve: {
        ...improve,
        requests: [request, ...model.improve.requests.filter((previous) => previous.id !== request.id)],
        ...(chatId === undefined ? { prompt: "", project: null, requestId: null, sendError: null } : {}),
        selected: improve.selected !== null && improve.selected.chatId === chatId
          ? { ...improve.selected, reply: "", requestId: null, sendError: null } : improve.selected,
        sending: false, loading: false, loadVersion: improve.loadVersion + 1,
        loaded: true,
      } }
      if (chatId === undefined && request.chatId != null) {
        const task = { id: request.chatId, title: request.title ?? request.prompt.slice(0, 160), description: request.prompt,
          complete: false, project: request.project ?? null, chats: [
            { id: request.chatId, title: request.title ?? null, model: request.model ?? null, createdAt: request.queuedAt, context: null },
          ] }
        const opened = openImprovement({ ...next, improve: {
          ...next.improve, tasks: [task, ...next.improve.tasks.filter(({ id }) => id !== task.id)],
        } }, task.id)
        const refresh = refreshImprovements(opened.model)
        return { model: refresh.model, commands: [...opened.commands, ...(refresh.commands ?? [])] }
      }
      return refreshImprovements(next)
    },
    FailedToQueueImprovement: ({ requestId, error, chatId }) => {
      const { improve } = model
      const { selected } = improve
      return { model: { ...model, improve: {
        ...improve, sending: false,
        ...(chatId === undefined ? { requestId, sendError: error } : {}),
        selected: selected !== null && selected.chatId === chatId ? { ...selected, requestId, sendError: error } : selected,
      } } }
    },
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
    MovedImproveInput: ({ id, target }) => moveImprovement(model, id, target, true),
    DroppedImproveInput: ({ target }) => moveImprovement(model, model.improve.draggedId, target, true),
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
    ClickedTheme: () => saveTheme(model, { ...model.theme, mode: activeTheme(model) === "dark" ? "light" : "dark" }),
    ToggledAutoTheme: () => saveTheme(model, {
      ...model.theme, mode: model.theme.mode === "auto" ? activeTheme(model) : "auto",
    }),
    SelectedTheme: ({ scheme, theme }) => theme === model.theme.themes[scheme] ? { model } : saveTheme(model, {
      ...model.theme, themes: { ...model.theme.themes, [scheme]: theme },
    }),
    SystemThemeChanged: ({ theme }) => ({ model: theme === model.systemTheme ? model : { ...model, systemTheme: theme } }),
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
      return { model: { ...model, graphRootId, graphTransition, graphPreview: null } }
    },
    ClickedRefresh: () => hasActiveTaskAction(model) || model.loadState === "loading"
      ? { model }
      : { model: { ...model, loadState: "loading" }, commands: [FetchTasks({ background: false })] },
    DeselectedGraphTask: () => model.graphTaskId === null && model.graphPreview === null
      ? { model }
      : { model: { ...model, graphTaskId: null, graphPreview: null } },
    PreviewedHoveredGraphTask: ({ id }) => !canPreviewGraphTask(model, id) || model.graphPreview?.pinned || model.graphPreview?.id === id
      ? { model } : { model: { ...model, graphPreview: { id, pinned: false } } },
    ClickedGraphTask: ({ id }) => {
      if (!canPreviewGraphTask(model, id)) return { model }
      if (model.graphPreview?.id === id) return openGraphTask(model, id)
      return { model: { ...model, graphTaskId: id, graphPreview: { id, pinned: true } } }
    },
    DismissedGraphTaskPreview: ({ id }) => model.graphPreview?.id === id
      ? { model: { ...model, graphPreview: null } } : { model },
    SelectedTask: ({ id, chatId }) => {
      if (!canLeaveTask(model)) return unsavedTask(model)
      if (model.thread?.taskId === id && (chatId === undefined || model.thread.chatId === chatId)) {
        return model.thread.listOpen ? { model: { ...model, thread: { ...model.thread, listOpen: false } } } : { model }
      }
      if (!model.tasks.some((task) => task.id === id)) return { model }
      if (model.page === "graph") return model.graphPreview?.id === id ? openGraphTask(model, id) : { model }
      return openThread(model, id, { chatId })
    },
    ChangedTaskSearch: ({ query }) => ({ model: { ...model, taskList: { ...model.taskList, query } } }),
    ToggledTaskChats: ({ id }) => {
      const { taskList } = model
      const expandedTaskIds = taskList.expandedTaskIds.includes(id)
        ? taskList.expandedTaskIds.filter((taskId) => taskId !== id)
        : [...taskList.expandedTaskIds, id]
      return { model: { ...model, taskList: { ...taskList, expandedTaskIds } } }
    },
    FollowingNewMessages: () => ({ model }),
    RetriedChatActivity: () => model.taskList.loadState === "loading" ? { model } : refreshChatActivity(model),
    PollTaskQueue: () => {
      if (model.page !== "tasks" || (model.taskList.version > 0 && model.taskList.loadState === "loading")) return { model }
      const activity = refreshChatActivity(model)
      return { ...activity, commands: [...activity.commands, ...(model.thread === null ? [FetchTasks({ background: true })] : [])] }
    },
    ReceivedChatActivity: ({ activity, version }) => version !== model.taskList.version ? { model } : ({
      model: { ...model, taskList: { ...model.taskList, activity, loadState: "ready" } },
    }),
    FailedToLoadChatActivity: ({ version }) => version !== model.taskList.version ? { model } : ({
      model: { ...model, taskList: { ...model.taskList, loadState: "failed" } },
    }),
    ClickedQueueOverride: ({ taskId, chatId, messageId }) => {
      const { taskList } = model
      const chat = taskList.activity.find((chat) => chat.taskId === taskId && chat.id === chatId)
      if ((chat?.queueMessageId ?? chat?.queuePosition) !== messageId || chat?.mode === "discussion" || chat?.queueOverride
        || taskList.overridingMessages.includes(messageId)) return { model }
      return {
        model: { ...model, taskList: {
          ...taskList, overridingMessages: [...taskList.overridingMessages, messageId], overrideError: null,
        } },
        commands: [OverrideQueuedBuild({ taskId, chatId, messageId })],
      }
    },
    AppliedQueueOverride: ({ messageId }) => {
      const { taskList } = model
      const next: Model = { ...model, taskList: {
        ...taskList, overridingMessages: taskList.overridingMessages.filter((id) => id !== messageId),
        activity: taskList.activity.map((chat) => (chat.queueMessageId ?? chat.queuePosition) === messageId ? { ...chat, queueOverride: true } : chat),
      } }
      return model.page === "tasks" ? refreshChatActivity(next) : { model: next }
    },
    FailedQueueOverride: ({ messageId, error }) => {
      const { taskList } = model
      const next = { ...model, taskList: {
        ...taskList, overridingMessages: taskList.overridingMessages.filter((id) => id !== messageId), overrideError: error,
      } }
      return model.page === "tasks" ? refreshChatActivity(next) : { model: next }
    },
    MeasuredGraphChatOrigin: ({ id, origin }) =>
      model.page === "graph" && model.graphPreview?.id === id && !model.graphTransition.active
        ? openThread(model, id, { entrance: origin ?? "none" })
        : { model },
    FinishedGraphChatEntrance: ({ version }) => {
      const { thread } = model
      return thread === null || typeof thread.entrance === "string" || version !== model.threadVersion
        ? { model }
        : { model: { ...model, thread: { ...thread, entrance: "none" } } }
    },
    ToggledTaskList: () => model.thread === null ? { model } : {
      model: { ...model, thread: { ...model.thread, listOpen: !model.thread.listOpen } },
    },
    ClosedThread: () => {
      if (!canLeaveTask(model)) return unsavedTask(model)
      if (model.thread === null) return { model }
      const activity = refreshChatActivity({ ...navigateToPage(model, "tasks"), thread: null, draft: null, error: null })
      return { ...activity, commands: [...activity.commands, FetchTasks({ background: true })] }
    },
    ViewedThreadGraph: () => {
      if (!canLeaveTask(model)) return unsavedTask(model)
      const task = currentTask(model)
      if (task === undefined) return { model }
      return { model: {
        ...navigateToPage(model, "graph"), thread: null, draft: null, error: null, graphTaskId: task.id,
        graphRootId: graphRootForTask(layoutGraph(model.tasks), task.id, model.graphRootId),
      }, commands: [FetchTasks({ background: true })] }
    },
    ClickedThreadDetails: ({ id }) => {
      const task = currentTask(model)
      return task?.id === id && model.draft === null && !hasActiveTaskAction(model)
        ? { model: { ...model, draft: taskDraft(task), error: null } } : { model }
    },
    OpenedTitleEditor: ({ target, text }) => {
      const { thread } = model
      return thread?.loadState !== "ready" || !canLeaveTask(model) ? { model } : {
        model: { ...model, thread: { ...thread, titleEditor: { target, text }, error: null } },
      }
    },
    ClosedTitleEditor: () => model.thread === null || model.thread.savingTitle ? { model } : {
      model: { ...model, thread: { ...model.thread, titleEditor: null } },
    },
    ChangedTitleText: ({ text }) => {
      const { thread } = model
      return thread === null || thread.titleEditor === null || thread.savingTitle ? { model } : {
        model: { ...model, thread: { ...thread, titleEditor: { ...thread.titleEditor, text } } },
      }
    },
    SubmittedTitleChange: ({ regenerate }) => {
      const { thread } = model
      if (thread === null || thread.titleEditor === null || thread.chatId === null || !canLeaveTask(model)) return { model }
      const { target, text } = thread.titleEditor
      const title = text.trim()
      if (!regenerate && (title === "" || title.length > 160)) return { model }
      if (regenerate && target === "chat" && !thread.messages.some(({ role }) => role === "user")) return { model }
      const change: TitleChange = {
        ...(target === "chat" ? { chatId: thread.chatId } : {}), ...(regenerate ? {} : { title }),
      }
      return {
        model: { ...model, thread: { ...thread, savingTitle: true, error: null } },
        commands: [ChangeTitle({ taskId: thread.taskId, version: model.threadVersion, change })],
      }
    },
    SavedTitleChange: ({ version, change }) => {
      const { thread } = model
      if (thread === null || version !== model.threadVersion) return { model }
      return {
        model: { ...model, threadVersion: version + 1, thread: {
          ...thread, savingTitle: false, polling: true, titleEditor: null,
          metadataPending: change.title === undefined || thread.metadataPending === true,
        } },
        commands: [FetchTaskChat({ taskId: thread.taskId, chatId: thread.chatId, version: version + 1, background: true })],
      }
    },
    FailedTitleChange: ({ version, error }) => model.thread === null || version !== model.threadVersion ? { model } : {
      model: { ...model, thread: { ...model.thread, savingTitle: false, error } },
    },
    ChangedThreadPrompt: ({ text }) => model.newThread.saving ? { model } : ({
      model: { ...model, newThread: { ...model.newThread, text, requestId: null, error: null } },
    }),
    StartedFollowUp: ({ id }) => {
      if (!canLeaveTask(model)) return unsavedTask(model)
      if (currentTask(model)?.id !== id) return { model }
      return ensureSetupData({
        ...navigateToPage(model, "new"), thread: null, draft: null, error: null,
        newThread: { ...emptyNewThread, source: { id, relation: "follow_up" } },
      })
    },
    ChangedThreadRelation: ({ relation }) => {
      const { newThread } = model
      if (newThread.saving || newThread.source === null) return { model }
      return { model: {
        ...model, newThread: { ...newThread, source: { ...newThread.source, relation }, requestId: null, error: null },
      } }
    },
    ClearedThreadSource: () => model.newThread.saving ? { model } : ({
      model: { ...model, newThread: { ...model.newThread, source: null, requestId: null, error: null } },
    }),
    SubmittedNewThread: () => {
      const { newThread } = model
      const text = ideaPrompt(newThread)
      if (hasActiveTaskAction(model) || model.loadState === "loading" || model.settings.busy || !canSubmitText(text)
        || !composerModelAvailable(model.settings, "new", newThread.model) || !canStartInProject(model)) return { model }
      const { source, idea, requestId, mode, override } = newThread
      return {
        model: { ...model, newThread: { ...newThread, saving: true, error: null } },
        commands: [CreateThread({
          text, source, requestId, mode, override, expectedProjectDirectory: idea?.directory ?? null,
          model: effectiveComposerModel(model.settings, "new", newThread.model), projectName: selectedThreadProject(model),
        })],
      }
    },
    CreatedThread: ({ result: { task, sourceTask } }) => {
      const tasks = mergeTasks(model.tasks, ...(sourceTask === null ? [task] : [sourceTask, task]))
      const opened = openThread({ ...withTasks(model, tasks), newThread: emptyNewThread }, task.id)
      const preference = task.project?.name
      if (model.newThread.source !== null || preference === undefined ||
        !model.projects.data?.projects.some(({ name }) => name === preference)) return opened
      return {
        model: { ...opened.model, projects: { ...opened.model.projects, preferred: preference } },
        commands: [...opened.commands, StorePreferredProject({ name: preference })],
      }
    },
    FailedToCreateThread: ({ error, requestId }) => ({
      model: { ...model, newThread: { ...model.newThread, saving: false, error, requestId } },
    }),
    SelectedChatMode: ({ target, mode }) => {
      if (hasActiveTaskAction(model)) return { model }
      if (target === "new") return { model: { ...model, newThread: {
        ...model.newThread, mode, override: false, requestId: null, error: null,
      } } }
      const { thread } = model
      return thread?.loadState !== "ready" || thread.modeLocked ? { model } : { model: { ...model, thread: {
        ...thread, modeChoice: mode, override: false, requestId: null, error: null,
      } } }
    },
    ToggledChatOverride: ({ target }) => {
      if (hasActiveTaskAction(model)) return { model }
      if (target === "new") return model.newThread.mode === "discussion" ? { model } : { model: { ...model, newThread: {
        ...model.newThread, override: !model.newThread.override, requestId: null, error: null,
      } } }
      const { thread } = model
      return thread?.loadState !== "ready" || (thread.modeChoice ?? thread.mode) === "discussion"
        ? { model } : { model: { ...model, thread: { ...thread, override: !thread.override, requestId: null, error: null } } }
    },
    SelectedTaskChat: ({ id }) => {
      const { thread } = model
      if (thread === null || hasActiveTaskAction(model) || thread.chatId === id || !thread.chats.some((chat) => chat.id === id)) {
        return { model }
      }
      const version = model.threadVersion + 1
      return {
        model: { ...model, threadVersion: version, thread: {
          ...thread, ...emptyChat, chatId: id, entrance: "none", loadState: "loading",
        } },
        commands: [FetchTaskChat({ taskId: thread.taskId, chatId: id, version, background: false })],
      }
    },
    ClickedNewTaskChat: () => {
      const { thread } = model
      if (thread === null || thread.loadState !== "ready" || hasActiveTaskAction(model)) return { model }
      return {
        model: { ...model, thread: { ...thread, creatingChat: true, error: null } },
        commands: [CreateTaskChat({
          taskId: thread.taskId, requestId: thread.createChatRequestId, version: model.threadVersion,
        })],
      }
    },
    CreatedTaskChat: ({ conversation: { task, ...conversation }, version }) => {
      const { thread } = model
      if (thread === null || version !== model.threadVersion) return { model }
      return {
        model: {
          ...syncConversationTask(model, task), threadVersion: version + 1, thread: {
            ...thread, ...emptyChat, ...conversation,
            entrance: "none", loadState: "ready", creatingChat: false, createChatRequestId: null,
          },
        },
        commands: [RevealTaskChat()],
      }
    },
    FailedToCreateTaskChat: ({ error, requestId, version }) => model.thread === null || version !== model.threadVersion
      ? { model }
      : { model: { ...model, thread: { ...model.thread, error, creatingChat: false, createChatRequestId: requestId } } },
    RetryTaskChat: () => {
      const { thread } = model
      return thread?.loadState !== "failed" ? { model } : {
        model: { ...model, thread: { ...thread, loadState: "loading" } },
        commands: [FetchTaskChat({ taskId: thread.taskId, chatId: thread.chatId, version: model.threadVersion, background: false })],
      }
    },
    PollTaskChat: () => {
      const { thread } = model
      if (model.page !== "tasks" || thread?.loadState !== "ready" || thread.polling || hasActiveTaskAction(model)) return { model }
      return {
        model: { ...model, thread: { ...thread, polling: true } },
        commands: [FetchTaskChat({ taskId: thread.taskId, chatId: thread.chatId, version: model.threadVersion, background: true })],
      }
    },
    ReceivedTaskChat: ({ conversation: { task, ...conversation }, version, background }) => {
      const { thread } = model
      if (thread === null || version !== model.threadVersion) return { model }
      const next: Model = { ...syncConversationTask(model, task), thread: { ...thread, ...conversation, loadState: "ready", polling: false } }
      const finished = (thread.turnState === "running" || thread.turnState === "queued")
        && conversation.turnState !== "running" && conversation.turnState !== "queued"
      const usage = !background || finished ? refreshChatUsage(next, finished) : { model: next, commands: [] }
      const providerUsage = finished ? refreshProviderUsage(usage.model) : { model: usage.model, commands: [] }
      const commands = [
        ...usage.commands, ...providerUsage.commands, ...(background ? [] : [RevealTaskChat()]),
      ]
      if (conversation.turnState === "model_unavailable" && thread.turnState !== "model_unavailable") {
        const refreshed = refreshModelCatalog(providerUsage.model)
        return { ...refreshed, commands: [...(refreshed.commands ?? []), ...commands] }
      }
      return { model: providerUsage.model, commands }
    },
    RevealedTaskChat: () => ({ model }),
    FailedToLoadTaskChat: ({ version, background }) => model.thread === null || version !== model.threadVersion
      ? { model } : { model: { ...model, thread: { ...model.thread, polling: false, loadState: background ? "ready" : "failed" } } },
    ToggledChatUsage: ({ chatId, open }) => {
      const { thread } = model
      if (thread?.chatId !== chatId || thread.usage.open === open) return { model }
      const next = { ...model, thread: { ...thread, usage: { ...thread.usage, open } } }
      return open && thread.usage.data === null ? refreshChatUsage(next) : { model: next }
    },
    RefreshChatUsage: () => refreshChatUsage(model),
    ReceivedChatUsage: ({ chatId, version, data }) => model.thread?.chatId !== chatId || model.chatUsageVersion !== version ? { model }
      : { model: { ...model, thread: { ...model.thread, usage: { ...model.thread.usage, data, loading: false, failed: false } } } },
    FailedChatUsage: ({ chatId, version }) => model.thread?.chatId !== chatId || model.chatUsageVersion !== version ? { model }
      : { model: { ...model, thread: { ...model.thread, usage: { ...model.thread.usage, loading: false, failed: true } } } },
    SavedTaskChatModel: ({ model: selection, version }) => model.thread === null || version !== model.threadVersion
      ? { model } : { model: { ...model, threadVersion: version + 1, thread: { ...model.thread, model: selection, savingModel: false, polling: false } } },
    FailedToSaveTaskChatModel: ({ error, version }) => model.thread === null || version !== model.threadVersion
      ? { model } : refreshModelCatalog({ ...model, thread: { ...model.thread, savingModel: false, error } }),
    ChangedThreadReply: ({ text }) => model.thread === null || model.thread.sending || model.thread.creatingChat || model.thread.queueBusy ? { model } : ({
      model: { ...model, thread: { ...model.thread, reply: text, requestId: null, error: null } },
    }),
    SubmittedThreadReply: ({ delivery }) => {
      const { thread } = model
      const task = currentTask(model)
      if (thread === null || thread.chatId === null || thread.loadState !== "ready" || task === undefined || hasActiveTaskAction(model)
        || model.dirty || !canSubmitText(thread.reply)
        || model.settings.busy || !composerModelAvailable(model.settings, "chat", thread.model)) return { model }
      const waiting = unmetPrerequisites(task, new Map(model.tasks.map((entry) => [entry.id, entry]))).length > 0
      const status = taskStatus(task, waiting)
      if (status === "blocked" || status === "done") return { model }
      return {
        model: { ...model, thread: { ...thread, sending: true, error: null } },
        commands: [SendThreadReply({
          taskId: thread.taskId, chatId: thread.chatId, text: thread.reply, requestId: thread.requestId, version: model.threadVersion,
          mode: thread.modeLocked ? thread.mode ?? "build" : thread.modeChoice ?? thread.mode ?? "build", override: thread.override, delivery,
        })],
      }
    },
    SentThreadReply: ({ message, version, delivery }) => {
      const { thread } = model
      if (thread === null || version !== model.threadVersion) return { model }
      const messages = thread.messages.some(({ id }) => id === message.id) ? thread.messages : [...thread.messages, { ...message, delivery, turnState: "queued" as const }]
      return { model: { ...model, threadVersion: version + 1, thread: {
        ...thread, messages, reply: "", sending: false, requestId: null, polling: false,
        mode: thread.modeLocked ? thread.mode : thread.modeChoice ?? thread.mode, modeLocked: true, modeChoice: null, override: false,
        turnState: thread.turnState === "running" ? "running" : "queued",
      } } }
    },
    FailedToSendThreadReply: ({ error, requestId, version }) => model.thread === null || version !== model.threadVersion
      ? { model } : { model: { ...model, thread: { ...model.thread, error, requestId, sending: false } } },
    ChangedChatQueue: ({ change }) => changeChatQueue(model, change),
    AppliedChatQueueChange: ({ version, result: { conversation: { task, ...conversation }, draft } }) => {
      const { thread } = model
      if (thread === null || version !== model.threadVersion) return { model }
      const reply = draft === null ? thread.reply : [draft.text, thread.reply].filter(Boolean).join("\n\n")
      return {
        model: { ...syncConversationTask(model, task), thread: {
          ...thread, ...conversation, queueBusy: false, reply,
          ...(draft === null ? {} : { requestId: null, override: thread.override || draft.override }),
        } },
        commands: draft === null ? [] : [FocusChatDraft()],
      }
    },
    FailedChatQueueChange: ({ version, error }) => {
      const { thread } = model
      if (thread === null || version !== model.threadVersion) return { model }
      return {
        model: { ...model, thread: { ...thread, queueBusy: false, polling: true, error } },
        commands: [FetchTaskChat({ taskId: thread.taskId, chatId: thread.chatId, version, background: true })],
      }
    },
    DraggedChatInput: ({ id }) => model.thread === null || model.thread.queueBusy ? { model }
      : { model: { ...model, thread: { ...model.thread, queueDragged: id } } },
    TargetedChatInput: ({ id }) => model.thread === null || model.thread.queueDragged === null || model.thread.queueDragged === id
      ? { model } : { model: { ...model, thread: { ...model.thread, queueTarget: id } } },
    LeftChatInput: ({ id }) => model.thread?.queueTarget !== id ? { model }
      : { model: { ...model, thread: { ...model.thread, queueTarget: null } } },
    EndedChatInputDrag: () => model.thread === null ? { model }
      : { model: { ...model, thread: { ...model.thread, queueDragged: null, queueTarget: null } } },
    DroppedChatInput: ({ target }) => moveChatInput(model, model.thread?.queueDragged ?? null, target),
    MovedChatInput: ({ id, target }) => moveChatInput(model, id, target),
    FocusedChatDraft: () => ({ model }),
    SubmittedThreadStatus: ({ status }) => {
      const task = currentTask(model)
      if (!canLeaveTask(model) || task === undefined || model.loadState === "loading" || status === task.status) return { model }
      if (status === "pending" && task.status !== "done" && task.status !== "in_progress" && task.status !== "waiting_on_input") {
        return { model }
      }
      if (status === "done" && unmetPrerequisites(task, new Map(model.tasks.map((entry) => [entry.id, entry]))).length > 0) {
        return { model }
      }
      const draft = { ...taskDraft(task), status }
      return {
        model: { ...model, taskAction: "saving", error: null },
        commands: [SaveTask({ draft, keepEditor: model.draft !== null })],
      }
    },
    ClosedEditor: () => model.taskAction !== "idle"
      ? { model }
      : { model: { ...model, draft: null, dirty: false, error: null } },
    ChangedText: ({ field, value }) => editDraft(model, (draft) => ({ ...draft, [field]: value })),
    ChangedPriority: ({ value }) => editDraft(model, (draft) => ({ ...draft, priority: value })),
    ToggledPrerequisite: ({ id }) => editDraft(model, (draft) => ({
      ...draft,
      prerequisiteIds: draft.prerequisiteIds.includes(id)
        ? draft.prerequisiteIds.filter((prerequisite) => prerequisite !== id)
        : [...draft.prerequisiteIds, id],
    })),
    SubmittedTask: () => model.draft === null || model.taskAction !== "idle" || !model.dirty || model.loadState === "loading"
      ? { model }
      : { model: { ...model, taskAction: "saving", error: null }, commands: [SaveTask({ draft: model.draft, keepEditor: true })] },
    ClickedRemoveTask: () => model.draft === null || model.taskAction !== "idle" || model.loadState === "loading"
      ? { model }
      : { model: { ...model, taskAction: "confirmingRemoval", error: null } },
    CancelledTaskRemoval: () => model.taskAction === "confirmingRemoval"
      ? { model: { ...model, taskAction: "idle" } }
      : { model },
    ConfirmedTaskRemoval: () => {
      const draft = model.draft
      if (draft === null || model.taskAction !== "confirmingRemoval") return { model }
      return {
        model: { ...model, taskAction: "removing" },
        commands: [RemoveTask({ id: draft.id, revision: draft.revision })],
      }
    },
    RefreshTaskMetadata: () => ({ model, commands: [FetchTasks({ background: true })] }),
    ReceivedTasks: ({ tasks, background }) => {
      if (background) {
        if (model.thread !== null || model.loadState !== "ready" || (model.page !== "tasks" && model.page !== "graph")) return { model }
        const updates = new Map(tasks.map((task) => [task.id, task]))
        const next = { ...model, tasks: model.tasks.map((task) => {
          const update = updates.get(task.id)
          return update !== undefined && update.revision >= task.revision ? update : task
        }) }
        return model.page === "tasks" && model.tasks.some(({ metadataPending }) => metadataPending)
          ? refreshChatActivity(next) : { model: next }
      }
      const current = tasks.find((task) => task.id === model.draft?.id)
      const draft = model.draft !== null && !model.dirty
        ? current === undefined ? null : taskDraft(current)
        : model.draft
      return checkFirstRun({ ...withTasks(model, tasks), loadState: "ready", draft })
    },
    FailedToLoadTasks: ({ background }) => background ? { model } : { model: { ...model, loadState: "failed" } },
    SavedTask: ({ task, keepEditor }) => {
      const tasks = mergeTasks(model.tasks, task)
      return { model: {
        ...withTasks(model, tasks), draft: keepEditor ? taskDraft(task) : null, dirty: false, taskAction: "idle", error: null,
        thread: taskAgents() && task.status === "done" && model.thread?.taskId === task.id ? { ...model.thread, metadataPending: true } : model.thread,
      } }
    },
    RemovedTask: ({ id }) => {
      const tasks = model.tasks.filter((task) => task.id !== id).map((task) => {
        if (task.sourceTaskId !== id && !task.prerequisiteIds.includes(id)) return task
        return {
          ...task, sourceTaskId: task.sourceTaskId === id ? null : task.sourceTaskId,
          prerequisiteIds: task.prerequisiteIds.filter((prerequisite) => prerequisite !== id),
        }
      })
      const refreshed = refreshChatActivity({
        ...withTasks(model, tasks), loadState: "loading", thread: null, draft: null, dirty: false, taskAction: "idle", error: null,
      })
      return { ...refreshed, commands: [FetchTasks({ background: false }), ...refreshed.commands] }
    },
    FailedTaskAction: ({ message }) => ({ model: { ...model, taskAction: "idle", error: message } }),
  })

export const update = (model: Model, message: Message): NavigationUpdate => {
  const result = updateModel(model, message)
  if (message._tag === "ChangedRoute" || message._tag === "UpdatedRouteHistory") return result

  const next = result.model
  if (next.navigation.pending !== null) {
    const resolved = resolveRoute(next)
    return { model: resolved.model, commands: [...(result.commands ?? []), ...(resolved.commands ?? [])] }
  }
  if (message._tag === "ReceivedTaskChat" || message._tag === "ReceivedProjects") {
    // Loading a default chat or project does not replace the requested address.
    if (next.page === model.page) return result
  }
  let route = routeForModel(next)
  if (message._tag === "OpenedImprove" && message.chatId === undefined && route.page === "improve" && route.taskId === message.id) {
    route = { ...route, chatId: null }
  }
  const changed = routePath(routeForModel(next)) !== routePath(routeForModel(model))
  const resumed = model.navigation.error !== null && next.navigation.error === null
    || model.navigation.pending !== null && next.navigation.pending === null
  if (!changed && !resumed) return result

  const path = routePath(route)
  if (path === model.navigation.path) return result
  const position = model.navigation.position + 1
  return {
    model: { ...next, navigation: { path, position, pending: null, error: null } },
    commands: [...(result.commands ?? []), WriteLocation({ path, position, replace: false })],
  }
}
