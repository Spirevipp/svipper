import { Effect, Queue, Schema, Stream } from "effect"
import { Command, Subscription } from "foldkit"

import { defaultIdeasProject } from "./ideas"
import { Message, type Model } from "./model"
import { parseRoute, type AppRoute } from "./routes"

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
    dependenciesToStream: () => Stream.callback<Message>((queue) => Effect.acquireRelease(
      Effect.sync(() => {
        const read = () => Queue.offerUnsafe(queue, Message.ChangedRoute(readLocation()))
        // Keep ordinary workspace visits in-app and let the browser handle
        // modified clicks, opening new tabs and copying real link addresses.
        const follow = (event: MouseEvent) => {
          if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
          const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[data-workspace-link]") : null
          if (!link || link.origin !== window.location.origin) return
          const route = parseRoute(link.pathname)
          if (!route) return
          event.preventDefault()
          Queue.offerUnsafe(queue, Message.SelectedPage({ page: route.page }))
        }
        window.addEventListener("popstate", read)
        document.addEventListener("click", follow)
        return () => {
          window.removeEventListener("popstate", read)
          document.removeEventListener("click", follow)
        }
      }),
      (cleanup) => Effect.sync(cleanup),
    )),
  }),
}))

export const routeForModel = (model: Model): AppRoute => {
  switch (model.page) {
    case "home": return { page: "home" }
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
