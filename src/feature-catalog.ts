// Extensions add entries here without changing the resolver or Svipper's presets.
export const svipperFeatures = {
  agents: "switch",
  ideas: "access",
  tasks: "access",
  "tasks.new": "switch",
  "tasks.graph": "switch",
  improve: "access",
  "settings.projects": "access",
} as const

export type FeatureMode = boolean | "readonly"
export const catalog = svipperFeatures
export type Feature = keyof typeof catalog
export type FeatureMap = Readonly<Record<Feature, FeatureMode>>
export type Preset = Partial<FeatureMap>

export const viewer = {
  agents: false, ideas: "readonly", tasks: "readonly", improve: "readonly", "settings.projects": "readonly",
} satisfies Preset

export const presets = { full: {}, viewer } satisfies Record<string, Preset>
