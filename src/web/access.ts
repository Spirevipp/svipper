import type { FeatureMap } from "../feature-catalog"
import { canRun, isFeatures, resolveFeatures } from "../features"
import type { AppRoute, SettingsSection } from "./routes"

// Loaded before Foldkit starts. Policy stays fixed until the next page load.
export let modes: FeatureMap = resolveFeatures().modes
export function setModes(value: FeatureMap) {
  modes = value
}

export async function startWithFeatures(start: () => void) {
  try {
    const response = await fetch("/api/features", { cache: "no-store", signal: AbortSignal.timeout(10000) })
    if (!response.ok) throw Error("Could not load instance features")
    const data: unknown = await response.json()
    if (!isFeatures(data)) throw Error("Incompatible instance features")
    setModes(data.modes)
  } catch {
    const retry = document.createElement("button")
    retry.className = "button"
    retry.textContent = "Retry"
    retry.onclick = () => location.reload()
    document.getElementById("root")?.replaceChildren("Could not load instance settings. ", retry)
    return
  }
  start()
}

export const taskAgents = () => canRun(modes, "tasks")
export const improveAgents = () => canRun(modes, "improve")
export const setupEnabled = () => taskAgents() && modes["tasks.new"] && improveAgents() && modes["settings.projects"] === true
export const pageEnabled = (page: AppRoute["page"]) => {
  switch (page) {
    case "settings": return true
    case "graph": return !!modes["tasks.graph"]
    case "new": return !!modes["tasks.new"]
    default: return !!modes[page]
  }
}
export const sectionEnabled = (section: typeof SettingsSection.Type) =>
  section === "all" || section === "appearance" || (section === "projects" ? !!modes["settings.projects"] : !!modes.agents)

export const routeEnabled = (route: AppRoute) => pageEnabled(route.page) &&
  (route.page !== "settings" || (sectionEnabled(route.section) && (route.setupStep === null || setupEnabled())))

const landingOrder: AppRoute["page"][] = ["graph", "tasks", "ideas", "improve"]
export const landingPage = () => landingOrder.find(pageEnabled) ?? "settings"
