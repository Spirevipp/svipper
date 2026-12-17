import { expect, test } from "bun:test"

import { changeComposerModel, composerModelAvailable, effectiveComposerModel, type ComposerSettings } from "./composer-model"
import { modelKey } from "./settings-model"

const chat = { id: "fast", providerID: "test", variant: "low" }
const improve = { id: "editor", providerID: "test", variant: "high" }
const settings = {
  busy: false, error: null,
  data: {
    defaults: { model: null, chatModel: chat, improveModel: improve },
    disabledProviders: [], addedProviders: [], pipelineModels: [],
    catalog: { providers: [], defaultModel: null, authorization: null, models: [
      { ...chat, name: "Fast", providerName: "Test", variants: ["low"] },
      { ...improve, name: "Editor", providerName: "Test", variants: ["low", "high"] },
    ] },
  },
} satisfies ComposerSettings

test("new conversations and follow-ups inherit their own scope and allow resetting selections", () => {
  for (const target of ["new", "chat", "improve", "improve-chat"] as const) {
    expect(effectiveComposerModel(settings, target, null)).toEqual(target.startsWith("improve") ? improve : chat)
    expect(changeComposerModel(settings, target, improve, "model", "")).toBeNull()
  }
})

test("switching models keeps only supported reasoning levels and rejects unavailable selections", () => {
  const fast = modelKey(chat.providerID, chat.id)
  expect(changeComposerModel(settings, "improve", null, "model", fast)).toEqual({ ...chat, variant: null })
  const low = changeComposerModel(settings, "improve", null, "reasoning", "low")
  expect(low).toEqual({ ...improve, variant: "low" })
  expect(changeComposerModel(settings, "improve", low!, "model", fast)).toEqual(chat)
  expect(changeComposerModel(settings, "chat", chat, "reasoning", "high")).toBeUndefined()
  const hidden = { ...settings, data: { ...settings.data, disabledProviders: ["test"] } }
  expect(composerModelAvailable(hidden, "new", null)).toBe(false)
  expect(changeComposerModel(hidden, "chat", null, "model", fast)).toBeUndefined()
})
