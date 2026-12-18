import { expect, test } from "bun:test"
import { Option } from "effect"
import { Scene } from "foldkit/test"

import { resolveFeatures } from "../features"
import { setModes } from "./access"
import { defaultChatPreferences } from "./chat-preferences"
import { homeView } from "./home"
import { initialIdeas } from "./ideas"
import { init, Message, type Model, update } from "./main"
import { Page } from "./routes"

const initial = () => init({
  theme: { mode: "auto", themes: { dark: "svipper-default", light: "svipper-default" } },
  systemTheme: "dark", improveModel: null, preferredProject: null, setupDismissed: false,
  chatPreferences: defaultChatPreferences, ideasPreferences: initialIdeas.preferences,
  location: { path: "/", position: 0 },
}).model

test("empty instances stay on Home, offer setup and keep Graph on its own URL", () => {
  const start = initial()
  expect(start.page).toBe("home")
  const loaded = update(start, Message.ReceivedTasks({ tasks: [], background: false })).model
  const ready = update(loaded, Message.ReceivedProjects({ data: {
    sourceDir: "/app", configFile: "/app/svipper.json", overrideFile: "/app/svipper-override.json", projects: [],
  } })).model
  expect(ready.page).toBe("home")
  expect(update(ready, Message.OpenedSetup()).model.navigation.path).toBe("/settings/setup")
  const graph = update(ready, Message.SelectedPage({ page: "graph" })).model
  expect(graph.navigation.path).toBe("/graph")
  expect(update(graph, Message.SelectedPage({ page: "home" })).model.navigation.path).toBe("/")
  Scene.scene<Model, Message>({ update, view: homeView }, Scene.given(ready), Scene.tap(({ html }) => {
    expect(Scene.findAll(html, ".home__setup")).toHaveLength(1)
    const links = Scene.findAll(html, ".home__link").map(link => Option.getOrThrow(Scene.attr(link, "href")))
    expect(links.sort()).toEqual(Page.literals.filter(page => page !== "home").map(page => "/" + page).sort())
    expect(Scene.findAll(html, ".home__description").every(item => Scene.textContent(item).length > 0)).toBeTrue()
  }))
})

test("viewer Home omits disabled tools and preserves navigation to read-only workspaces", () => {
  try {
    setModes(resolveFeatures({ featureProfile: "viewer" }).modes)
    const home = initial()
    Scene.scene<Model, Message>({ update, view: homeView }, Scene.given(home), Scene.tap(({ html }) => {
      const links = Scene.findAll(html, ".home__link").map(link => Option.getOrThrow(Scene.attr(link, "href")))
      expect(links).toEqual(["/ideas", "/tasks", "/graph", "/improve", "/settings"])
      expect(Scene.findAll(html, ".home__setup")).toHaveLength(0)
    }))
    const graph = update(home, Message.SelectedPage({ page: "graph" })).model
    const blocked = update(graph, Message.ChangedRoute({ path: "/new", position: 1 })).model
    expect(blocked.page).toBe("home")
    expect(blocked.navigation.path).toBe("/")
  } finally {
    setModes(resolveFeatures().modes)
  }
})
