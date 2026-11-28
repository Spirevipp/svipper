import type { HtmlBuilder } from "foldkit/html"

import type { Task } from "../api"
import type { Message } from "./model"
import { statusLabels } from "./task-status"

export const graphTaskCardId = (id: string) => `graph-task-${id}`

export const graphTaskCardContents = (task: Task, status: Task["status"], h: HtmlBuilder<Message>) => [
  h.strong([h.Class("task-node__title")], [task.title]),
  h.span([h.Class("task-node__meta")], [
    h.span([h.Class(`task-status task-status--${status.replaceAll("_", "-")}`)], [statusLabels[status]]),
    ...(status === "todo" ? [h.span([h.Class("task-node__readiness")], ["Ready"])] : []),
  ]),
  ...(task.priority === "high" || task.tags.length > 0 ? [h.span([h.Class("task-node__meta")], [
    ...(task.priority === "high" ? [h.span([h.Class("task-node__priority")], ["High priority"])] : []),
    ...(task.tags.length > 0 ? [h.span([h.Class("task-node__tags")], [task.tags.join(" · ")])] : []),
  ])] : []),
]
