import { Effect } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"
import type { FeatureMap } from "./feature-catalog"
import type { Features } from "./features"

// Use the router's matched template, including decoded parameters. This also
// covers aliases such as trailing slashes and HEAD requests matched as GET.
export function featureDenial(modes: FeatureMap, method: string, path: string, kind?: string) {
  const read = method === "GET" || method === "HEAD"
  const agent = modes.agents ? undefined : 403
  const access = (key: keyof FeatureMap) => !modes[key] ? 404 : !read && modes[key] === "readonly" ? 403 : undefined
  switch (path.split("/")[2]) {
    case "ideas": return access("ideas")
    // Project lookup also feeds the Ideas and New selectors.
    case "projects": return read && (modes.ideas || modes["tasks.new"]) ? undefined : access("settings.projects")
    case "tasks": {
      const denied = access("tasks")
      if (denied) return denied
      if (path === "/api/tasks/threads" && !modes["tasks.new"]) return 404
      if (read) return path.endsWith("/usage") ? agent : undefined
      return path === "/api/tasks" || path === "/api/tasks/:id" ? undefined : agent
    }
    case "improve": return access("improve") ?? (!read || path.endsWith("/usage") ? agent : undefined)
    case "chat-transcript": return access(kind === "task" ? "tasks" : "improve") ?? agent
    case "settings":
    case "usage":
    case "agent-runs": return agent
  }
}

export const featureGuard = (modes: FeatureMap) => HttpRouter.middleware(handler => Effect.gen(function*() {
  const { route, params } = yield* HttpRouter.RouteContext
  const status = featureDenial(modes, route.method, route.path, params.kind)
  if (status) return HttpServerResponse.jsonUnsafe({
    message: status === 404 ? "Feature disabled." : "This action is unavailable on this instance.",
  }, { status })
  return yield* handler
})).layer

export const featureRoute = (features: Features) => HttpRouter.add("GET", "/api/features",
  HttpServerResponse.jsonUnsafe(features, { headers: { "Cache-Control": "no-store" } }))
