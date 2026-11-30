import type { Html, HtmlBuilder } from "foldkit/html"

import type { Task, TaskChatActivity } from "../api"
import { graphChatExpansion } from "./graph-chat-transition"
import { Message, type Model } from "./model"
import { taskStatusTag } from "./status-tag"
import { taskStatus, unmetPrerequisites } from "./task-status"
import { chatLabel, chatModeLabels, threadView } from "./thread-view"

const sections = [
  { id: "waiting", label: "Waiting on User" },
  { id: "active", label: "Active / working" },
  { id: "paused", label: "Not started / paused" },
  { id: "blocked", label: "Blocked" },
  { id: "complete", label: "Complete" },
] as const

const sectionByStatus = {
  waiting_on_input: "waiting",
  in_progress: "active",
  todo: "paused",
  pending: "paused",
  blocked: "blocked",
  done: "complete",
} satisfies Record<Task["status"], (typeof sections)[number]["id"]>

const taskOverview = (
  task: Task, status: Task["status"], chats: readonly TaskChatActivity[], expanded: boolean, h: HtmlBuilder<Message>,
) => {
  const lastActive = chats.reduce((active, chat, index) =>
    active < 0 || chat.lastActivityAt >= chats[active]!.lastActivityAt ? index : active, -1)
  const activeChat = chats[lastActive]
  const activeLabel = activeChat === undefined ? "—" : chatLabel(activeChat, lastActive, task)
  const subChatsId = `task-chats-${task.id}`
  return h.li([h.Key(task.id), h.Class("tasks__task")], [
    h.div([h.Class("tasks__task-row")], [
      h.button([
        h.Class("button button--compact tasks__expander"), h.Type("button"),
        h.AriaLabel(`Chats for ${task.title}`), h.AriaExpanded(expanded), h.Disabled(chats.length === 0),
        ...(expanded ? [h.AriaControls(subChatsId)] : []),
        h.OnClick(Message.ToggledTaskChats({ id: task.id })),
      ], [h.span([h.Class("tasks__expander-icon"), h.AriaHidden(true)], ["›"])]),
      h.button([
        h.Class("tasks__task-button tasks__task-button--overview"), h.Type("button"), h.Title(task.title),
        h.OnClick(Message.SelectedTask(activeChat === undefined ? { id: task.id } : { id: task.id, chatId: activeChat.id })),
      ], [
        h.span([h.Class("tasks__task-title")], [task.title]),
        h.span([h.Class("tasks__last-chat"), h.Title(activeLabel)], [activeLabel]),
        taskStatusTag(status, h),
      ]),
    ]),
    ...(expanded ? [h.ul([h.Id(subChatsId), h.Class("tasks__sub-chats"), h.Role("list"), h.AriaLabel(`Chats for ${task.title}`)],
      chats.map((chat, index) => h.li([h.Key(chat.id)], [
        h.button([
          h.Class("tasks__task-button tasks__task-button--sub-chat"), h.Type("button"),
          h.OnClick(Message.SelectedTask({ id: task.id, chatId: chat.id })),
        ], [chatLabel(chat, index, task)]),
      ])),
    )] : []),
  ])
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
  const layoutClass = thread === null ? "" : thread.listOpen ? " tasks--open tasks--list-open" : " tasks--open"
  const activeTask = thread === null ? undefined : byId.get(thread.taskId)
  const origin = thread !== null && typeof thread.entrance !== "string" && activeTask !== undefined ? thread.entrance : null
  const entranceClass = origin === null ? "" : " tasks--expanding"
  return h.main([h.Key("tasks"), h.Class(`app__page workspace tasks${layoutClass}${entranceClass}`), h.AriaLabel("Tasks")], [
    h.section([h.Class("tasks__sidebar"), h.Id("tasks-list"), h.AriaLabel("Task list")], [
      ...(thread === null ? [] : [
        h.div([h.Class("tasks__sidebar-heading")], [
          h.h2([h.Class("panel__title")], ["Tasks"]),
          h.button([
            h.Class("button button--compact tasks__close-list"), h.Type("button"), h.AriaLabel("Close task list"),
            h.OnClick(Message.ToggledTaskList(), { focusSelector: ".tasks__toggle-list" }),
          ], ["×"]),
        ]),
      ]),
      h.div([h.Key("task-groups"), h.Class("tasks__groups"), h.Tabindex(0)], [
        h.div([h.Class("tasks__groups-content")], [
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
          ...(showSections ? sections.map(({ id, label }) => {
            const tasks = tasksBySection.get(id) ?? []
            const headingId = `tasks-${id}`
            return h.section([
              h.Key(id), h.Class(`panel tasks__group${tasks.length === 0 ? " tasks__group--empty" : ""}`), h.AriaLabelledBy(headingId),
            ], [
              h.div([h.Class("panel__heading tasks__heading")], [
                h.h2([h.Id(headingId), h.Class("panel__title")], [label]),
                h.span([h.Class("tasks__count")], [`${tasks.length} ${tasks.length === 1 ? "task" : "tasks"}`]),
              ]),
              ...(tasks.length > 0 ? [h.ul([h.Class("tasks__list"), h.Role("list")], tasks.map(({ task, status }) =>
                thread === null
                  ? taskOverview(task, status, chatsByTask.get(task.id) ?? [], expandedTasks.has(task.id), h)
                  : h.li([h.Key(task.id), h.Class("tasks__task")], [
                    h.button([
                      h.Class("tasks__task-button"), h.Type("button"), h.Title(task.title),
                      ...(task.id === thread.taskId ? [h.AriaCurrent("true")] : []),
                      h.OnClick(Message.SelectedTask({ id: task.id })),
                    ], [
                      h.span([h.Class("tasks__task-title")], [task.title]),
                      h.span([h.Class("tasks__task-arrow"), h.AriaHidden(true)], ["›"]),
                    ]),
                  ]),
              ))] : []),
            ])
          }) : []),
        ]),
      ]),
    ]),
    ...(thread === null ? [] : [
      h.div([
        h.Class(`tasks__conversation${editor === null ? "" : " tasks__conversation--with-details"}${thread.entrance === "slide" ? " tasks__conversation--slide-in" : ""}`),
      ], [
        h.div([h.Class("tasks__conversation-content")], [
          threadView(model, thread, h),
          ...(editor === null ? [] : [editor]),
          ...(origin === null || activeTask === undefined ? [] : [
            graphChatExpansion(
              origin, activeTask, taskStatus(activeTask, unmetPrerequisites(activeTask, byId).length > 0), model.threadVersion, h,
            ),
          ]),
        ]),
      ]),
    ]),
  ])
}
