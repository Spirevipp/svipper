import { modes, pageEnabled } from "./access"
import type { Document, Html, HtmlBuilder } from "foldkit/html"

import { TaskPriority } from "../api"
import { TrackPreviewHover } from "./anchored-preview"
import { graphRoots, graphTree, layoutGraph, nodeHeight, nodeWidth } from "./graph"
import { graphTaskCardContents, graphTaskCardId } from "./graph-card"
import { EnableGraphNavigation } from "./graph-navigation"
import { graphTaskPreview, graphTaskPreviewId } from "./graph-preview"
import { helpButton, helpPanel } from "./help"
import { pageHelp } from "./page-help"
import { ideasView } from "./ideas-view"
import { improveView } from "./improve-view"
import { hoverDropdown } from "./hover-dropdown"
import { Message, Page, type Draft, type Model } from "./model"
import { searchSelect } from "./search-select"
import { settingsView } from "./settings-view"
import { providerUsageView } from "./provider-usage-view"
import { TrackTabIndicator } from "./tab-indicator"
import { priorityLabels, taskStatus } from "./task-status"
import { tasksView } from "./tasks-view"
import { activeTheme } from "./theme"
import { newThreadView } from "./thread-view"
import { toggleSwitch } from "./toggle-switch"

const graphToolbar = (
  model: Model, taskCount: number, hasFollowUps: boolean, h: HtmlBuilder<Message>,
): Html => {
  const roots = graphRoots(model.tasks)
  const taskSummary = `${taskCount} ${taskCount === 1 ? "task" : "tasks"}`
  const summary = model.graphRootId === null
    ? `${roots.length} ${roots.length === 1 ? "root" : "roots"} · ${taskSummary}`
    : taskSummary
  return h.div([h.Class("graph__toolbar")], [
    ...(taskCount > 0 ? [h.div([h.Class("graph__root-controls")], [
      h.div([h.Class("graph__root-filter")], [
        h.span([h.Class("graph__root-label")], ["Graph root"]),
        searchSelect({
          id: "graph-root", label: "Graph root", value: model.graphRootId ?? "", className: "graph__root-select",
          disabled: roots.length === 0,
          options: [{ value: "", label: "All trees" }, ...roots.map(({ id, title }) => ({ value: id, label: title }))],
          onChange: (value) => Message.SelectedGraphRoot({ id: roots.find(({ id }) => id === value)?.id ?? null }),
        }, h),
      ]),
      ...(model.graphRootId === null ? [] : [h.button([
        h.Class("button button--compact graph__root-clear"), h.Type("button"),
        h.AriaLabel("Show all trees"), h.Title("Show all trees"),
        h.OnClick(Message.SelectedGraphRoot({ id: null })),
      ], ["×"])]),
    ])] : []),
    h.div([h.Class("graph__toolbar-end")], [
      h.p([h.Class("graph__count"), h.Role("status")], [summary]),
      ...(hasFollowUps ? [h.span([h.Class("graph__follow-up-legend")], ["Follow-up link"])] : []),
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
      h.button([
        h.Class("button button--compact"),
        h.Type("button"),
        h.Disabled(model.loadState === "loading" || model.taskAction !== "idle"),
        h.OnClick(Message.ClickedRefresh()),
      ], ["Refresh"]),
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
      ...(loaded ? [h.p([h.Class("graph__empty-hint")], ["Start a chat in New to add a task."])] : []),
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
  const selected = model.graphTaskId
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
        h.Class(`graph__edge${edge.followUp ? " graph__edge--follow-up" : ""}${edge.from === selected || edge.to === selected ? " graph__edge--selected" : ""}${fadeClasses(edge.from, edge.to)}`),
        h.D(edge.path),
      ])),
    ),
    ...taskCards.map(({ task, waiting, position, fade }) => {
      const active = task.id === selected
      const expanded = task.id === model.graphPreview?.id
      const status = taskStatus(task, waiting)
      return h.button(
        [
          h.Key(task.id),
          h.Type("button"),
          h.Id(graphTaskCardId(task.id)),
          h.DataAttribute("preview-anchor", task.id),
          h.Class(`task-node${fade}`),
          h.Title(task.title),
          h.AriaPressed(String(active)),
          h.AriaHasPopup("dialog"),
          h.AriaExpanded(expanded),
          ...(expanded ? [h.AriaControls(graphTaskPreviewId)] : []),
          position,
          h.OnClick(Message.ClickedGraphTask({ id: task.id }), { propagation: "Stop" }),
        ],
        graphTaskCardContents(task, status, h),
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
    h.OnClick(Message.DeselectedGraphTask()),
  ], [h.div([h.Class("graph__stage"), h.OnMount(TrackPreviewHover({ surface: "graph" }))], [canvas])])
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

const taskEditor = (model: Model, draft: Draft, h: HtmlBuilder<Message>): Html => {
  const prerequisites = model.tasks.filter((task) => task.id !== draft.id)
  const busy = model.taskAction !== "idle"
  const removing = model.taskAction === "removing"
  const showConfirmation = model.taskAction === "confirmingRemoval" || removing
  return h.aside([
    h.Class("panel task-editor"), h.AriaLabel("Task details"),
  ], [
    h.div([], [
      h.div([h.Class("panel__heading")], [h.h2([h.Class("panel__title")], ["Task details"])]),
      h.form([h.Class("task-editor__form"), h.Key(draft.id), h.OnSubmit(Message.SubmittedTask())], [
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
          h.label([h.Class("task-field")], [
            h.span([], ["Priority"]),
            h.select(
              [
                h.Class("task-field__control dropdown"),
                h.Value(draft.priority),
                h.OnChange((value) => Message.ChangedPriority({
                  value: TaskPriority.literals.find((priority) => priority === value) ?? draft.priority,
                })),
              ],
              TaskPriority.literals.map((priority) =>
                h.option([h.Value(priority), h.Selected(priority === draft.priority)], [priorityLabels[priority]])),
            ),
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
              : h.div([h.Class("task-editor__prerequisite-list")], [
                h.div([], prerequisites.map((task) =>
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
        ]),
        ...(model.error === null ? [] : [h.p([h.Class("task-editor__error"), h.Role("alert")], [model.error])]),
        ...(showConfirmation ? [h.p([
          h.Id("task-removal-confirmation"), h.Class("task-editor__confirmation"), h.Role("alert"),
        ], ["Remove this task, its chat messages, and its links?", ...(model.dirty ? [" Unsaved changes will be discarded."] : [])])] : []),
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
          h.button([
            h.Type("button"),
            h.Class("button button--danger"),
            h.Disabled(busy || model.loadState === "loading"),
            h.OnClick(Message.ClickedRemoveTask()),
          ], ["Remove"]),
        ]),
      ]),
    ]),
  ])
}

const taskGraphView = (model: Model, h: HtmlBuilder<Message>): Html => {
  const layout = layoutGraph(model.tasks)
  const tree = model.graphRootId === null ? null : graphTree(layout, model.graphRootId)
  const preview = (tree ?? layout).nodes.find(({ task }) => task.id === model.graphPreview?.id)

  return h.main([h.Key("graph"), h.Class("app__page workspace workspace--graph"), h.AriaLabel("Task graph")], [
    ...(model.loadState === "failed"
      ? [h.p([h.Class("workspace__error"), h.Role("alert")], ["Could not load tasks. Use Refresh to try again."])]
      : []),
    h.section([h.Class("panel graph"), h.AriaLabel("Dependencies")], [
      graphToolbar(model, tree?.nodes.length ?? layout.nodes.length, (tree?.edges ?? layout.edges).some((edge) => edge.followUp), h),
      graphView(model, layout, tree, h),
      ...(preview === undefined ? [] : [
        graphTaskPreview(preview.task, taskStatus(preview.task, preview.waiting), model.tasks, model.graphPreview?.pinned === true, h),
      ]),
    ]),
  ])
}

const pages = {
  ideas: {
    label: "Ideas",
    icon: "M9 18h6m-5 3h4m-5-5c0-2-3-3-3-7a6 6 0 1 1 12 0c0 4-3 5-3 7M2 8h1m18 0h1",
  },
  new: { label: "New", icon: "M12 5v14M5 12h14" },
  tasks: {
    label: "Tasks",
    icon: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM3 8h18m-9 0v12m-5-8h1m-1 4h1m8-4h1",
  },
  graph: {
    label: "Graph",
    icon: "M12 9v4m-7 3v-3h14v3M12 3a3 3 0 1 0 0 6 3 3 0 1 0 0-6ZM5 16a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5Zm14 0a2.5 2.5 0 1 0 0 5 2.5 2.5 0 1 0 0-5Z",
  },
  improve: {
    label: "Improve",
    icon: "M9 6q0 6 6 6-6 0-6 6 0-6-6-6 6 0 6-6Zm10-3q0 3 3 3-3 0-3 3 0-3-3-3 3 0 3-3Zm-1 13q0 2.5 2.5 2.5-2.5 0-2.5 2.5 0-2.5-2.5-2.5 2.5 0 2.5-2.5Z",
  },
  settings: {
    label: "Settings",
    icon: "M10.5 2h3l.6 2.5 1.8.8L18.2 4l2.1 2.1-1.3 2.3.7 1.8 2.3.3v3l-2.3.3-.7 1.8 1.3 2.3-2.1 2.1-2.3-1.3-1.8.8-.6 2.5h-3l-.6-2.5-1.8-.8L5.8 20l-2.1-2.1L5 15.6l-.7-1.8L2 13.5v-3l2.3-.3L5 8.4 3.7 6.1 5.8 4l2.3 1.3 1.8-.8L10.5 2ZM12 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6Z",
  },
} as const

const navSectionStarts = new Set<Model["page"]>(["new", "improve", "settings"])

const pageView = (model: Model, h: HtmlBuilder<Message>): Html => {
  switch (model.page) {
    case "graph": return taskGraphView(model, h)
    case "new": return newThreadView(model, h)
    case "ideas": return ideasView(model, h)
    case "tasks": return tasksView(model, model.draft === null ? null : taskEditor(model, model.draft, h), h)
    case "improve": return improveView(model, h)
    case "settings": return settingsView(model, h)
  }
}

const themeToggle = (model: Model, h: HtmlBuilder<Message>): Html => {
  const scheme = activeTheme(model)
  const label = scheme === "dark" ? "Switch to light mode" : "Switch to dark mode"
  const trigger = h.button([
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
      h.path([h.D(scheme === "dark"
        ? "M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM12 2v2m0 16v2M2 12h2m16 0h2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42m0-14.14-1.42 1.42m-11.3 11.3-1.42 1.42"
        : "M20.9 13.35A9 9 0 0 1 10.65 3.1 9 9 0 1 0 20.9 13.35Z")]),
    ]),
  ])
  return hoverDropdown({
    id: "theme-options", label: "Theme options", className: "app__theme-menu", trigger,
    content: [
      toggleSwitch({ label: "Auto", checked: model.theme.mode === "auto", onClick: Message.ToggledAutoTheme() }, h),
      h.p([h.Class("app__theme-hint")], ["Follow system appearance"]),
    ],
  }, h)
}

export const view = (model: Model, h: HtmlBuilder<Message>): Document => {
  const scheme = activeTheme(model)
  const settings = model.settings.data
  const openedTitle = model.page === "tasks" ? model.tasks.find(({ id }) => id === model.thread?.taskId)?.title
    : model.page === "improve" ? model.improve.tasks.find(({ id }) => id === model.improve.selected?.taskId)?.title
      : model.page === "ideas" ? model.ideas.data?.ideas.find(({ id }) => id === model.ideas.selected)?.title : undefined
  return {
    title: `${openedTitle ?? pages[model.page].label} · Svipper`,
    body: h.div([
      h.Class([
        "app",
        scheme === "light" ? "app--light" : "",
        model.page === "graph" || model.page === "tasks" || model.page === "improve" || model.page === "ideas" ? `app--${model.page}` : "",
        model.pageEntrance === "initial" ? "" : `app--from-${model.pageEntrance}`,
      ].filter(Boolean).join(" ")),
      h.DataAttribute("theme", model.theme.themes[scheme]),
    ], [
      h.header([h.Class("app__header")], [
        h.div([h.Class("app__header-inner")], [
          h.div([h.Class("app__identity")], [
            h.span([h.Class("app__brand")], ["Svipper"]),
            modes.agents ? providerUsageView(model, "header", settings?.defaults.model ?? settings?.catalog.defaultModel ?? null, h) : null,
          ]),
          h.div([h.Class("app__header-controls")], [
            h.nav([h.Class("app__nav"), h.AriaLabel("Svipper views"), h.OnMount(TrackTabIndicator())], Page.literals.filter(pageEnabled).flatMap((page) => [
              ...(navSectionStarts.has(page) ? [h.span([
                h.Key(`separator-${page}`), h.Class("app__nav-separator"), h.AriaHidden(true),
              ], [])] : []),
              h.button([
                h.Key(page),
                h.Class("app__tab"),
                h.Type("button"),
                h.AriaLabel(pages[page].label),
                h.AriaPressed(String(model.page === page)),
                h.OnClick(Message.SelectedPage({ page })),
              ], [
                h.svg([
                  h.Class("app__tab-icon"),
                  h.AriaHidden(true),
                  h.Xmlns("http://www.w3.org/2000/svg"),
                  h.ViewBox("0 0 24 24"),
                ], [h.path([h.D(pages[page].icon)])]),
                h.span([h.Class("app__tab-label")], [pages[page].label]),
              ]),
            ])),
            helpButton("page-help", pages[model.page].label, h),
            helpPanel("page-help", pageHelp(model), h),
            themeToggle(model, h),
          ]),
        ]),
      ]),
      ...(model.navigation.error === null ? [] : [
        h.p([h.Class("workspace__error app__route-error"), h.Role("alert")], [model.navigation.error]),
      ]),
      pageView(model, h),
    ]),
  }
}
