import type { Document, Html, HtmlBuilder } from "foldkit/html"

import { TaskPriority, TaskStatus } from "../api"
import { chatsView } from "./chats-view"
import { graphRoots, graphTree, layoutGraph, nodeHeight, nodeWidth } from "./graph"
import { EnableGraphNavigation } from "./graph-navigation"
import { improveView } from "./improve-view"
import { Message, Page, type Draft, type Model } from "./model"
import { settingsView } from "./settings-view"

const statusLabels = {
  todo: "Not Started",
  pending: "Pending",
  in_progress: "In Progress",
  blocked: "Blocked",
  waiting_on_input: "Waiting on Input",
  done: "Complete",
}

const priorityLabels = {
  low: "Low",
  normal: "Normal",
  high: "High",
}

const graphToolbar = (model: Model, taskCount: number, h: HtmlBuilder<Message>): Html => {
  const roots = graphRoots(model.tasks)
  const taskSummary = `${taskCount} ${taskCount === 1 ? "task" : "tasks"}`
  const summary = model.graphRootId === null
    ? `${roots.length} ${roots.length === 1 ? "root" : "roots"} · ${taskSummary}`
    : taskSummary
  return h.div([h.Class("graph__toolbar")], [
    ...(taskCount > 0 ? [h.label([h.Class("graph__root-filter")], [
      h.span([h.Class("graph__root-label")], ["Graph root"]),
      h.select([
        h.Class("task-field__control graph__root-select"),
        h.Value(model.graphRootId ?? ""),
        h.Disabled(roots.length === 0),
        h.OnChange((value) => Message.SelectedGraphRoot({ id: roots.find(({ id }) => id === value)?.id ?? null })),
      ], [
        h.option([h.Value(""), h.Selected(model.graphRootId === null)], ["All trees"]),
        ...roots.map(({ id, title }) => h.option([
          h.Key(id), h.Value(id), h.Selected(id === model.graphRootId),
        ], [title])),
      ]),
    ])] : []),
    h.div([h.Class("graph__toolbar-end")], [
      h.p([h.Class("graph__count"), h.Role("status")], [summary]),
      ...(taskCount > 0 ? [h.div([h.Class("graph__zoom"), h.Role("group"), h.AriaLabel("Graph zoom")], [
        h.button([
          h.Class("button button--compact graph__zoom-button"), h.Type("button"), h.DataAttribute("graph-zoom", "out"),
          h.AriaLabel("Zoom out"), h.Title("Zoom out"),
        ], ["−"]),
        h.button([
          h.Class("button button--compact graph__zoom-reset"), h.Type("button"), h.DataAttribute("graph-zoom", "reset"),
          h.AriaLabel("Reset graph view (currently 100%)"), h.Title("Reset zoom and pan"),
        ], ["100%"]),
        h.button([
          h.Class("button button--compact graph__zoom-button"), h.Type("button"), h.DataAttribute("graph-zoom", "in"),
          h.AriaLabel("Zoom in"), h.Title("Zoom in"),
        ], ["+"]),
        h.button([
          h.Class("button button--compact"), h.Type("button"), h.DataAttribute("graph-zoom", "fit"),
        ], ["Fit to view"]),
      ])] : []),
      h.div([h.Class("graph__actions")], [
        h.button([
          h.Class("button button--compact"),
          h.Type("button"),
          h.Disabled(model.loadState === "loading" || model.taskAction !== "idle"),
          h.OnClick(Message.ClickedRefresh()),
        ], ["Refresh"]),
        h.button([
          h.Class("button button--compact button--primary"),
          h.Type("button"),
          h.Disabled(model.taskAction !== "idle"),
          h.OnClick(Message.ClickedNewTask()),
        ], ["New task"]),
      ]),
    ]),
  ])
}

const graphView = (
  model: Model, layout: ReturnType<typeof layoutGraph>, tree: ReturnType<typeof graphTree>, h: HtmlBuilder<Message>,
): Html => {
  if (model.tasks.length === 0) {
    const loaded = model.loadState === "ready"
    const message = loaded ? "No tasks yet" : model.loadState === "loading" ? "Loading tasks…" : "Tasks unavailable"
    return h.div([h.Class("graph__empty"), h.Role("status")], [
      h.strong([h.Class("graph__empty-title")], [message]),
      ...(loaded ? [h.p([h.Class("graph__empty-hint")], ["Create a task to start the graph."])] : []),
    ])
  }

  const { active, fromRootId, version } = model.graphTransition
  const source = active && fromRootId !== null ? graphTree(layout, fromRootId) : null
  const { nodes, edges } = !active && tree !== null ? tree : layout
  const bounds = !active && tree !== null ? tree.bounds : { x: 0, y: 0, width: layout.width, height: layout.height }
  const inTree = (candidate: ReturnType<typeof graphTree>, from: string, to: string) =>
    candidate === null || (candidate.taskIds.has(from) && candidate.taskIds.has(to))
  const fadeClasses = (from: string, to = from) => {
    if (!active) return ""
    const entering = inTree(source, from, to) ? "" : " graph__item--entering"
    const exiting = inTree(tree, from, to) ? "" : " graph__item--exiting"
    return ` graph__item${entering}${exiting}`
  }
  const selected = model.draft?.id
  const taskCards = nodes.map(({ task, x, y, waiting }) => ({
    task, waiting, fade: fadeClasses(task.id),
    position: h.Style({ left: `${x - bounds.x}px`, top: `${y - bounds.y}px`, width: `${nodeWidth}px`, height: `${nodeHeight}px` }),
  }))
  const canvas = h.div([
    h.Class("graph__canvas"), h.Inert(active),
    h.DataAttribute("graph-x", String(bounds.x)), h.DataAttribute("graph-y", String(bounds.y)),
    h.Style({ width: `${bounds.width}px`, height: `${bounds.height}px` }),
  ], [
    ...taskCards.map(({ task, position, fade }) => h.div([
      h.Key(`backdrop:${task.id}`), h.Class(`graph__task-backdrop${fade}`), h.AriaHidden(true), position,
    ], [])),
    h.svg(
      [
        h.Class("graph__edges"),
        h.AriaHidden(true),
        h.Xmlns("http://www.w3.org/2000/svg"),
        h.ViewBox(`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`),
      ],
      edges.map((edge) => h.path([
        h.Key(`${edge.from}:${edge.to}`),
        h.Class(`graph__edge${edge.from === selected || edge.to === selected ? " graph__edge--selected" : ""}${fadeClasses(edge.from, edge.to)}`),
        h.D(edge.path),
      ])),
    ),
    ...taskCards.map(({ task, waiting, position, fade }) => {
      const active = task.id === selected
      const tone = task.status.replaceAll("_", "-")
      return h.button(
        [
          h.Key(task.id),
          h.Type("button"),
          h.Class(`task-node${fade}`),
          h.Title(task.title),
          h.AriaPressed(String(active)),
          position,
          h.OnClick(Message.SelectedTask({ id: task.id })),
        ],
        [
          h.strong([h.Class("task-node__title")], [task.title]),
          h.span([h.Class("task-node__meta")], [
            h.span([h.Class(`task-node__status task-node__status--${tone}`)], [statusLabels[task.status]]),
            ...(task.status === "todo" ? [h.span([
              h.Class(waiting ? "task-node__readiness task-node__readiness--waiting" : "task-node__readiness"),
            ], [waiting ? "Waiting" : "Ready"])] : []),
          ]),
          ...(task.priority === "high" || task.tags.length > 0 ? [h.span([h.Class("task-node__meta")], [
            ...(task.priority === "high" ? [h.span([h.Class("task-node__priority")], ["High priority"])] : []),
            ...(task.tags.length > 0 ? [h.span([h.Class("task-node__tags")], [task.tags.join(" · ")])] : []),
          ])] : []),
        ],
      )
    }),
  ])
  return h.div([
    h.Key(`${version}:${active}:${model.graphRootId ?? "all-trees"}`),
    h.OnMount(EnableGraphNavigation({
      version,
      transition: active ? { from: source?.bounds ?? null, to: tree?.bounds ?? null } : null,
    })),
    h.Class("graph__scrollport"), h.Tabindex(0), h.Role("region"), h.AriaLabel("Scrollable task dependency graph"),
    h.AriaBusy(active),
  ], [h.div([h.Class("graph__stage")], [canvas])])
}

const titleInput = (draft: Draft, h: HtmlBuilder<Message>) => h.label([h.Class("task-field")], [
  h.span([], ["Title"]),
  h.input([
    h.Class("task-field__control"),
    h.Id("task-title"),
    h.Type("text"),
    h.Value(draft.title),
    h.Maxlength(160),
    h.Required(true),
    h.OnInput((value) => Message.ChangedText({ field: "title", value })),
  ]),
])

const taskEditor = (model: Model, h: HtmlBuilder<Message>): Html => {
  const draft = model.draft
  if (draft === null) {
    return h.aside([h.Class("panel task-editor"), h.AriaLabel("Task details")], [
      h.div([h.Class("panel__heading")], [h.h2([h.Class("panel__title")], ["Task details"])]),
      h.p([h.Class("task-editor__hint")], ["Select a task in the graph to view or edit it."]),
    ])
  }

  const prerequisites = model.tasks.filter((task) => task.id !== draft.id)
  const busy = model.taskAction !== "idle"
  const removing = model.taskAction === "removing"
  const showConfirmation = model.taskAction === "confirmingRemoval" || removing
  return h.aside([h.Class("panel task-editor"), h.AriaLabel("Task details")], [
    h.div([h.Class("panel__heading")], [h.h2([h.Class("panel__title")], [draft.id === null ? "New task" : "Task details"])]),
    h.form([h.Class("task-editor__form"), h.Key(draft.id ?? "new"), h.OnSubmit(Message.SubmittedTask())], [
      h.fieldset([h.Class("task-editor__fields"), h.Disabled(busy)], [
        titleInput(draft, h),
        h.label([h.Class("task-field")], [
          h.span([], ["Description"]),
          h.textarea([
            h.Class("task-field__control task-field__control--multiline"),
            h.Value(draft.description),
            h.Maxlength(10_000),
            h.OnInput((value) => Message.ChangedText({ field: "description", value })),
          ]),
        ]),
        h.div([h.Class("task-editor__field-pair")], [
          h.label([h.Class("task-field")], [
            h.span([], ["Status"]),
            h.select(
              [
                h.Class("task-field__control"),
                h.Value(draft.status),
                h.OnChange((value) => Message.ChangedStatus({
                  value: TaskStatus.literals.find((status) => status === value) ?? draft.status,
                })),
              ],
              TaskStatus.literals.map((status) =>
                h.option([h.Value(status), h.Selected(status === draft.status)], [statusLabels[status]])),
            ),
          ]),
          h.label([h.Class("task-field")], [
            h.span([], ["Priority"]),
            h.select(
              [
                h.Class("task-field__control"),
                h.Value(draft.priority),
                h.OnChange((value) => Message.ChangedPriority({
                  value: TaskPriority.literals.find((priority) => priority === value) ?? draft.priority,
                })),
              ],
              TaskPriority.literals.map((priority) =>
                h.option([h.Value(priority), h.Selected(priority === draft.priority)], [priorityLabels[priority]])),
            ),
          ]),
        ]),
        h.label([h.Class("task-field")], [
          h.span([], ["Tags"]),
          h.input([
            h.Class("task-field__control"),
            h.Type("text"),
            h.Value(draft.tags),
            h.AriaDescribedBy("tag-hint"),
            h.OnInput((value) => Message.ChangedText({ field: "tags", value })),
          ]),
          h.span([h.Id("tag-hint"), h.Class("task-field__hint")], ["Separate tags with commas."]),
        ]),
        h.fieldset([h.Class("task-editor__prerequisites")], [
          h.legend([h.Class("task-editor__legend")], ["Prerequisites"]),
          prerequisites.length === 0
            ? h.p([h.Class("task-editor__prerequisite-hint")], ["No other tasks available."])
            : h.div([h.Class("task-editor__prerequisite-list")], prerequisites.map((task) =>
              h.label([h.Key(task.id), h.Class("task-editor__prerequisite")], [
                h.input([
                  h.Class("task-editor__prerequisite-checkbox"),
                  h.Type("checkbox"),
                  h.Checked(draft.prerequisiteIds.includes(task.id)),
                  h.OnChange(() => Message.ToggledPrerequisite({ id: task.id })),
                ]),
                h.span([], [task.title]),
              ]))),
        ]),
      ]),
      ...(model.error === null ? [] : [h.p([h.Class("task-editor__error"), h.Role("alert")], [model.error])]),
      ...(showConfirmation ? [h.p([
        h.Id("task-removal-confirmation"), h.Class("task-editor__confirmation"), h.Role("alert"),
      ], ["Remove this task and its prerequisite links?", ...(model.dirty ? [" Unsaved changes will be discarded."] : [])])] : []),
      h.div([h.Class("task-editor__actions")], showConfirmation ? [
        h.button([
          h.Key("cancel-removal"),
          h.Type("button"),
          h.Class("button"),
          h.Autofocus(true),
          h.Disabled(removing),
          h.OnClick(Message.CancelledTaskRemoval()),
        ], ["Cancel"]),
        h.button([
          h.Key("confirm-removal"),
          h.Type("button"),
          h.Class("button button--danger"),
          h.AriaDescribedBy("task-removal-confirmation"),
          h.Disabled(removing),
          h.OnClick(Message.ConfirmedTaskRemoval()),
        ], [removing ? "Removing…" : "Remove task"]),
      ] : [
        h.button([
          h.Type("submit"),
          h.Class("button button--primary"),
          h.Disabled(!model.dirty || busy || model.loadState === "loading"),
        ], [model.taskAction === "saving" ? "Saving…" : "Save task"]),
        h.button([
          h.Type("button"),
          h.Class("button"),
          h.Disabled(busy),
          h.OnClick(Message.ClosedEditor()),
        ], [model.dirty ? "Discard changes" : "Close"]),
        ...(draft.id === null ? [] : [h.button([
          h.Type("button"),
          h.Class("button button--danger"),
          h.Disabled(busy || model.loadState === "loading"),
          h.OnClick(Message.ClickedRemoveTask()),
        ], ["Remove"])]),
      ]),
    ]),
  ])
}

const taskGraphView = (model: Model, h: HtmlBuilder<Message>): Html => {
  const layout = layoutGraph(model.tasks)
  const tree = model.graphRootId === null ? null : graphTree(layout, model.graphRootId)

  return h.main([h.Class("workspace workspace--graph"), h.AriaLabel("Task graph")], [
    ...(model.loadState === "failed"
      ? [h.p([h.Class("workspace__error"), h.Role("alert")], ["Could not load tasks. Use Refresh to try again."])]
      : []),
    h.div([h.Class("workspace__grid")], [
      h.section([h.Class("panel graph"), h.AriaLabel("Dependencies")], [
        graphToolbar(model, tree?.nodes.length ?? layout.nodes.length, h),
        graphView(model, layout, tree, h),
      ]),
      taskEditor(model, h),
    ]),
  ])
}

const pages = { new: "New", chats: "Chats", graph: "Graph", improve: "Improve", settings: "Settings" } as const

const pageView = (model: Model, h: HtmlBuilder<Message>): Html => {
  switch (model.page) {
    case "graph": return taskGraphView(model, h)
    case "new": return h.main([h.Class("workspace workspace--new"), h.AriaLabel("New")], [
      h.textarea([
        h.Class("task-field__control task-field__control--multiline"),
        h.AriaLabel("Prompt"),
        h.Placeholder("What would you like to do?"),
        h.Rows(7),
      ]),
    ])
    case "chats": return chatsView(model, h)
    case "improve": return improveView(model, h)
    case "settings": return settingsView(model.settings, h)
  }
}

const themeToggle = (theme: Model["theme"], h: HtmlBuilder<Message>): Html => {
  const label = theme === "dark" ? "Switch to light mode" : "Switch to dark mode"
  return h.button([
    h.Class("button app__theme-toggle"),
    h.Type("button"),
    h.AriaLabel(label),
    h.Title(label),
    h.OnClick(Message.ClickedTheme()),
  ], [
    h.svg([
      h.Class("app__theme-icon"),
      h.AriaHidden(true),
      h.Xmlns("http://www.w3.org/2000/svg"),
      h.ViewBox("0 0 24 24"),
    ], [
      h.path([h.D(theme === "dark"
        ? "M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42m0-14.14-1.42 1.42m-11.3 11.3-1.42 1.42"
        : "M20.9 13.35A9 9 0 0 1 10.65 3.1 9 9 0 1 0 20.9 13.35Z")]),
    ]),
  ])
}

export const view = (model: Model, h: HtmlBuilder<Message>): Document => ({
  title: `${pages[model.page]} · Svipper`,
  body: h.div([h.Class(`app${model.theme === "light" ? " app--light" : ""}${model.page === "graph" ? " app--graph" : ""}`)], [
    h.header([h.Class("app__header")], [
      h.div([h.Class("app__header-inner")], [
        h.span([h.Class("app__brand")], ["Svipper"]),
        h.div([h.Class("app__header-controls")], [
          h.nav([h.Class("app__nav"), h.AriaLabel("Svipper views")], Page.literals.map((page) =>
            h.button([
              h.Key(page),
              h.Class("app__tab"),
              h.Type("button"),
              h.AriaPressed(String(model.page === page)),
              h.OnClick(Message.SelectedPage({ page })),
            ], [pages[page]]))),
          themeToggle(model.theme, h),
        ]),
      ]),
    ]),
    pageView(model, h),
  ]),
})
