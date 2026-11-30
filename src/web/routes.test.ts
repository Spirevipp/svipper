import { expect, test } from "bun:test"

import { parseRoute, routePath, type AppRoute } from "./routes"

const taskId = "68998f74-88c2-4cb9-b8ee-5babc92d642c"
const chatId = "73ca756b-63be-4d26-b236-64b499ca57df"
const project = "Product & UI / Team"

test("workspace and entity routes round-trip without using titles", () => {
  const routes: readonly [string, AppRoute][] = [
    ["/new", { page: "new" }],
    ["/tasks", { page: "tasks", taskId: null, chatId: null }],
    [`/tasks/${taskId}`, { page: "tasks", taskId, chatId: null }],
    [`/tasks/${taskId}/chats/${chatId}`, { page: "tasks", taskId, chatId }],
    ["/graph", { page: "graph", rootId: null }],
    [`/graph/${taskId}`, { page: "graph", rootId: taskId }],
    ["/improve", { page: "improve", taskId: null, chatId: null }],
    [`/improve/${taskId}`, { page: "improve", taskId, chatId: null }],
    [`/improve/${taskId}/chats/${chatId}`, { page: "improve", taskId, chatId }],
    ["/ideas", { page: "ideas", view: "list", ideaId: null, project: null }],
    ["/ideas/kanban", { page: "ideas", view: "kanban", ideaId: null, project: null }],
    ["/ideas/42?project=Product+%26+UI+%2F+Team", { page: "ideas", view: "list", ideaId: 42, project }],
    ["/ideas/kanban/42?project=Product+%26+UI+%2F+Team", { page: "ideas", view: "kanban", ideaId: 42, project }],
    ["/settings", { page: "settings", section: "all", setupStep: null }],
    ["/settings/models", { page: "settings", section: "models", setupStep: null }],
    ["/settings/setup", { page: "settings", section: "all", setupStep: "connections" }],
    ["/settings/setup/layout", { page: "settings", section: "all", setupStep: "layout" }],
  ]
  for (const [path, route] of routes) {
    expect(routePath(route)).toBe(path)
    expect(parseRoute(path)).toEqual(route)
  }
  expect(parseRoute("/")).toEqual({ page: "graph", rootId: null })
})

test("entity routes reject malformed and unrecognized identifiers", () => {
  for (const path of [
    "/tasks/my-title", `/tasks/${taskId}/chats`, `/improve/${taskId}/chats/nope`, `/graph/${taskId}/extra`,
    "/settings/unknown", "/ideas/0", "/ideas/1e2", "/ideas/9007199254740992", "/ideas/42?project=", "/ideas//42", "//tasks", "/missing",
  ]) expect(parseRoute(path)).toBeNull()
  expect(parseRoute("/ideas/0042/")).toEqual({ page: "ideas", view: "list", ideaId: 42, project: null })
})
