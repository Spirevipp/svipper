import { Effect, Queue, Schema, Stream } from "effect"
import { Command, Subscription } from "foldkit"

import { defaultIdeasProject } from "./ideas"
import { Message, type Model } from "./model"
import type { AppRoute } from "./routes"

export const readLocation = () => {
  const position: unknown = window.history.state?.svipperPosition
  return {
    path: window.location.pathname + window.location.search,
    position: typeof position === "number" && Number.isSafeInteger(position) ? position : null,
  }
}

export const WriteLocation = Command.define("WriteLocation", {
  args: { path: Schema.String, position: Schema.Int, replace: Schema.Boolean },
  messages: [Message.UpdatedRouteHistory],
  execute: ({ path, position, replace }) => Effect.sync(() => {
    const state = { ...window.history.state, svipperPosition: position }
    if (replace) window.history.replaceState(state, "", readLocation().path === path ? undefined : path)
    else if (readLocation().path !== path) window.history.pushState(state, "", path)
    return Message.UpdatedRouteHistory()
  }),
})

export const RestoreLocation = Command.define("RestoreLocation", {
  args: { offset: Schema.Int },
  messages: [Message.UpdatedRouteHistory],
  execute: ({ offset }) => Effect.sync(() => {
    window.history.go(offset)
    return Message.UpdatedRouteHistory()
  }),
})

export const navigationSubscriptions = Subscription.make<Model, Message>()((entry) => ({
  popstate: entry({}, {
    modelToDependencies: () => ({}),
    dependenciesToStream: () => Stream.callback<typeof Message.ChangedRoute.Type>((queue) => Effect.acquireRelease(
      Effect.sync(() => {
        const read = () => Queue.offerUnsafe(queue, Message.ChangedRoute(readLocation()))
        window.addEventListener("popstate", read)
        return () => window.removeEventListener("popstate", read)
      }),
      (cleanup) => Effect.sync(cleanup),
    )),
  }),
}))

export const routeForModel = (model: Model): AppRoute => {
  switch (model.page) {
    case "new": return { page: "new" }
    case "settings": return { page: "settings", section: model.setup.step === null ? model.settingsSection : "all", setupStep: model.setup.step }
    case "graph": return { page: "graph", rootId: model.graphRootId }
    case "tasks": return { page: "tasks", taskId: model.thread?.taskId ?? null, chatId: model.thread?.chatId ?? null }
    case "improve": return { page: "improve", taskId: model.improve.selected?.taskId ?? null, chatId: model.improve.selected?.chatId ?? null }
    case "ideas": {
      const ideaId = model.ideas.selected
      const project = ideaId !== null || (model.projects.data?.projects.length ?? 0) > 1 ? defaultIdeasProject(model) : null
      return { page: "ideas", view: model.ideas.preferences.view, ideaId, project }
    }
  }
}
