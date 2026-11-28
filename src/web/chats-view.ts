import type { Html, HtmlBuilder } from "foldkit/html"

import type { Task, TaskChatActivity } from "../api"
import { graphChatExpansion } from "./graph-chat-transition"
import { Message, type Model } from "./model"
import { EnableScrollBounce } from "./scroll-bounce"
import { taskStatusTag } from "./status-tag"
import { taskStatus, unmetPrerequisites } from "./task-status"
import { threadView } from "./thread-view"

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
  const subChatsId = `task-chats-${task.id}`
  return h.li([h.Key(task.id), h.Class("chats__task")], [
    h.div([h.Class("chats__task-row")], [
      h.button([
        h.Class("button button--compact chats__expander"), h.Type("button"),
        h.AriaLabel(`Chats for ${task.title}`), h.AriaExpanded(expanded), h.Disabled(chats.length === 0),
        ...(expanded ? [h.AriaControls(subChatsId)] : []),
        h.OnClick(Message.ToggledTaskChats({ id: task.id })),
      ], [h.span([h.Class("chats__expander-icon"), h.AriaHidden(true)], ["›"])]),
      h.button([
        h.Class("chats__task-button chats__task-button--overview"), h.Type("button"), h.Title(task.title),
        h.OnClick(Message.SelectedTask(activeChat === undefined ? { id: task.id } : { id: task.id, chatId: activeChat.id })),
      ], [
        h.span([h.Class("chats__task-title")], [task.title]),
        h.span([h.Class("chats__last-chat")], [lastActive < 0 ? "—" : `Chat ${lastActive + 1}`]),
        taskStatusTag(status, h),
      ]),
    ]),
    ...(expanded ? [h.ul([h.Id(subChatsId), h.Class("chats__sub-chats"), h.Role("list"), h.AriaLabel(`Chats for ${task.title}`)],
      chats.map(({ id }, index) => h.li([h.Key(id)], [
        h.button([
          h.Class("chats__task-button chats__task-button--sub-chat"), h.Type("button"),
          h.OnClick(Message.SelectedTask({ id: task.id, chatId: id })),
        ], [`Chat ${index + 1}`]),
      ])),
    )] : []),
  ])
}

export const chatsView = (model: Model, editor: Html | null, h: HtmlBuilder<Message>): Html => {
  const byId = new Map(model.tasks.map((task) => [task.id, task]))
  const tasksBySection = Map.groupBy(model.tasks.map((task) => ({
    task, status: taskStatus(task, unmetPrerequisites(task, byId).length > 0),
  })), ({ status }) => sectionByStatus[status])
  const showSections = model.loadState === "ready" || model.tasks.length > 0
  const { thread } = model
  const chatsByTask = Map.groupBy(model.chatList.activity, ({ taskId }) => taskId)
  const expandedTasks = new Set(model.chatList.expandedTaskIds)
  const layoutClass = thread === null ? "" : thread.listOpen ? " chats--open chats--list-open" : " chats--open"
  const activeTask = thread === null ? undefined : byId.get(thread.taskId)
  const origin = thread !== null && typeof thread.entrance !== "string" && activeTask !== undefined ? thread.entrance : null
  const entranceClass = origin === null ? "" : " chats--expanding"
  return h.main([h.Class(`workspace chats${layoutClass}${entranceClass}`), h.AriaLabel("Chats")], [
    h.section([h.Class("chats__sidebar"), h.Id("chats-list"), h.AriaLabel("Chat list")], [
      ...(thread === null ? [] : [
        h.div([h.Class("chats__sidebar-heading")], [
          h.h2([h.Class("panel__title")], ["Chats"]),
          h.button([
            h.Class("button button--compact chats__close-list"), h.Type("button"), h.AriaLabel("Close chat list"),
            h.OnClick(Message.ToggledChatList(), { focusSelector: ".chats__toggle-list" }),
          ], ["×"]),
        ]),
      ]),
      h.div([h.Key("chat-groups"), h.Class("chats__groups"), h.Tabindex(0), h.OnMount(EnableScrollBounce({ mode: "vertical" }))], [
        h.div([h.Class("chats__groups-content")], [
          ...(model.loadState === "loading" && !showSections
            ? [h.p([h.Class("chats__loading"), h.Role("status")], ["Loading tasks…"])]
            : []),
          ...(model.loadState === "failed" ? [h.div([h.Class("workspace__error chats__load-error")], [
            h.span([h.Role("alert")], ["Could not load tasks."]),
            h.button([
              h.Class("button button--compact"), h.Type("button"), h.Disabled(model.taskAction !== "idle"),
              h.OnClick(Message.ClickedRefresh()),
            ], ["Retry"]),
          ])] : []),
          ...(thread === null && model.chatList.loadState === "failed" ? [h.div([h.Class("workspace__error chats__load-error")], [
            h.span([h.Role("alert")], ["Could not load task chats."]),
            h.button([
              h.Class("button button--compact"), h.Type("button"), h.OnClick(Message.RetriedChatActivity()),
            ], ["Retry"]),
          ])] : []),
          ...(showSections ? sections.map(({ id, label }) => {
            const tasks = tasksBySection.get(id) ?? []
            const headingId = `chats-${id}`
            return h.section([
              h.Key(id), h.Class(`panel chats__group${tasks.length === 0 ? " chats__group--empty" : ""}`), h.AriaLabelledBy(headingId),
            ], [
              h.div([h.Class("panel__heading chats__heading")], [
                h.h2([h.Id(headingId), h.Class("panel__title")], [label]),
                h.span([h.Class("chats__count")], [`${tasks.length} ${tasks.length === 1 ? "task" : "tasks"}`]),
              ]),
              ...(tasks.length > 0 ? [h.ul([h.Class("chats__list"), h.Role("list")], tasks.map(({ task, status }) =>
                thread === null
                  ? taskOverview(task, status, chatsByTask.get(task.id) ?? [], expandedTasks.has(task.id), h)
                  : h.li([h.Key(task.id), h.Class("chats__task")], [
                    h.button([
                      h.Class("chats__task-button"), h.Type("button"), h.Title(task.title),
                      ...(task.id === thread.taskId ? [h.AriaCurrent("true")] : []),
                      h.OnClick(Message.SelectedTask({ id: task.id })),
                    ], [
                      h.span([h.Class("chats__task-title")], [task.title]),
                      h.span([h.Class("chats__task-arrow"), h.AriaHidden(true)], ["›"]),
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
        h.Class(`chats__conversation${editor === null ? "" : " chats__conversation--with-details"}${thread.entrance === "slide" ? " chats__conversation--slide-in" : ""}`),
        h.OnMount(EnableScrollBounce({ mode: "vertical" })),
      ], [
        h.div([h.Class("chats__conversation-content")], [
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
