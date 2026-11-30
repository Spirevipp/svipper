import type { Html, HtmlBuilder } from "foldkit/html"

import type { Task, TaskChatActivity } from "../api"
import { chatGroup, chatOverview, chatSections, chatSidebarRow, chatWorkspace } from "./chat-workspace"
import { graphChatExpansion } from "./graph-chat-transition"
import { Message, type Model } from "./model"
import { taskStatusTag } from "./status-tag"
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
  task: Task, status: Task["status"], chats: readonly TaskChatActivity[], expanded: boolean, h: HtmlBuilder<Message>,
) => {
  const lastActive = chats.reduce((active, chat, index) =>
    active < 0 || chat.lastActivityAt >= chats[active]!.lastActivityAt ? index : active, -1)
  const activeChat = chats[lastActive]
  const activeLabel = activeChat === undefined ? "—" : chatLabel(activeChat, lastActive, task)
  return chatOverview({
    id: task.id, title: task.title, activeLabel, expanded, status: taskStatusTag(status, h),
    onToggle: Message.ToggledTaskChats({ id: task.id }),
    onOpen: Message.SelectedTask(activeChat === undefined ? { id: task.id } : { id: task.id, chatId: activeChat.id }),
    chats: chats.map((chat, index) => ({
      id: chat.id, label: chatLabel(chat, index, task), onOpen: Message.SelectedTask({ id: task.id, chatId: chat.id }),
    })),
  }, h)
}

export const tasksView = (model: Model, editor: Html | null, h: HtmlBuilder<Message>): Html => {
  const byId = new Map(model.tasks.map((task) => [task.id, task]))
  const tasksBySection = Map.groupBy(model.tasks.map((task) => ({
    task, status: taskStatus(task, unmetPrerequisites(task, byId).length > 0),
  })), ({ status }) => sectionByStatus[status])
  const showSections = model.loadState === "ready" || model.tasks.length > 0
  const { thread } = model
  const chatsByTask = Map.groupBy(model.taskList.activity, ({ taskId }) => taskId)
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
          ...(messageId == null || chat.mode === "discussion" || chat.queueOverride ? [] : [h.button([
            h.Class("button button--compact tasks__queue-action"), h.Type("button"),
            h.AriaLabel(`Override ${label}`), h.Title("Allow the next queued message to run alongside other builds"), h.Disabled(saving),
            h.OnClick(Message.ClickedQueueOverride({ taskId: task.id, chatId: chat.id, messageId })),
          ], [saving ? "Applying…" : "Override"])]),
        ])
      })),
    ])]),
    ...(showSections ? chatSections.map(({ id, label }) => chatGroup(
      `tasks-${id}`, label, (tasksBySection.get(id) ?? []).map(({ task, status }) =>
        thread === null ? taskOverview(task, status, chatsByTask.get(task.id) ?? [], expandedTasks.has(task.id), h)
          : chatSidebarRow(task.id, task.title, task.id === thread.taskId, Message.SelectedTask({ id: task.id }), h),
      ), "task", h,
    )) : []),
  ]
  return chatWorkspace({
    id: "tasks", title: "Tasks", listLabel: "Task list", groups, onToggleList: Message.ToggledTaskList(),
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
