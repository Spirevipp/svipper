import { expect, test } from "bun:test"
import { resolveFeatures } from "../features"
import { pageEnabled, routeEnabled, setModes, setupEnabled } from "./access"
import { parseRoute } from "./routes"

test("viewer keeps the graph but omits new agent work, onboarding and credentials", () => {
  try {
    setModes(resolveFeatures({ featureProfile: "viewer" }).modes)
    expect(pageEnabled("new")).toBeFalse()
    expect(pageEnabled("home")).toBeTrue()
    expect(pageEnabled("graph")).toBeTrue()
    expect(routeEnabled(parseRoute("/settings/setup")!)).toBeFalse()
    expect(routeEnabled(parseRoute("/settings/connections")!)).toBeFalse()
    expect(routeEnabled(parseRoute("/settings/projects")!)).toBeTrue()
    setModes(resolveFeatures({ features: { agents: false, tasks: { graph: false } } }).modes)
    expect(pageEnabled("new")).toBeTrue()
    expect(pageEnabled("graph")).toBeFalse()
    expect(setupEnabled()).toBeFalse()
  } finally {
    setModes(resolveFeatures().modes)
  }
})
