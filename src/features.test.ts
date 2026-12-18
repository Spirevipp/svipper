import { expect, test } from "bun:test"
import { canRun, isFeatures, resolveFeatures } from "./features"

test("custom defaults on and merges individual keys before applying dependencies", () => {
  const defaults = resolveFeatures()
  expect(defaults.profile).toBe("custom")
  expect(Object.values(defaults.modes).every(mode => mode === true)).toBeTrue()
  expect(isFeatures(defaults)).toBeTrue()
  expect(isFeatures({ profile: "full", modes: {} })).toBeFalse()
  const { modes } = resolveFeatures({ features: { ideas: false, tasks: { graph: false }, agents: false } },
    { features: { tasks: { new: false }, ideas: true } }, { SVIPPER_FEATURE_TASKS_NEW: "true" })
  expect(modes).toMatchObject({ ideas: true, agents: false, tasks: true, "tasks.graph": false, "tasks.new": true })
  expect(canRun(modes, "tasks")).toBeFalse()
  expect(resolveFeatures({ features: { tasks: false } }, {}, { SVIPPER_FEATURE_TASKS_GRAPH: "true" }).modes["tasks.graph"]).toBeFalse()
})

test("presets replace file choices and allow explicit environment overrides", () => {
  const base = { featureProfile: "viewer", features: { ideas: false } }
  expect(resolveFeatures(base).modes).toMatchObject({ agents: false, tasks: "readonly", "tasks.new": false, ideas: "readonly" })
  expect(resolveFeatures(base, { featureProfile: "full" }).modes.ideas).toBeTrue()
  expect(resolveFeatures(base, {}, { SVIPPER_FEATURE_PROFILE: "custom" }).modes.ideas).toBeFalse()
  expect(resolveFeatures(base, {}, { SVIPPER_FEATURE_IDEAS: "true" }).modes.ideas).toBeTrue()
})

test("invalid feature configuration never silently enables a feature", () => {
  for (const features of [{ agents: "readonly" }, { ideas: 0 }, { tasks: { grap: false } }, { settings: false },
    { tasks: [] }, { "tasks.graph": false }, { ideas: null }]) {
    expect(() => resolveFeatures({ features })).toThrow("svipper.json")
  }
  expect(() => resolveFeatures({}, { featureProfile: "unknown" })).toThrow("svipper-override.json")
  expect(() => resolveFeatures({}, {}, { SVIPPER_FEATURE_AGENT: "false" })).toThrow("SVIPPER_FEATURE_AGENT")
  expect(() => resolveFeatures({}, {}, { SVIPPER_FEATURE_AGENTS: "no" })).toThrow("SVIPPER_FEATURE_AGENTS")
})
