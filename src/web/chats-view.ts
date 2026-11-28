import type { Html, HtmlBuilder } from "foldkit/html"

import type { Task } from "../api"
import { Message, type Model } from "./model"
import { taskStatus, unmetPrerequisites } from "./task-status"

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

export const chatsView = (model: Model, h: HtmlBuilder<Message>): Html => {
  const byId = new Map(model.tasks.map((task) => [task.id, task]))
  const tasksBySection = Map.groupBy(model.tasks, (task) =>
    sectionByStatus[taskStatus(task, unmetPrerequisites(task, byId).length > 0)])
  const showSections = model.loadState === "ready" || model.tasks.length > 0
  return h.main([h.Class("workspace chats"), h.AriaLabel("Chats")], [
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
      return h.section([h.Key(id), h.Class("panel"), h.AriaLabelledBy(headingId)], [
        h.div([h.Class("panel__heading chats__heading")], [
          h.h2([h.Id(headingId), h.Class("panel__title")], [label]),
          h.span([h.Class("chats__count")], [`${tasks.length} ${tasks.length === 1 ? "task" : "tasks"}`]),
        ]),
        ...(tasks.length > 0 ? [h.ul([h.Class("chats__list"), h.Role("list")], tasks.map((task) =>
          h.li([h.Key(task.id), h.Class("chats__task")], [
            h.button([
              h.Class("chats__task-button"), h.Type("button"), h.OnClick(Message.SelectedTask({ id: task.id })),
            ], [
              h.span([], [task.title]),
              h.span([h.Class("chats__task-arrow"), h.AriaHidden(true)], ["›"]),
            ]),
          ]),
        ))] : []),
      ])
    }) : []),
  ])
}
