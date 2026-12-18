import { catalog, presets, type Feature, type FeatureMap, type FeatureMode, type Preset } from "./feature-catalog"

export type Features = { profile: string; modes: FeatureMap }
export const keys = Object.keys(catalog) as Feature[]
export const canRun = (modes: FeatureMap, feature: Feature) => modes.agents === true && modes[feature] === true

const valid = (key: Feature, value: unknown): value is FeatureMode =>
  typeof value === "boolean" || (catalog[key] === "access" && value === "readonly")

export function isFeatures(value: unknown): value is Features {
  if (!value || typeof value !== "object" || !("profile" in value) || typeof value.profile !== "string"
    || !("modes" in value) || !value.modes || typeof value.modes !== "object") return false
  const modes = value.modes as Record<string, unknown>
  return keys.every(key => valid(key, modes[key]))
}

type FileSettings = { featureProfile?: unknown; features?: unknown }
const envKey = (key: Feature) => "SVIPPER_FEATURE_" + key.replaceAll(".", "_").replace(/[A-Z]/g, "_$&").toUpperCase()
const envNames = new Map(keys.map(key => [envKey(key), key]))

function fileModes(source: string, input: unknown, prefix = ""): Preset {
  if (input === undefined) return {}
  if (!input || typeof input !== "object" || Array.isArray(input)) throw Error(source + ": expected an object at features" + prefix)
  const result: Preset = {}
  for (const [name, value] of Object.entries(input)) {
    const path = prefix + name
    const key = keys.find(k => k === path)
    if (name.includes(".") || (!key && !keys.some(k => k.startsWith(path + ".")))) {
      throw Error(source + ": unknown feature " + path)
    }
    if (value && typeof value === "object" && keys.some(k => k.startsWith(path + "."))) {
      Object.assign(result, fileModes(source, value, path + "."))
    } else if (key && valid(key, value)) {
      Object.assign(result, { [key]: value })
    } else throw Error(source + ": invalid feature value for " + path)
  }
  return result
}

export function resolveFeatures(base: FileSettings = {}, local: FileSettings = {},
  env: Record<string, string | undefined> = {}): Features {
  const choices: Record<string, Preset> = presets
  const profile = env.SVIPPER_FEATURE_PROFILE ?? local.featureProfile ?? base.featureProfile ?? "custom"
  for (const [source, name] of [["svipper.json", base.featureProfile], ["svipper-override.json", local.featureProfile],
    ["SVIPPER_FEATURE_PROFILE", env.SVIPPER_FEATURE_PROFILE]] as const) {
    if (name !== undefined && (typeof name !== "string" || (name !== "custom" && !Object.hasOwn(choices, name)))) {
      throw Error(source + ": unknown feature profile " + String(name))
    }
  }
  if (typeof profile !== "string") throw Error("Invalid feature profile")
  const files = { ...fileModes("svipper.json", base.features), ...fileModes("svipper-override.json", local.features) }
  const selected = profile === "custom" ? files : choices[profile]!
  const modes = Object.fromEntries(keys.map(key => [key, selected[key] ?? true])) as Record<Feature, FeatureMode>
  for (const [name, raw] of Object.entries(env)) {
    if (!name.startsWith("SVIPPER_FEATURE_") || name === "SVIPPER_FEATURE_PROFILE" || raw === undefined) continue
    const key = envNames.get(name)
    if (!key) throw Error("Unknown feature override " + name)
    const value = raw === "true" ? true : raw === "false" ? false : raw
    if (!valid(key, value)) throw Error("Invalid feature value for " + name)
    modes[key] = value
  }
  for (const key of keys) {
    if (keys.some(parent => key.startsWith(parent + ".") && !modes[parent])) modes[key] = false
  }
  if (modes.tasks !== true) modes["tasks.new"] = false
  return { profile, modes }
}
