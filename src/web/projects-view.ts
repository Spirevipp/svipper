import { modes } from "./access"
import { Schema } from "effect"
import type { Html, HtmlBuilder } from "foldkit/html"

import { ProjectName, ProjectPath } from "../api"
import { Message, type Model } from "./model"
import { searchSelect } from "./search-select"
import { selectedSetupProject } from "./projects"

export const projectsView = (state: Model["projects"], h: HtmlBuilder<Message>): Html => {
  const { data, loading, saving, error, draft } = state
  const busy = loading || saving
  const canSave = !busy && draft !== null && Schema.is(ProjectName)(draft.name.trim()) && Schema.is(ProjectPath)(draft.path.trim())
  return h.section([h.Class("panel projects"), h.AriaLabelledBy("projects-heading")], [
    h.div([h.Class("panel__heading projects__heading")], [
      h.h2([h.Class("panel__title"), h.Id("projects-heading")], [modes["settings.projects"] === "readonly" ? "Projects · Read-only" : "Projects"]),
      h.div([h.Class("settings__actions")], [
        modes["settings.projects"] !== true ? null : h.button([
          h.Class("button button--compact button--primary"), h.Type("button"), h.Id("projects-add"),
          h.Disabled(busy || data === null || draft?.editing === false), h.OnClick(Message.StartedProject()),
        ], ["Add project"]),
        h.button([
          h.Class("button button--compact"), h.Type("button"), h.Disabled(busy), h.OnClick(Message.RefreshProjectSettings()),
        ], ["Refresh projects"]),
      ]),
    ]),
    h.div([h.Class("settings__body projects__body")], [
      ...(error === null ? [] : [h.p([h.Class("workspace__error"), h.Role("alert")], [error])]),
      ...(data === null ? (loading ? [h.p([h.Role("status")], ["Loading projects…"])] : []) : [
        ...(draft === null ? [] : [
          h.form([h.Class("projects__form"), h.OnSubmit(Message.SubmittedProject())], [
            h.label([h.Class("task-field")], [
              h.span([], ["Project name"]),
              h.input([
                h.Class("task-field__control"), h.Id("projects-name"), h.Value(draft.name), h.Placeholder("Product"),
                h.Maxlength(100), h.Required(true), h.Readonly(draft.editing), h.Disabled(busy),
                h.OnInput((value) => Message.ChangedProjectDraft({ field: "name", value })),
              ]),
            ]),
            h.label([h.Class("task-field")], [
              h.span([], ["Folder path"]),
              h.input([
                h.Class("task-field__control"), h.Id("projects-path"), h.Value(draft.path), h.Placeholder("../"),
                h.Maxlength(4096), h.Required(true), h.Disabled(busy),
                h.OnInput((value) => Message.ChangedProjectDraft({ field: "path", value })),
              ]),
            ]),
            h.div([h.Class("projects__form-actions settings__actions")], [
              h.button([
                h.Class("button button--primary"), h.Type("submit"), h.Disabled(!canSave),
              ], [saving ? "Saving…" : draft.editing ? "Save changes" : "Add project"]),
              h.button([
                h.Class("button"), h.Type("button"), h.Disabled(busy), h.OnClick(Message.CancelledProjectDraft()),
              ], ["Cancel"]),
            ]),
          ]),
          h.p([h.Class("projects__hint"), h.Title(data.overrideFile)], [
            "Local entries are saved in ", h.code([], ["svipper-override.json"]), ". Use a path relative to the config folder or an absolute path.",
          ]),
        ]),
        ...(draft === null && data.projects.length === 0 ? [h.p([h.Class("projects__hint")], ["No project folders configured."])] : []),
        ...(data.projects.length === 0 ? [] : [
          h.ul([h.Class("projects__list")], data.projects.map((project) => h.li([
            h.Key(project.name), h.Class("projects__row"),
          ], [
            h.div([h.Class("projects__target")], [
              h.strong([], [project.name]),
              h.code([h.Title(project.directory)], [project.path]),
              ...(project.source === "environment" ? [h.span([h.Class("projects__hint")], ["From environment"])] : []),
              ...(project.available ? [] : [h.span([h.Class("projects__hint")], ["Folder unavailable"])]),
            ]),
            h.div([h.Class("settings__actions")], [
              ...(modes["settings.projects"] !== true || project.source === "environment" ? [] : [h.button([
                h.Class("button button--compact"), h.Type("button"), h.Disabled(busy), h.AriaLabel(`Edit ${project.name}`),
                h.OnClick(Message.EditedProject({ name: project.name })),
              ], ["Edit"])]),
              ...(modes["settings.projects"] === true && project.source === "local" ? [h.button([
                h.Class("button button--compact"), h.Type("button"), h.Disabled(busy), h.AriaLabel(`Remove local entry for ${project.name}`),
                h.OnClick(Message.RemovedProjectOverride({ name: project.name })),
              ], ["Remove local entry"])] : []),
            ]),
          ]))),
        ]),
      ]),
    ]),
  ])
}

export const setupLayoutView = (model: Model, h: HtmlBuilder<Message>): Html => {
  const target = selectedSetupProject(model)
  const projects = model.projects.data?.projects.filter(({ available }) => available) ?? []
  return h.section([h.Class("panel"), h.AriaLabelledBy("setup-layout-heading")], [
    h.div([h.Class("panel__heading")], [h.h2([h.Id("setup-layout-heading"), h.Class("panel__title")], ["Svipper layout"])]),
    h.div([h.Class("settings__body settings__form")], [
      h.p([h.Class("projects__hint")], [
        "If Svipper is already where you want it, finish setup. To embed it or place it elsewhere, describe the layout and draft an Improve request.",
      ]),
      ...(projects.length < 2 ? [] : [h.div([h.Class("task-field")], [
        h.span([], ["Project"]),
        searchSelect({
          id: "setup-layout-project", label: "Project", value: target?.name ?? "",
          options: projects.map(({ name, directory }) => ({ value: name, label: name, keywords: directory })),
          onChange: (name) => Message.SelectedSetupProject({ name }),
        }, h),
      ])]),
      h.label([h.Class("task-field")], [
        h.span([], ["Preferred Svipper layout"]),
        h.textarea([
          h.Class("task-field__control task-field__control--multiline"), h.Rows(3), h.Value(model.setup.layout),
          h.Placeholder("For example, place a source copy in tools/svipper inside this project."), h.Maxlength(1500),
          h.OnInput((text) => Message.ChangedSetupLayout({ text })),
        ]),
      ]),
      ...(model.setup.error === null ? [] : [h.p([h.Class("workspace__error"), h.Role("alert")], [model.setup.error])]),
      h.button([
        h.Class("button"), h.Type("button"), h.Disabled(target === undefined || model.setup.layout.trim() === ""),
        h.OnClick(Message.DraftedSetupImprovement()),
      ], ["Draft Improve request"]),
    ]),
  ])
}
