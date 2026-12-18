import { expect, test } from "bun:test"

import { defaultChatPreferences } from "./chat-preferences"
import { initialIdeas } from "./ideas"
import { init, Message, update } from "./main"
import { pageHelp } from "./page-help"

const initial = init({
  theme: { mode: "auto", themes: { dark: "svipper-default", light: "svipper-default" } },
  systemTheme: "dark", improveModel: null, preferredProject: null, setupDismissed: true,
  chatPreferences: defaultChatPreferences, ideasPreferences: initialIdeas.preferences,
  location: { path: "/graph", position: 0 },
}).model

test("help follows navigation, including focused settings and setup steps", () => {
  let model = initial
  for (const [path, title] of [
    ["/", "Home"], ["/graph", "Graph"], ["/new", "New task"], ["/tasks", "Tasks"], ["/improve", "Improve"],
    ["/settings", "Settings"], ["/settings/models", "Model defaults"], ["/settings/projects", "Projects"],
    ["/settings/setup", "Connections"], ["/settings/setup/layout", "Svipper layout"],
  ] as const) {
    model = update(model, Message.ChangedRoute({ path, position: null })).model
    expect(pageHelp(model).title).toBe(title)
  }
})

test("Ideas help describes the selected board view", () => {
  const ideas = update(initial, Message.ChangedRoute({ path: "/ideas", position: null })).model
  expect(pageHelp(ideas).sections[0]?.[0]).toBe("List")
  expect(pageHelp(update(ideas, Message.SelectedIdeasView({ view: "kanban" })).model).sections[0]?.[0]).toBe("Kanban")
})
