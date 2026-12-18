import { modes } from "./access"
import { Effect, Option, Schema } from "effect"
import { KeyValueStore } from "effect/persistence"
import { Command } from "foldkit"

import { ProjectError, ProjectName, ProjectPath } from "../api"
import { IdeaChange, IdeaDetails, IdeaError, IdeaId, IdeaOpenStatus, ideaNumber, isClosedIdea, type Idea } from "../ideas-contract"
import { IdeasPreferences, Message, type IdeaDropTarget, type IdeaEditor, type IdeasState, type Model } from "./model"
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
  args: { ...versionedProject, directory: ProjectPath, ideasDirectory: ProjectPath, change: IdeaChange },
  messages: [Message.SavedIdea, Message.FailedIdeas],
  execute: ({ name, version, directory, ideasDirectory, change }) => Effect.gen(function*() {
    const client = yield* BrowserApi
    const idea = yield* client.ideas.change({
      query: projectQuery(name), payload: { directory, ideasDirectory, change }, headers: { "x-svipper-intent": "ideas" },
    })
    return Message.SavedIdea({ idea, version })
  }).pipe(Effect.catch((error) => Effect.succeed(Message.FailedIdeas({
    error: errorText(error, "Could not confirm the save. Refresh the board to check the file before retrying."), version,
  })))),
})

const ideasPreferencesKey = "svipper-ideas-preferences"
const defaultIdeasPreferences: IdeasPreferences = { view: "list", order: {} }
const decodeIdeasPreferences = Schema.decodeUnknownOption(Schema.fromJsonString(IdeasPreferences))

export const readIdeasPreferences = KeyValueStore.KeyValueStore.use((store) => store.get(ideasPreferencesKey)).pipe(
  Effect.catch(() => Effect.succeed(undefined)),
  Effect.map((value) => Option.getOrElse(decodeIdeasPreferences(value), () => defaultIdeasPreferences)),
)

const StoreIdeasPreferences = Command.define("StoreIdeasPreferences", {
  args: { preferences: IdeasPreferences },
  messages: [Message.StoredIdeasPreferences],
  execute: ({ preferences }) => KeyValueStore.KeyValueStore.use((store) => store.set(ideasPreferencesKey, JSON.stringify(preferences))).pipe(
    Effect.ignore, Effect.as(Message.StoredIdeasPreferences()),
  ),
})

export const initialIdeas: IdeasState = {
  preferences: defaultIdeasPreferences, draggedId: null, dropTarget: null, placement: null,
  data: null, projectName: null, selected: null, preview: null, query: "", editor: null,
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
  if (!modes.ideas || model.projects.data === null || ideas.saving || (ideas.loading && name === ideas.projectName)) return { model, commands: [] }
  const directory = name === null ? model.projects.data.sourceDir
    : model.projects.data.projects.find((project) => project.name === name)?.directory
  const changed = name !== ideas.projectName || (ideas.data !== null && directory !== ideas.data.project.directory)
  const version = ideas.version + 1
  return {
    model: { ...model, ideas: { ...(changed ? initialIdeas : ideas), preferences: ideas.preferences, projectName: name,
      draggedId: null, dropTarget: null, preview: null, loading: true, error: null, version } },
    commands: [FetchIdeas({ name, version })],
  }
}

export const currentIdea = (ideas: IdeasState) => ideas.data?.ideas.find(({ id }) => id === ideas.selected)

export const startIdeaEditor = (model: Model, action: IdeaEditor["action"], idea?: Idea) => {
  if (model.ideas.data === null || model.ideas.editor !== null || model.ideas.saving || model.ideas.loading) return { model }
  if (action !== "create" && (idea === undefined || isClosedIdea(idea.status))) return { model }
  const editor: IdeaEditor = {
    action, original: idea ?? null, ideasDirectory: model.ideas.data.ideasDirectory, title: idea?.title ?? "", description: idea?.description ?? "",
    assignee: action === "create" ? "" : idea?.assignee ?? "",
    related: idea?.related.map((id) => `#${ideaNumber(id)}`).join(", ") ?? "", outcome: "",
    person: "",
    openStatus: idea?.status === "in_progress" ? "in_progress" : "proposed", closedStatus: "implemented",
  }
  return { model: { ...model, ideas: { ...model.ideas, editor, preview: null, placement: null, error: null } } }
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

export const ideasFolderChanged = "The Ideas folder changed. Copy any draft text you want to keep, then start a new draft."

export const submitIdea = (model: Model) => {
  const { ideas } = model
  if (ideas.loading || ideas.saving || ideas.editor === null || ideas.data === null) return { model }
  if (ideas.editor.ideasDirectory !== ideas.data.ideasDirectory) {
    return { model: { ...model, ideas: { ...ideas, error: ideasFolderChanged } } }
  }
  const change = ideaChange(ideas.editor)
  if (typeof change === "string") return { model: { ...model, ideas: { ...ideas, error: change } } }
  return saveIdeaChange(model, change, ideas.placement)
}

const saveIdeaChange = (model: Model, change: IdeaChange, placement: IdeaDropTarget | null) => {
  const { ideas } = model
  if (ideas.data === null) return { model, commands: [] }
  const version = ideas.version + 1
  return {
    model: { ...model, ideas: { ...ideas, saving: true, version, preview: null, placement, error: null } },
    commands: [SaveIdea({ name: ideas.projectName, directory: ideas.data.project.directory, ideasDirectory: ideas.data.ideasDirectory, version, change })],
  }
}

const storePreferences = (model: Model, preferences: IdeasPreferences) => ({
  model: { ...model, ideas: { ...model.ideas, preferences } },
  commands: [StoreIdeasPreferences({ preferences })],
})

export const clearIdeaDrag = (model: Model): Model => model.ideas.draggedId === null && model.ideas.dropTarget === null
  ? model : { ...model, ideas: { ...model.ideas, draggedId: null, dropTarget: null } }

export const selectIdeasView = (model: Model, view: IdeasPreferences["view"]) => {
  if (view === model.ideas.preferences.view) return { model }
  const next = clearIdeaDrag(model)
  return storePreferences({ ...next, ideas: { ...next.ideas, preview: null } }, { ...next.ideas.preferences, view })
}

export const orderedKanbanIdeas = (ideas: readonly Idea[], order: readonly number[]) => {
  const ranks = new Map(order.map((id, index) => [id, index]))
  return [...ideas].sort((a, b) => (ranks.get(a.id) ?? -1) - (ranks.get(b.id) ?? -1) || b.id - a.id)
}

export const sameIdeaTarget = (left: IdeaDropTarget | null, right: IdeaDropTarget) =>
  left?.status === right.status && left.beforeId === right.beforeId

export const canDropIdea = (idea: Idea, status: IdeaDropTarget["status"]) =>
  idea.status === status || !isClosedIdea(idea.status)

export const canDragIdeas = (ideas: IdeasState) =>
  modes.ideas === true && ideas.preferences.view === "kanban" && ideas.data !== null && !ideas.loading && !ideas.saving && ideas.editor === null

const commitPlacement = (model: Model, idea: Idea, target: IdeaDropTarget) => {
  const { data, preferences } = model.ideas
  if (data === null || idea.status !== target.status || target.beforeId === idea.id) return { model, commands: [] }
  const directory = data.project.directory
  const ordered = orderedKanbanIdeas(data.ideas, preferences.order[directory] ?? [])
  const remaining = ordered.filter(({ id }) => id !== idea.id)
  const before = remaining.findIndex(({ id, status }) => id === target.beforeId && status === target.status)
  const last = remaining.findLastIndex(({ status }) => status === target.status)
  const index = before !== -1 ? before : last !== -1 ? last + 1 : 0
  const order = remaining.map(({ id }) => id)
  order.splice(index, 0, idea.id)
  if (order.every((id, position) => id === ordered[position]?.id)) return { model, commands: [] }
  return storePreferences(model, { ...preferences, order: { ...preferences.order, [directory]: order } })
}

export const dropIdea = (model: Model, id: number | null, target: IdeaDropTarget) => {
  const next = clearIdeaDrag(model)
  const { ideas } = next
  const idea = ideas.data?.ideas.find((item) => item.id === id)
  if (!canDragIdeas(ideas) || idea === undefined || !canDropIdea(idea, target.status)) return { model: next }
  if (idea.status === target.status) return commitPlacement(next, idea, target)
  if (Schema.is(IdeaOpenStatus)(target.status)) {
    const { id, revision, title, description, assignee, related } = idea
    return saveIdeaChange(next, { action: "edit", id, revision, title, description, assignee, related, status: target.status }, target)
  }
  const closing = startIdeaEditor(next, "close", idea).model
  const editor = closing.ideas.editor
  if (editor === null) return { model: next }
  return { model: { ...closing, ideas: { ...closing.ideas, selected: idea.id, editor: { ...editor, closedStatus: target.status }, placement: target } } }
}

export const applySavedIdea = (model: Model, idea: Idea, version: number) => {
  const { ideas } = model
  if (version !== ideas.version || ideas.data === null) return { model, commands: [] }
  const saved: Model = { ...model, ideas: {
    ...ideas, editor: null, placement: null, saving: false, error: null,
    selected: ideas.editor === null ? ideas.selected : idea.id, query: ideas.editor === null ? ideas.query : "",
    data: { ...ideas.data, ideas: [idea, ...ideas.data.ideas.filter(({ id }) => id !== idea.id)].sort((a, b) => b.id - a.id) },
  } }
  const placed = ideas.placement === null ? { model: saved, commands: [] } : commitPlacement(saved, idea, ideas.placement)
  const refreshed = loadIdeas(placed.model)
  return { model: refreshed.model, commands: [...placed.commands, ...refreshed.commands] }
}

export const ideaPrompt = (thread: Model["newThread"]) => {
  const { text, idea } = thread
  if (idea === null) return text
  const heading = `Idea #${ideaNumber(idea.id)}: ${idea.title}\nIdea file: ${idea.file}`
  const context = idea.description === "" ? heading : `${heading}\n\n${idea.description}`
  return text.trim() === "" ? context : `${context}\n\nAdditional instructions:\n${text.trim()}`
}
