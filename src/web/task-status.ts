import type { Task } from "../api"

export const statusLabels = {
  todo: "Not Started",
  pending: "Paused",
  in_progress: "In Progress",
  blocked: "Blocked",
  waiting_on_input: "Waiting on Input",
  done: "Complete",
}

export const priorityLabels = { low: "Low", normal: "Normal", high: "High" }

export const taskStatus = (task: Task, waiting: boolean): Task["status"] =>
  task.status !== "done" && waiting ? "blocked" : task.status

export const unmetPrerequisites = (task: Task, tasks: ReadonlyMap<string, Task>) =>
  task.prerequisiteIds.filter((id) => tasks.get(id)?.status !== "done")
