import { Effect, Schema } from "effect"
import { Command } from "foldkit"

import { ProjectError, ProjectName, ProjectPath } from "../api"
import { IdeaChange, IdeaDetails, IdeaError, IdeaId, ideaNumber, isClosedIdea, type Idea } from "../ideas-contract"
import { Message, type IdeaEditor, type IdeasState, type Model } from "./model"
import { BrowserApi } from "./services"

const versionedProject = { name: Schema.NullOr(ProjectName), version: Schema.Int }
const projectQuery = (name: string | null) => name === null ? {} : { projectName: name }
const errorText = (error: unknown, fallback: string) => error instanceof IdeaError || error instanceof ProjectError
  ? error.message : fallback

const FetchIdeas = Command.define("FetchIdeas", {
  args: versionedProject,
  messages: [Message.ReceivedIdeas, Message.FailedIdeas],
  execute: ({ name, version }) => Effect.gen(function*() {
    const client = yield* BrowserApi
    const data = yield* client.ideas.list({ query: projectQuery(name) })
    return Message.ReceivedIdeas({ data, version })
  }).pipe(Effect.timeout("10 seconds"), Effect.catch((error) => Effect.succeed(Message.FailedIdeas({
    error: errorText(error, "Could not read Ideas. Try refreshing the board."), version,
  })))),
})

const SaveIdea = Command.define("SaveIdea", {
  args: { ...versionedProject, directory: ProjectPath, change: IdeaChange },
  messages: [Message.SavedIdea, Message.FailedIdeas],
  execute: ({ name, version, directory, change }) => Effect.gen(function*() {
    const client = yield* BrowserApi
    const idea = yield* client.ideas.change({
      query: projectQuery(name), payload: { directory, change }, headers: { "x-svipper-intent": "ideas" },
    })
    return Message.SavedIdea({ idea, version })
  }).pipe(Effect.catch((error) => Effect.succeed(Message.FailedIdeas({
    error: errorText(error, "Could not confirm the save. Refresh the board to check the file before retrying."), version,
  })))),
})

export const initialIdeas: IdeasState = {
  data: null, projectName: null, selected: null, query: "", editor: null,
  loading: false, saving: false, error: null, version: 0,
}

export const defaultIdeasProject = (model: Model) => {
  const projects = model.projects.data?.projects ?? []
  return projects.find(({ name }) => name === model.ideas.projectName)?.name
    ?? projects.find(({ name, available }) => available && name === model.projects.preferred)?.name
    ?? projects.find(({ available }) => available)?.name ?? projects[0]?.name ?? null
}

export const loadIdeas = (model: Model, name = defaultIdeasProject(model)) => {
  const { ideas } = model
  if (model.projects.data === null || ideas.saving || (ideas.loading && name === ideas.projectName)) return { model, commands: [] }
  const directory = name === null ? model.projects.data.sourceDir
    : model.projects.data.projects.find((project) => project.name === name)?.directory
  const changed = name !== ideas.projectName || (ideas.data !== null && directory !== ideas.data.project.directory)
  const version = ideas.version + 1
  return {
    model: { ...model, ideas: { ...(changed ? initialIdeas : ideas), projectName: name, loading: true, error: null, version } },
    commands: [FetchIdeas({ name, version })],
  }
}

export const currentIdea = (ideas: IdeasState) => ideas.data?.ideas.find(({ id }) => id === ideas.selected)

export const startIdeaEditor = (model: Model, action: IdeaEditor["action"], idea?: Idea) => {
  if (model.ideas.data === null || model.ideas.editor !== null || model.ideas.saving || model.ideas.loading) return { model }
  if (action !== "create" && (idea === undefined || isClosedIdea(idea.status))) return { model }
  const editor: IdeaEditor = {
    action, original: idea ?? null, title: idea?.title ?? "", description: idea?.description ?? "",
    assignee: action === "create" ? "" : idea?.assignee ?? "",
    related: idea?.related.map((id) => `#${ideaNumber(id)}`).join(", ") ?? "", outcome: "",
    person: "",
    openStatus: idea?.status === "in_progress" ? "in_progress" : "proposed", closedStatus: "implemented",
  }
  return { model: { ...model, ideas: { ...model.ideas, editor, error: null } } }
}

export const ideaChange = (editor: IdeaEditor): IdeaChange | string => {
  const { action, original } = editor
  const person = editor.person.trim()
  if (action === "close" && original !== null) {
    const candidate = { action, id: original.id, revision: original.revision, status: editor.closedStatus, closedBy: person, outcome: editor.outcome.trim() }
    return Schema.is(IdeaChange)(candidate) ? candidate : "Enter who closed the Idea and keep the outcome within the limit."
  }
  const tokens = editor.related.split(/[\s,]+/u).filter(Boolean)
  const related = [...new Set(tokens.map((token) => Number(token.replace(/^#/u, ""))))]
  if (tokens.some((token) => !/^#?\d+$/u.test(token)) || related.some((id) => !Schema.is(IdeaId)(id))
      || (action === "edit" && original !== null && related.includes(original.id))) {
    return "Enter other Idea numbers separated by commas or spaces."
  }
  const details = { title: editor.title.trim(), description: editor.description, assignee: editor.assignee.trim() || null, related }
  if (!Schema.is(IdeaDetails)(details)) return "Enter a title and keep the fields within their length limits."
  const change = action === "create" ? { action, ...details, revises: original?.id ?? null, createdBy: person }
    : original === null ? null : { action, ...details, id: original.id, revision: original.revision, status: editor.openStatus }
  return Schema.is(IdeaChange)(change) ? change : "Enter who proposed the Idea."
}

export const submitIdea = (model: Model) => {
  const { ideas } = model
  if (ideas.loading || ideas.saving || ideas.editor === null || ideas.data === null) return { model }
  const change = ideaChange(ideas.editor)
  if (typeof change === "string") return { model: { ...model, ideas: { ...ideas, error: change } } }
  const version = ideas.version + 1
  return {
    model: { ...model, ideas: { ...ideas, saving: true, version, error: null } },
    commands: [SaveIdea({ name: ideas.projectName, directory: ideas.data.project.directory, version, change })],
  }
}

export const ideaPrompt = (thread: Model["newThread"]) => {
  const { text, idea } = thread
  if (idea === null) return text
  const heading = `Idea #${ideaNumber(idea.id)}: ${idea.title}\nProject file: ${idea.file}`
  const context = idea.description === "" ? heading : `${heading}\n\n${idea.description}`
  return text.trim() === "" ? context : `${context}\n\nAdditional instructions:\n${text.trim()}`
}
