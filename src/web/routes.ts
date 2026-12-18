import { Schema } from "effect"

import { ProjectName, TaskId } from "../api"
import { IdeaId } from "../ideas-contract"

export const Page = Schema.Literals(["home", "ideas", "new", "tasks", "graph", "improve", "settings"])
export const SettingsSection = Schema.Literals(["all", "connections", "models", "execution", "keybinds", "appearance", "projects"])
export const SetupStep = Schema.Literals(["connections", "models", "projects", "layout"])
export const IdeasViewMode = Schema.Literals(["list", "kanban"])
const threadParams = { taskId: Schema.NullOr(TaskId), chatId: Schema.NullOr(TaskId) }
export const AppRoute = Schema.Union([
  Schema.Struct({ page: Schema.Literal("home") }),
  Schema.Struct({ page: Schema.Literal("new") }),
  Schema.Struct({ page: Schema.Literal("tasks"), ...threadParams }),
  Schema.Struct({ page: Schema.Literal("graph"), rootId: Schema.NullOr(TaskId) }),
  Schema.Struct({ page: Schema.Literal("improve"), ...threadParams }),
  Schema.Struct({ page: Schema.Literal("settings"), section: SettingsSection, setupStep: Schema.NullOr(SetupStep) }),
  Schema.Struct({ page: Schema.Literal("ideas"), view: IdeasViewMode, ideaId: Schema.NullOr(IdeaId), project: Schema.NullOr(ProjectName) }),
])
export type AppRoute = typeof AppRoute.Type

const isTaskId = Schema.is(TaskId)
const isIdeaId = Schema.is(IdeaId)
const isProjectName = Schema.is(ProjectName)
const isSettingsSection = Schema.is(SettingsSection)
const isSetupStep = Schema.is(SetupStep)

export const parseRoute = (location: string): AppRoute | null => {
  if (!location.startsWith("/") || location.startsWith("//")) return null
  const queryStart = location.indexOf("?")
  const pathname = queryStart === -1 ? location : location.slice(0, queryStart)
  const searchParams = new URLSearchParams(queryStart === -1 ? "" : location.slice(queryStart + 1))
  const segments = pathname.replace(/\/$/u, "").slice(1).split("/")
  const [page, first, second, third] = segments
  switch (page) {
    case "": return segments.length === 1 ? { page: "home" } : null
    case "new": return segments.length === 1 ? { page } : null
    case "graph": return segments.length === 1 ? { page, rootId: null }
      : segments.length === 2 && isTaskId(first) ? { page, rootId: first } : null
    case "tasks":
    case "improve":
      if (segments.length === 1) return { page, taskId: null, chatId: null }
      if (!isTaskId(first)) return null
      if (segments.length === 2) return { page, taskId: first, chatId: null }
      return segments.length === 4 && second === "chats" && isTaskId(third) ? { page, taskId: first, chatId: third } : null
    case "settings":
      if (first === "setup") return segments.length === 2 ? { page, section: "all", setupStep: "connections" }
        : segments.length === 3 && isSetupStep(second) ? { page, section: "all", setupStep: second } : null
      return segments.length === 1 ? { page, section: "all", setupStep: null }
        : segments.length === 2 && isSettingsSection(first) ? { page, section: first, setupStep: null } : null
    case "ideas": {
      const view = first === "kanban" ? "kanban" : "list"
      const rest = segments.slice(view === "kanban" ? 2 : 1)
      if (rest.length > 1) return null
      const id = rest[0]
      const ideaId = id === undefined ? null : Number(id)
      const project = searchParams.get("project")
      if (id !== undefined && (!/^\d+$/u.test(id) || !isIdeaId(ideaId))) return null
      if (project !== null && !isProjectName(project)) return null
      return { page, view, ideaId, project }
    }
    default: return null
  }
}

export const routePath = (route: AppRoute) => {
  const base = `/${route.page}`
  switch (route.page) {
    case "home": return "/"
    case "new": return base
    case "tasks":
    case "improve":
      return route.taskId === null ? base : `${base}/${route.taskId}${route.chatId === null ? "" : `/chats/${route.chatId}`}`
    case "graph": return route.rootId === null ? base : `${base}/${route.rootId}`
    case "settings":
      if (route.setupStep !== null) return `${base}/setup${route.setupStep === "connections" ? "" : `/${route.setupStep}`}`
      return route.section === "all" ? base : `${base}/${route.section}`
    case "ideas": {
      const project = route.project === null ? "" : `?${new URLSearchParams({ project: route.project })}`
      return `${base}${route.view === "kanban" ? "/kanban" : ""}${route.ideaId === null ? "" : `/${route.ideaId}`}${project}`
    }
  }
}
