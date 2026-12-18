import { modes, taskAgents } from "./access"
import type { Html, HtmlBuilder } from "foldkit/html"

import type { Task, TaskChatActivity } from "../api"
import { chatGroup, chatListFilter, chatOverview, chatSections, chatWorkspace } from "./chat-workspace"
import { graphChatExpansion } from "./graph-chat-transition"
import { Message, type Model } from "./model"
import { taskStatusLabel, taskStatusTag } from "./status-tag"
import { taskStatus, unmetPrerequisites } from "./task-status"
import { chatLabel, chatModeLabels, threadView } from "./thread-view"

const sectionByStatus = {
  waiting_on_input: "waiting",
  in_progress: "active",
  todo: "paused",
  pending: "paused",
  blocked: "blocked",
  done: "complete",
} satisfies Record<Task["status"], (typeof chatSections)[number]["id"]>

const taskOverview = (
  task: Task, status: Task["status"], chats: readonly TaskChatActivity[], expanded: boolean, active: boolean,
  selectedChatId: string | null, h: HtmlBuilder<Message>,
) => {
  const lastActive = chats.reduce((active, chat, index) =>
    active < 0 || chat.lastActivityAt >= chats[active]!.lastActivityAt ? index : active, -1)
  const activeChat = chats[lastActive]
  const activeLabel = activeChat === undefined ? "—" : chatLabel(activeChat, lastActive, task)
  return chatOverview({
    id: task.id, title: task.title, activeLabel, expanded, active, status: taskStatusTag(status, h),
    onToggle: Message.ToggledTaskChats({ id: task.id }),
    onOpen: Message.SelectedTask(active || activeChat === undefined ? { id: task.id } : { id: task.id, chatId: activeChat.id }),
    chats: chats.map((chat, index) => ({
      id: chat.id, label: chatLabel(chat, index, task), active: active && chat.id === selectedChatId,
      onOpen: Message.SelectedTask({ id: task.id, chatId: chat.id }),
    })),
  }, h)
}

export const tasksView = (model: Model, editor: Html | null, h: HtmlBuilder<Message>): Html => {
  const byId = new Map(model.tasks.map((task) => [task.id, task]))
  const { query } = model.taskList
  const filtering = query.trim() !== ""
  const matches = chatListFilter(query)
  const chatsByTask = Map.groupBy(model.taskList.activity, ({ taskId }) => taskId)
  const tasksBySection = Map.groupBy(model.tasks.flatMap((task) => {
    const status = taskStatus(task, unmetPrerequisites(task, byId).length > 0)
    const section = chatSections.find(({ id }) => id === sectionByStatus[status])
    const chats = chatsByTask.get(task.id) ?? []
    return !filtering || matches([task.title, task.description, taskStatusLabel(status), section?.label ?? "", ...task.tags,
      ...chats.map((chat, index) => chatLabel(chat, index, task))]) ? [{ task, status }] : []
  }), ({ status }) => sectionByStatus[status])
  const showSections = model.loadState === "ready" || model.tasks.length > 0
  const { thread } = model
  const queuedChats = model.taskList.activity.filter(({ running, queuedInputs, taskId }) =>
    byId.has(taskId) && (running || (queuedInputs ?? 0) > 0)).sort((a, b) =>
    Number(b.running ?? false) - Number(a.running ?? false) || (a.queuePosition ?? 0) - (b.queuePosition ?? 0))
  const expandedTasks = new Set(model.taskList.expandedTaskIds)
  const activeTask = thread === null ? undefined : byId.get(thread.taskId)
  const origin = thread !== null && typeof thread.entrance !== "string" && activeTask !== undefined ? thread.entrance : null
  const groups: Html[] = [
    ...(model.loadState === "loading" && !showSections
      ? [h.p([h.Class("tasks__loading"), h.Role("status")], ["Loading tasks…"])]
      : []),
    ...(model.loadState === "failed" ? [h.div([h.Class("workspace__error tasks__load-error")], [
      h.span([h.Role("alert")], ["Could not load tasks."]),
      h.button([
        h.Class("button button--compact"), h.Type("button"), h.Disabled(model.taskAction !== "idle"),
        h.OnClick(Message.ClickedRefresh()),
      ], ["Retry"]),
    ])] : []),
    ...(thread === null && model.taskList.loadState === "failed" ? [h.div([h.Class("workspace__error tasks__load-error")], [
      h.span([h.Role("alert")], ["Could not load task chats."]),
      h.button([
        h.Class("button button--compact"), h.Type("button"), h.OnClick(Message.RetriedChatActivity()),
      ], ["Retry"]),
    ])] : []),
    ...(model.taskList.overrideError === null ? [] : [h.p([h.Class("workspace__error tasks__load-error"), h.Role("alert")], [
      model.taskList.overrideError,
    ])]),
    ...(queuedChats.length === 0 ? [] : [h.section([
      h.Key("queue"), h.Class("panel tasks__group"), h.AriaLabelledBy("task-queue-title"),
    ], [
      h.div([h.Class("panel__heading tasks__heading")], [h.h2([h.Id("task-queue-title"), h.Class("panel__title")], ["Task queue"])]),
      h.ul([h.Class("tasks__list"), h.Role("list")], queuedChats.map((chat) => {
        const task = byId.get(chat.taskId)!
        const label = chatLabel(chat, chatsByTask.get(task.id)?.indexOf(chat) ?? 0, task)
        const waiting = chat.queuedInputs ?? 0
        const status = chat.running ? waiting > 0 ? `Running · ${waiting} queued` : "Running" : `${waiting} queued`
        const messageId = chat.queueMessageId ?? chat.queuePosition
        const saving = messageId != null && model.taskList.overridingMessages.includes(messageId)
        return h.li([h.Key(chat.id), h.Class("tasks__task tasks__queue-row")], [
          h.button([
            h.Class("tasks__task-button"), h.Type("button"), h.OnClick(Message.SelectedTask({ id: task.id, chatId: chat.id })),
          ], [
            h.span([h.Class("tasks__task-title"), h.Title(label)], [label]),
            h.span([h.Class("tasks__queue-state")], [
              `${chatModeLabels[chat.mode ?? "build"]} · ${status}${chat.queueOverride ? " · Override on" : ""}`,
            ]),
          ]),
          ...(!taskAgents() || messageId == null || chat.mode === "discussion" || chat.queueOverride ? [] : [h.button([
            h.Class("button button--compact tasks__queue-action"), h.Type("button"),
            h.AriaLabel(`Override ${label}`), h.Title("Allow the next queued message to run alongside other builds"), h.Disabled(saving),
            h.OnClick(Message.ClickedQueueOverride({ taskId: task.id, chatId: chat.id, messageId })),
          ], [saving ? "Applying…" : "Override"])]),
        ])
      })),
    ])]),
    ...(showSections && filtering && tasksBySection.size === 0 ? [
      h.p([h.Key("task-search-empty"), h.Class("tasks__loading"), h.Role("status")], ["No matching tasks."]),
    ] : []),
    ...(showSections ? chatSections.filter(({ id }) => !filtering || tasksBySection.has(id)).map(({ id, label }) => chatGroup(
      `tasks-${id}`, label, (tasksBySection.get(id) ?? []).map(({ task, status }) => taskOverview(
        task, status, chatsByTask.get(task.id) ?? [], expandedTasks.has(task.id), task.id === thread?.taskId, thread?.chatId ?? null, h,
      )), "task", h,
    )) : []),
  ]
  return chatWorkspace({
    id: "tasks", title: modes.tasks === "readonly" ? "Tasks · Read-only" : "Tasks", listLabel: "Task list", groups, onToggleList: Message.ToggledTaskList(),
    query, searchLabel: "Search tasks", onSearch: (query) => Message.ChangedTaskSearch({ query }),
    ...(thread === null ? {} : {
      listOpen: thread.listOpen, slide: thread.entrance === "slide", expanding: origin !== null, withDetails: editor !== null,
      conversation: [
        threadView(model, thread, h),
        ...(editor === null ? [] : [editor]),
        ...(origin === null || activeTask === undefined ? [] : [
          graphChatExpansion(origin, activeTask, taskStatus(activeTask, unmetPrerequisites(activeTask, byId).length > 0), model.threadVersion, h),
        ]),
      ],
    }),
  }, h)
}
