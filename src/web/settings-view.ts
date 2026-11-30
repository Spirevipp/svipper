import type { Html, HtmlBuilder } from "foldkit/html"

import { composerModelAvailable } from "./chat-composer"
import { connectionsView } from "./connections-view"
import { executionSettingsView } from "./execution-settings"
import { keybindsView } from "./keybinds-view"
import { modelSettingsView } from "./model-settings-view"
import { Message, SetupStep, ThemeName, type Model } from "./model"
import { projectsView, setupLayoutView } from "./projects-view"
import { modelSettingsDirty, selectableModels, SettingsMessage } from "./settings-model"

const emit = (event: SettingsMessage) => Message.SettingsEvent({ event })

const themeLabels: Record<typeof ThemeName.Type, string> = { "svipper-default": "Svipper Default" }

const appearance = (preferences: Model["theme"], h: HtmlBuilder<Message>): Html =>
  h.section([h.Class("panel settings__appearance"), h.AriaLabelledBy("appearance-title")], [
    h.div([h.Class("panel__heading")], [
      h.h2([h.Class("panel__title"), h.Id("appearance-title")], ["Appearance"]),
    ]),
    h.div([h.Class("settings__body settings__themes")], (["light", "dark"] as const).map((scheme) => h.label([h.Class("task-field")], [
      h.span([], [scheme === "light" ? "Light theme" : "Dark theme"]),
      h.select([
        h.Class("task-field__control dropdown"), h.Value(preferences.themes[scheme]),
        h.OnChange((value) => Message.SelectedTheme({
          scheme, theme: ThemeName.literals.find((name) => name === value) ?? preferences.themes[scheme],
        })),
      ], ThemeName.literals.map((theme) => h.option([
        h.Key(theme), h.Value(theme), h.Selected(theme === preferences.themes[scheme]),
      ], [themeLabels[theme]]))),
    ]))),
  ])

const setupView = (model: Model, step: typeof SetupStep.Type, h: HtmlBuilder<Message>): Html => {
  const index = SetupStep.literals.indexOf(step)
  const previous = SetupStep.literals[index - 1]
  const next = SetupStep.literals[index + 1]
  const ready = step === "connections" ? selectableModels(model.settings).length > 0
    : step === "models" ? composerModelAvailable(model.settings, "new", null) && !modelSettingsDirty(model.settings)
    : !model.projects.saving && (model.projects.data?.projects.some(({ available }) => available) ?? false)
  const panel = step === "connections" ? connectionsView(model.settings, h)
    : step === "models" ? modelSettingsView(model.settings, h)
    : step === "projects" ? projectsView(model.projects, h) : setupLayoutView(model, h)
  return h.div([h.Class("setup")], [
    h.div([h.Class("workspace__heading")], [
      h.div([], [
        h.h1([h.Class("workspace__title")], ["Set up Svipper"]),
        h.p([h.Class("workspace__description")], [`Step ${index + 1} of ${SetupStep.literals.length}`]),
      ]),
      h.button([
        h.Class("button"), h.Type("button"), h.OnClick(Message.DismissedSetup()),
      ], ["Finish later"]),
    ]),
    ...(model.settings.error === null || (step !== "connections" && step !== "models") ? [] : [
      h.div([h.Class("workspace__error"), h.Role("alert")], [
        h.span([], [model.settings.error]),
        h.button([
          h.Class("button button--compact"), h.Type("button"), h.Disabled(model.settings.busy), h.OnClick(emit(SettingsMessage.Refresh())),
        ], ["Retry"]),
      ]),
    ]),
    panel,
    h.div([h.Class("setup__actions")], [
      ...(previous === undefined ? [] : [h.button([
        h.Class("button"), h.Type("button"), h.OnClick(Message.SelectedSetupStep({ step: previous })),
      ], ["Back"])]),
      h.button([
        h.Class("button button--primary"), h.Type("button"), h.Disabled(next !== undefined && !ready),
        h.OnClick(next === undefined ? Message.FinishedSetup() : Message.SelectedSetupStep({ step: next })),
      ], [next === undefined ? "Finish setup" : "Next"]),
    ]),
  ])
}

export const settingsView = (app: Model, h: HtmlBuilder<Message>): Html => {
  const model = app.settings
  return h.main([h.Key("settings"), h.Class("app__page workspace settings")], app.setup.step !== null ? [
    setupView(app, app.setup.step, h),
  ] : [
    h.div([h.Class("workspace__heading")], [
      h.div([], [
        h.h1([h.Class("workspace__title")], ["Settings"]),
        h.p([h.Class("workspace__description")], ["Projects, OpenCode connections, and model defaults."]),
      ]),
      h.div([h.Class("settings__actions")], [
        h.button([h.Class("button"), h.Type("button"), h.OnClick(Message.OpenedSetup())], ["Start setup"]),
        h.button([
          h.Class("button"), h.Type("button"), h.Disabled(model.busy), h.OnClick(emit(SettingsMessage.Refresh())),
        ], [model.busy && model.data === null ? "Loading…" : "Refresh"]),
      ]),
    ]),
    ...(model.error === null ? [] : [h.p([h.Class("workspace__error"), h.Role("alert")], [model.error])]),
    ...(model.notice === null ? [] : [h.p([h.Class("settings__notice"), h.Role("status")], [model.notice])]),
    h.div([h.Class("settings__grid")], [
      connectionsView(model, h),
      modelSettingsView(model, h),
      executionSettingsView(app.execution, h),
      keybindsView(app, h),
      appearance(app.theme, h),
      projectsView(app.projects, h),
    ]),
  ])
}
