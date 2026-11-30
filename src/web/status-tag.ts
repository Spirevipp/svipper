import type { HtmlBuilder } from "foldkit/html"

import type { Task } from "../api"
import type { Message } from "./model"

export type StatusTone = "neutral" | "paused" | "waiting" | "active" | "blocked" | "complete"

export const statusTag = (label: string, tone: StatusTone, h: HtmlBuilder<Message>, live = false) =>
  h.span([h.Class(`status-tag status-tag--${tone}`), ...(live ? [h.Role("status")] : [])], [label])

const taskStatuses = {
  todo: { label: "Not Started", tone: "neutral" },
  pending: { label: "Paused", tone: "paused" },
  in_progress: { label: "In Progress", tone: "active" },
  blocked: { label: "Blocked", tone: "blocked" },
  waiting_on_input: { label: "Waiting on Input", tone: "waiting" },
  done: { label: "Complete", tone: "complete" },
} satisfies Record<Task["status"], { label: string; tone: StatusTone }>

export const taskStatusLabel = (status: Task["status"]) => taskStatuses[status].label

export const taskStatusTag = (status: Task["status"], h: HtmlBuilder<Message>, live = false) => {
  const { label, tone } = taskStatuses[status]
  return statusTag(label, tone, h, live)
}
