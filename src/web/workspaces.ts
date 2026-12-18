import { modes } from "./access"
import type { AppRoute } from "./routes"

export type Workspace = Exclude<AppRoute["page"], "home">
type Entry = { label: string; icon: string; description: string; note?: string }

export const workspaces: Record<Workspace, Entry> = {
  ideas: {
    label: "Ideas",
    get description() {
      return modes.ideas === "readonly" ? "Browse project proposals and see how they moved through review."
        : "Capture proposals and organize them in a list or on a Kanban board."
    },
    get note() { return modes.ideas === "readonly" ? "Read-only" : undefined },
    icon: "M9 18h6m-5 3h4m-5-5c0-2-3-3-3-7a6 6 0 1 1 12 0c0 4-3 5-3 7M2 8h1m18 0h1",
  },
  new: {
    label: "New", icon: "M12 5v14M5 12h14",
    description: "Describe a task, choose a project and start an agent conversation.",
    get note() { return !modes.agents ? "Agents off" : undefined },
  },
  tasks: {
    label: "Tasks",
    description: "Find tasks by status and review their conversations and results.",
    get note() { return modes.tasks === "readonly" ? "Read-only" : undefined },
    icon: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM3 8h18m-9 0v12m-5-8h1m-1 4h1m8-4h1",
  },
  graph: {
    label: "Graph",
    description: "Trace dependencies and see which tasks are blocking others.",
    icon: "M12 9v4m-7 3v-3h14v3M12 3a3 3 0 1 0 0 6 3 3 0 1 0 0-6ZM5 16a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5Zm14 0a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5Z",
  },
  improve: {
    label: "Improve",
    get description() {
      return modes.improve === true && modes.agents ? "Ask an agent to change Svipper and follow the request through its queue."
        : "Browse past improvement requests, conversations and results."
    },
    get note() { return modes.improve === "readonly" ? "Read-only" : !modes.agents ? "Agents off" : undefined },
    icon: "M9 6q0 6 6 6-6 0-6 6 0-6-6-6 6 0 6-6Zm10-3q0 3 3 3-3 0-3 3 0-3-3-3 3 0 3-3Zm-1 13q0 2.5 2.5 2.5-2.5 0-2.5 2.5 0-2.5-2.5-2.5 2.5 0 2.5-2.5Z",
  },
  settings: {
    label: "Settings",
    get description() {
      if (modes.agents) return "Choose your appearance, connect providers and set model defaults."
      if (modes["settings.projects"] === true) return "Manage project folders and choose your preferred appearance."
      return modes["settings.projects"] ? "Review project folders and choose your preferred appearance." : "Choose light or dark mode or follow your system appearance."
    },
    icon: "M10.5 2h3l.6 2.5 1.8.8L18.2 4l2.1 2.1-1.3 2.3.7 1.8 2.3.3v3l-2.3.3-.7 1.8 1.3 2.3-2.1 2.1-2.3-1.3-1.8.8-.6 2.5h-3l-.6-2.5-1.8-.8L5.8 20l-2.1-2.1L5 15.6l-.7-1.8L2 13.5v-3l2.3-.3L5 8.4 3.7 6.1 5.8 4l2.3 1.3 1.8-.8L10.5 2ZM12 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6Z",
  },
}

export type HomeGroup = { title: string; pages: readonly Workspace[] }
export const svipperPages = ["ideas", "new", "tasks", "graph", "improve", "settings"] as const

export const directory = {
  name: "Svipper",
  description: "Plan software projects, explore task dependencies and follow the work of coding agents.",
  groups: [{ title: "Workspaces", pages: svipperPages }],
}
