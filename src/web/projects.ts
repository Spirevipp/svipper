import { Effect, Schema } from "effect"
import { Command, Render } from "foldkit"

import { ProjectEdit, ProjectError } from "../api"
import { Message, type Model } from "./model"
import { BrowserApi } from "./services"
import setupPrompt from "../../prompts/onboarding/integrate.md?raw"

const projectError = (error: unknown, fallback: string) => error instanceof ProjectError ? error.message : fallback

export const FetchProjects = Command.define("FetchProjects", {
  messages: [Message.ReceivedProjects, Message.FailedProjectSettings],
  execute: Effect.gen(function*() {
    const client = yield* BrowserApi
    return Message.ReceivedProjects({ data: yield* client.projects.read() })
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.catch((error) => Effect.succeed(Message.FailedProjectSettings({
      error: projectError(error, "Could not load project folders. Try refreshing."),
    }))),
  ),
})

export const SaveProject = Command.define("SaveProject", {
  args: ProjectEdit.fields,
  messages: [Message.SavedProjectSettings, Message.FailedProjectSettings],
  execute: (payload) => Effect.gen(function*() {
    const client = yield* BrowserApi
    const data = yield* client.projects.save({ payload, headers: { "x-svipper-intent": "settings" } })
    return Message.SavedProjectSettings({ data })
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.catch((error) => Effect.succeed(Message.FailedProjectSettings({
      error: projectError(error, "Could not save the project folder. Try again."),
    }))),
  ),
})

export const FocusProjectControl = Command.define("FocusProjectControl", {
  args: { control: Schema.Literals(["add", "name", "path"]) },
  messages: [Message.FocusedProjectControl],
  execute: ({ control }) => Render.afterCommit.pipe(Effect.andThen(Effect.sync(() => {
    document.getElementById(`projects-${control}`)?.focus()
    return Message.FocusedProjectControl()
  }))),
})

export const selectedThreadProject = (model: Model) => {
  const projects = model.projects.data?.projects ?? []
  const { projectName, source, idea } = model.newThread
  if (idea !== null) return idea.projectName
  if (projectName !== null && projects.some(({ name }) => name === projectName)) return projectName
  if (source !== null) return null
  const preferred = projects.find(({ name, available }) => available && name === model.projects.preferred)
  return preferred?.name ?? (projects.length === 1 ? projects[0]!.name : null)
}

export const canStartInProject = (model: Model) => {
  if (model.projects.data === null) return false
  const { projects, sourceDir } = model.projects.data
  const { idea } = model.newThread
  if (idea !== null) return idea.projectName === null
    ? projects.length === 0 && sourceDir === idea.directory
    : projects.some(({ name, directory, available }) => name === idea.projectName && directory === idea.directory && available)
  const selected = selectedThreadProject(model)
  return selected === null ? model.newThread.source !== null || projects.length === 0
    : projects.some(({ name, available }) => name === selected && available)
}

export const selectedSetupProject = (model: Model) => {
  const projects = model.projects.data?.projects.filter(({ available }) => available) ?? []
  return projects.find(({ name }) => name === model.setup.projectName) ?? projects[0]
}

export const integrationPrompt = (model: Model) => {
  const project = selectedSetupProject(model)
  const settings = model.projects.data
  const layout = model.setup.layout.trim()
  if (project === undefined || settings === null || layout === "") return null
  return [setupPrompt.trim(), "", "Setup choices", JSON.stringify({
    svipperSource: settings.sourceDir, projectName: project.name, projectFolder: project.directory, requestedLayout: layout,
  }, null, 2)].join("\n")
}
