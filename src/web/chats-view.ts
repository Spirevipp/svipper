import type { Html, HtmlBuilder } from "foldkit/html"

import type { Task } from "../api"
import { graphChatExpansion } from "./graph-chat-transition"
import { Message, type Model } from "./model"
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

export const chatsView = (model: Model, editor: Html | null, h: HtmlBuilder<Message>): Html => {
  const byId = new Map(model.tasks.map((task) => [task.id, task]))
  const tasksBySection = Map.groupBy(model.tasks, (task) =>
    sectionByStatus[taskStatus(task, unmetPrerequisites(task, byId).length > 0)])
  const showSections = model.loadState === "ready" || model.tasks.length > 0
  const { thread } = model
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
      h.div([h.Key("chat-groups"), h.Class("chats__groups")], [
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
            ...(tasks.length > 0 ? [h.ul([h.Class("chats__list"), h.Role("list")], tasks.map((task) =>
              h.li([h.Key(task.id), h.Class("chats__task")], [
                h.button([
                  h.Class("chats__task-button"), h.Type("button"), h.Title(task.title),
                  ...(task.id === thread?.taskId ? [h.AriaCurrent("true")] : []),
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
    ...(thread === null ? [] : [
      h.div([h.Class(`chats__conversation${editor === null ? "" : " chats__conversation--with-details"}${thread.entrance === "slide" ? " chats__conversation--slide-in" : ""}`)], [
        threadView(model, thread, h),
        ...(editor === null ? [] : [editor]),
        ...(origin === null || activeTask === undefined ? [] : [
          graphChatExpansion(
            origin, activeTask, taskStatus(activeTask, unmetPrerequisites(activeTask, byId).length > 0), model.threadVersion, h,
          ),
        ]),
      ]),
    ]),
  ])
}
