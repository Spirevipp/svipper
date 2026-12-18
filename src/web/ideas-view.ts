import { modes, taskAgents } from "./access"
import { Option } from "effect"
import type { Html, HtmlBuilder } from "foldkit/html"

import { IdeaClosedStatus, IdeaDescriptionLimit, IdeaOpenStatus, IdeaOutcomeLimit, IdeaStatus, ideaNumber, isClosedIdea, type Idea } from "../ideas-contract"
import { TrackPreviewHover } from "./anchored-preview"
import { ideaAnchorId, ideaBackId, ideaOpenId, ideaPreviewId, MountIdeaPreview } from "./idea-preview"
import { canDragIdeas, canDropIdea, currentIdea, orderedKanbanIdeas, sameIdeaTarget } from "./ideas"
import { IdeasPreferences, Message, type IdeaDropTarget, type IdeaEditor, type IdeasState, type Model } from "./model"
import { searchSelect } from "./search-select"
import { statusTag, type StatusTone } from "./status-tag"

const statuses = {
  proposed: { label: "Proposed", tone: "neutral" },
  in_progress: { label: "In Progress", tone: "active" },
  implemented: { label: "Implemented", tone: "complete" },
  rejected: { label: "Rejected", tone: "blocked" },
  superseded: { label: "Superseded", tone: "paused" },
} satisfies Record<IdeaStatus, { label: string; tone: StatusTone }>

const ideaLabel = (id: number) => `#${ideaNumber(id)}`
const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" })
const button = (h: HtmlBuilder<Message>, label: string, message: Message, disabled = false, primary = false) =>
  h.button([
    h.Type("button"), h.Class(primary ? "button button--primary" : "button button--compact"),
    h.Disabled(disabled), h.OnClick(message),
  ], [label])

const ideaStatus = (status: IdeaStatus, h: HtmlBuilder<Message>) => {
  const { label, tone } = statuses[status]
  return statusTag(label, tone, h)
}

const ideaTrigger = (h: HtmlBuilder<Message>, idea: Idea, preview: IdeasState["preview"]) => [
  h.Id(ideaAnchorId(idea.id)), h.DataAttribute("preview-anchor", String(idea.id)), h.AriaHasPopup("dialog"),
  h.AriaExpanded(preview?.id === idea.id),
  ...(preview?.id === idea.id ? [h.AriaControls(ideaPreviewId)] : []),
  h.OnClick(Message.ClickedIdea({ id: idea.id })),
]

const ideaPreview = (h: HtmlBuilder<Message>, idea: Idea, pinned: boolean) => h.section([
  h.Key(`preview-${idea.id}`), h.Id(ideaPreviewId), h.Class("panel anchored-preview"),
  h.Role("dialog"), h.AriaLabelledBy("idea-preview-title"), h.DataAttribute("pinned", String(pinned)),
  h.OnMount(MountIdeaPreview({ id: idea.id })),
], [
  h.div([h.Class("anchored-preview__heading")], [
    h.h2([h.Id("idea-preview-title"), h.Class("anchored-preview__title"), h.Title(idea.title)], [idea.title]),
    h.button([h.Class("button button--compact anchored-preview__close"), h.Type("button"), h.AriaLabel("Close Idea preview")], ["×"]),
  ]),
  h.div([h.Class("anchored-preview__summary"), h.Tabindex(0)], [
    h.div([h.Class("anchored-preview__summary-content")], [
      h.div([h.Class("anchored-preview__meta")], [
        ideaStatus(idea.status, h), h.span([], [idea.assignee ?? "Unassigned"]),
      ]),
      ...(idea.description === "" ? [] : [
        h.div([h.Class("ideas__markdown anchored-preview__description"), h.InnerHTML(idea.descriptionHtml)], []),
      ]),
    ]),
  ]),
  h.div([h.Class("anchored-preview__footer")], [
    h.button([
      h.Id(ideaOpenId), h.Class("button button--primary button--compact"), h.Type("button"),
      h.OnClick(Message.SelectedIdea({ id: idea.id })),
    ], ["Open"]),
  ]),
])

const ideaGroup = (h: HtmlBuilder<Message>, label: string, rows: readonly Idea[], selected: number | null, disabled: boolean) =>
  h.section([h.Class("ideas__group"), h.AriaLabel(label)], [
    h.h2([h.Class("ideas__group-title")], [label, h.span([h.Class("ideas__count")], [String(rows.length)])]),
    ...(rows.length === 0 ? [h.p([h.Class("ideas__empty")], [label === "Open" ? "No open Ideas." : "No closed Ideas."])] : [
      h.ul([h.Class("ideas__rows")], rows.map((idea) => h.li([h.Key(String(idea.id))], [
        h.button([
          h.Id(ideaAnchorId(idea.id)), h.Type("button"), h.Class("ideas__row"), h.Disabled(disabled), h.Title(idea.title),
          ...(selected === idea.id ? [h.AriaCurrent("true")] : []),
          h.OnClick(Message.SelectedIdea({ id: idea.id, fromList: true })),
        ], [
          h.span([h.Class("ideas__number")], [ideaLabel(idea.id)]),
          h.span([h.Class("ideas__row-title")], [
            h.strong([], [idea.title]),
            h.span([h.Class("ideas__assignee")], [idea.assignee ?? "Unassigned"]),
          ]),
          ideaStatus(idea.status, h),
        ]),
      ]))),
    ]),
  ])

const referenceGroup = (h: HtmlBuilder<Message>, label: string, ids: readonly number[], all: readonly Idea[]) =>
  ids.length === 0 ? [] : [h.div([h.Class("ideas__references")], [
    h.strong([], [label]),
    h.ul([h.Class("ideas__reference-list")], ids.map((id) => {
      const idea = all.find((candidate) => candidate.id === id)
      return h.li([h.Key(String(id))], [idea === undefined
        ? h.span([h.Class("ideas__unresolved")], [`${ideaLabel(id)} unavailable`])
        : button(h, `${ideaLabel(id)} ${idea.title}`, Message.SelectedIdea({ id }))])
    })),
  ])]

const ideaDetail = (h: HtmlBuilder<Message>, idea: Idea, all: readonly Idea[], loading: boolean) => {
  const closed = isClosedIdea(idea.status)
  const linked = all.filter((candidate) => candidate.related.includes(idea.id) && !idea.related.includes(candidate.id))
  const revisions = all.filter((candidate) => candidate.revises === idea.id)
  const fact = (label: string, value: string) => h.div([], [h.dt([], [label]), h.dd([], [value])])
  return h.article([h.Class("panel ideas__detail"), h.AriaLabel(idea.title)], [
    h.div([h.Class("ideas__detail-body")], [
      h.div([h.Class("ideas__detail-top")], [
        h.div([h.Class("ideas__detail-start")], [
          h.button([
            h.Id(ideaBackId), h.Class("button button--compact"), h.Type("button"), h.OnClick(Message.ClearedIdeaSelection()),
          ], ["Back"]),
          h.div([h.Class("ideas__file")], [
            h.span([h.Class("ideas__number")], [ideaLabel(idea.id)]), h.code([], [idea.file]),
          ]),
        ]),
        ideaStatus(idea.status, h),
      ]),
      h.h2([h.Class("ideas__title")], [idea.title]),
      h.dl([h.Class("ideas__facts")], [
        fact("Proposed by", idea.createdBy), fact("Assignee", idea.assignee ?? "Unassigned"),
        fact("Created", date.format(new Date(idea.createdAt))), fact("Last modified", date.format(new Date(idea.updatedAt))),
        ...(idea.closedAt === null ? [] : [
          fact("Closed", date.format(new Date(idea.closedAt))), fact("Closed by", idea.closedBy ?? ""),
        ]),
      ]),
      idea.description === "" ? h.p([h.Class("ideas__empty")], ["No description."])
        : h.div([h.Class("ideas__markdown"), h.InnerHTML(idea.descriptionHtml)], []),
      ...(idea.outcome === "" ? [] : [h.section([h.Class("ideas__outcome")], [
        h.h3([], ["Outcome"]),
        h.p([], [/^https?:\/\/[^\s]+$/iu.test(idea.outcome)
          ? h.a([h.Href(idea.outcome), h.Target("_blank"), h.Rel("noopener noreferrer")], [idea.outcome])
          : idea.outcome]),
      ])]),
      ...referenceGroup(h, "Revises", idea.revises === null ? [] : [idea.revises], all),
      ...referenceGroup(h, "Revised by", revisions.map(({ id }) => id), all),
      ...referenceGroup(h, "Related Ideas", idea.related, all),
      ...referenceGroup(h, "Referenced by", linked.map(({ id }) => id), all),
    ]),
    h.div([h.Class("ideas__actions")], [
      ...(modes.ideas !== true ? [] : closed ? [button(h, "Create revision", Message.RevisedIdea(), loading, true)] : [
        button(h, "Edit", Message.EditedIdea(), loading),
        button(h, "Close Idea", Message.ClosedIdea(), loading),
      ]),
      taskAgents() && modes["tasks.new"] ? button(h, "Create Task", Message.StartedIdeaTask(), loading, !closed) : null,
    ]),
  ])
}

const ideaForm = (h: HtmlBuilder<Message>, draft: IdeaEditor, busy: boolean, loading: boolean) => {
  const { action, original } = draft
  const heading = action === "edit" ? `Edit ${ideaLabel(original!.id)}`
    : action === "close" ? `Close ${ideaLabel(original!.id)}`
      : original === null ? "New Idea" : `Revise ${ideaLabel(original.id)}`
  const input = (label: string, field: "title" | "person" | "assignee" | "related", maxLength: number, required = false, placeholder = "") =>
    h.label([h.Class("task-field")], [
      h.span([], [label]),
      h.input([
        h.Class("task-field__control"), h.Type("text"), h.Value(draft[field]), h.Required(required), h.Disabled(busy),
        h.Maxlength(maxLength), h.Placeholder(placeholder),
        h.OnInput((text) => Message.ChangedIdeaField({ field, text })),
      ]),
    ])
  const textarea = (label: string, field: "description" | "outcome", maxLength: number, rows: number) =>
    h.label([h.Class(field === "description" ? "task-field ideas__description" : "task-field")], [
      h.span([], [label]),
      h.textarea([
        h.Class("task-field__control task-field__control--multiline"), h.Value(draft[field]), h.Rows(rows),
        h.Disabled(busy), h.Maxlength(maxLength), h.OnInput((text) => Message.ChangedIdeaField({ field, text })),
      ]),
    ])
  return h.form([
    h.Key(`${action}-${original?.id ?? "new"}`),
    h.Class(action === "close" ? "panel ideas__detail" : "panel ideas__detail ideas__detail--draft"),
    h.OnSubmit(Message.SubmittedIdea()),
  ], [
    h.div([h.Class("ideas__detail-body ideas__detail-body--form")], [
      h.h2([h.Class("ideas__title")], [heading]),
      ...(action === "close" ? [
        h.div([h.Class("task-field")], [
          h.span([], ["Outcome status"]),
          searchSelect({
            id: "idea-close-status", label: "Outcome status", value: draft.closedStatus, disabled: busy,
            options: IdeaClosedStatus.literals.map((value) => ({ value, label: statuses[value].label })),
            onChange: (value) => Message.ChangedIdeaClosedStatus({ status: IdeaClosedStatus.literals.find((entry) => entry === value) ?? draft.closedStatus }),
          }, h),
        ]),
        input("Closed by", "person", 100, true),
        textarea("Outcome note or link", "outcome", IdeaOutcomeLimit, 4),
        h.p([h.Class("ideas__empty")], ["Once closed, this Idea can be revised through a new Idea."]),
      ] : [
        input("Title", "title", 160, true),
        h.div([h.Class("ideas__fields")], [
          ...(action === "create" ? [input("Proposed by", "person", 100, true)] : [h.div([h.Class("task-field")], [
            h.span([], ["Status"]),
            searchSelect({
              id: "idea-open-status", label: "Status", value: draft.openStatus, disabled: busy,
              options: IdeaOpenStatus.literals.map((value) => ({ value, label: statuses[value].label })),
              onChange: (value) => Message.ChangedIdeaOpenStatus({ status: IdeaOpenStatus.literals.find((entry) => entry === value) ?? draft.openStatus }),
            }, h),
          ])]),
          input("Assignee", "assignee", 100),
        ]),
        textarea("Description (Markdown)", "description", IdeaDescriptionLimit, 4),
        input("Related Idea numbers", "related", 1800, false, "#0003, #0012"),
      ]),
    ]),
    h.div([h.Class("ideas__actions")], [
      button(h, "Cancel", Message.CancelledIdeaEdit(), busy),
      h.button([
        h.Class("button button--primary"), h.Type("submit"),
        h.Disabled(busy || loading || (action === "create" || action === "close") && !draft.person.trim()
          || (action !== "close" && !draft.title.trim())),
      ], [busy ? "Saving…" : action === "close" ? "Close Idea" : action === "create" ? "Create Idea" : "Save changes"]),
    ]),
  ])
}

const kanbanBoard = (h: HtmlBuilder<Message>, ideas: IdeasState, shown: readonly Idea[]) => {
  const directory = ideas.data?.project.directory
  const order = directory === undefined ? [] : ideas.preferences.order[directory] ?? []
  const cards = orderedKanbanIdeas(shown, order)
  const enabled = canDragIdeas(ideas)
  const dragging = ideas.data?.ideas.find(({ id }) => id === ideas.draggedId)
  const dropEvents = (target: IdeaDropTarget) => dragging === undefined || target.beforeId === dragging.id || !canDropIdea(dragging, target.status)
    ? [] : [
      h.AllowDrop(), h.OnDragEnter(Message.EnteredIdeaDropTarget({ target })),
      h.OnDragLeave(Message.LeftIdeaDropTarget({ target })), h.OnDrop(Message.DroppedIdea({ target })),
    ]

  return h.div([h.Class("ideas-kanban"), h.OnMount(TrackPreviewHover({ surface: "ideas" })), h.Role("region"), h.AriaLabel("Ideas Kanban board"), h.Tabindex(0)], IdeaStatus.literals.map((status) => {
    const column = cards.filter((idea) => idea.status === status)
    const tail = { status, beforeId: null }
    const { label, tone } = statuses[status]
    const columnId = `ideas-kanban-${status}`
    return h.section([
      h.Key(status), h.Class(`ideas-kanban__column ideas-kanban__column--${tone}${ideas.dropTarget?.status === status ? " ideas-kanban__column--target" : ""}`),
      h.AriaLabelledBy(columnId),
    ], [
      h.div([h.Class("ideas-kanban__heading"), ...dropEvents(tail)], [
        h.h2([h.Id(columnId), h.Class("ideas__group-title")], [
          label, h.span([h.Class("ideas__count")], [String(column.length)]),
        ]),
        ...(modes.ideas === true && status === "proposed" ? [h.button([
          h.Class("button button--compact ideas-kanban__add"), h.Type("button"), h.AriaLabel("Add proposed Idea"),
          h.Title("Add proposed Idea"), h.Disabled(!enabled), h.OnClick(Message.StartedIdea()),
        ], ["+"])] : []),
      ]),
      h.div([h.Class("ideas-kanban__scrollport"), h.Tabindex(0), h.AriaLabel(`${label} cards`)], [
        h.ul([h.Class("ideas-kanban__cards"), h.Role("list")], column.map((idea, position) => {
          const { id, title, assignee } = idea
          const target = { status, beforeId: id }
          return h.li([
            h.Key(String(id)),
            h.Class([
              "ideas-kanban__slot",
              ideas.draggedId === id ? "ideas-kanban__slot--dragging" : "",
              sameIdeaTarget(ideas.dropTarget, target) ? "ideas-kanban__slot--target" : "",
            ].filter(Boolean).join(" ")),
            ...dropEvents(target),
          ], [
            h.button([
              h.Type("button"), h.Class("ideas-kanban__card"), h.Disabled(ideas.editor !== null || ideas.saving),
              h.Draggable(enabled), ...ideaTrigger(h, idea, ideas.preview),
              h.OnDragStart(Message.DraggedIdea({ id })), h.OnDragEnd(Message.EndedIdeaDrag()),
              ...(enabled && column.length > 1 ? [h.AriaKeyshortcuts("Alt+ArrowUp Alt+ArrowDown")] : []),
              h.OnKeyDownPreventDefault((key, modifiers) => {
                if (!enabled || !modifiers.altKey) return Option.none()
                if (key === "ArrowUp" && position > 0) {
                  return Option.some(Message.ReorderedIdea({ id, target: { status, beforeId: column[position - 1]!.id } }))
                }
                if (key === "ArrowDown" && position < column.length - 1) {
                  return Option.some(Message.ReorderedIdea({ id, target: { status, beforeId: column[position + 2]?.id ?? null } }))
                }
                return Option.none()
              }),
            ], [
              h.span([h.Class("ideas__number")], [ideaLabel(id)]),
              h.strong([], [title]),
              h.span([h.Class("ideas__assignee")], [assignee ?? "Unassigned"]),
            ]),
          ])
        })),
        h.div([
          h.Class(`ideas-kanban__tail${sameIdeaTarget(ideas.dropTarget, tail) ? " ideas-kanban__tail--target" : ""}`),
          h.AriaHidden(true), ...dropEvents(tail),
        ], []),
      ]),
    ])
  }))
}

export const ideasView = (model: Model, h: HtmlBuilder<Message>): Html => {
  const { ideas } = model
  const projects = model.projects.data?.projects ?? []
  const rows = ideas.data?.ideas ?? []
  const selected = currentIdea(ideas)
  const query = ideas.query.trim().toLowerCase()
  const shown = rows.filter((item) => query === "" || [ideaLabel(item.id), item.title, item.description, statuses[item.status].label,
    item.assignee ?? "", item.createdBy, item.closedBy ?? "", item.outcome].some((text) => text.toLowerCase().includes(query)))
  const detail = ideas.editor !== null ? ideaForm(h, ideas.editor, ideas.saving, ideas.loading)
    : selected === undefined ? null : ideaDetail(h, selected, rows, ideas.loading)
  const hasDetail = detail !== null
  const kanban = ideas.preferences.view === "kanban"
  const split = !kanban && hasDetail
  const editing = ideas.editor !== null || ideas.saving
  const projectOptions = projects.length === 0 ? [{
    value: "Svipper", label: model.projects.data !== null ? "Svipper" : model.projects.error === null ? "Loading projects…" : "Projects unavailable",
  }] : projects.map(({ name, directory, available }) => ({
    value: name, label: available ? name : `${name} (unavailable)`, keywords: directory,
  }))
  const preview = kanban ? shown.find((item) => item.id === ideas.preview?.id) : undefined
  const detailPane = detail === null ? [] : [
    h.div([h.Key(`detail-${selected?.id ?? "new"}`), h.Class("ideas__full-view")], [detail]),
  ]
  const search = h.input([
    h.Class("task-field__control ideas__search"), h.Type("search"), h.AriaLabel("Search Ideas"),
    h.Placeholder("Search Ideas"), h.Value(ideas.query), h.OnInput((query) => Message.ChangedIdeaSearch({ query })),
  ])
  return h.main([h.Key("ideas"), h.Class(`app__page workspace ideas${kanban ? " ideas--kanban" : split ? " ideas--split" : ""}`), h.AriaLabel("Ideas")], [
    h.div([h.Class("ideas__toolbar")], [
      h.h1([h.Class("workspace__title")], [modes.ideas === "readonly" ? "Ideas · Read-only" : "Ideas"]),
      h.div([h.Class("ideas__tools")], [
        h.div([h.Class("ideas__view-picker"), h.Role("group"), h.AriaLabel("Ideas view")], IdeasPreferences.fields.view.literals.map((view) => h.button([
          h.Key(view), h.Class("button button--compact ideas__view-option"), h.Type("button"),
          h.AriaPressed(String(ideas.preferences.view === view)), h.Disabled(editing), h.OnClick(Message.SelectedIdeasView({ view })),
        ], [view === "list" ? "List" : "Kanban"]))),
        searchSelect({
          id: "ideas-project", label: "Ideas project", value: projects.length === 0 ? "Svipper" : ideas.projectName ?? "", className: "ideas__project-select",
          disabled: editing || projects.length === 0, options: projectOptions,
          onChange: (name) => Message.SelectedIdeasProject({ name }),
        }, h),
        button(h, "Refresh", Message.RefreshIdeas(), editing || ideas.loading || model.projects.loading),
        modes.ideas === true ? button(h, "New Idea", Message.StartedIdea(), editing || ideas.data === null || ideas.loading, true) : null,
      ]),
    ]),
    ...([ideas.error, model.projects.error].filter((message): message is string => message !== null)
      .map((message) => h.p([h.Class("workspace__error"), h.Role("alert"), h.Key(message)], [message]))),
    ...(ideas.data === null ? [h.p([h.Class("ideas__empty"), h.Role("status")], [
      ideas.loading || model.projects.loading ? "Loading Ideas…" : "Ideas are unavailable.",
    ])] : [
      ...(ideas.data.issues.length === 0 ? [] : [
        h.details([h.Class("ideas__issues")], [
          h.summary([], [`${ideas.data.issues.length} Idea file ${ideas.data.issues.length === 1 ? "issue" : "issues"}`]),
          h.ul([], ideas.data.issues.map(({ file, message }) => h.li([h.Key(file)], [h.code([], [file]), " · ", message]))),
        ]),
      ]),
      h.div([
        h.Key("workspace"), h.Class(`ideas__workspace${kanban ? "" : " ideas__workspace--list"}${split ? " ideas__workspace--split" : ""}`),
        h.Hidden(kanban && hasDetail),
      ], [
        h.div([h.Key(kanban ? "kanban-board" : "list-board"), h.Class("ideas__board")], [
          kanban ? h.div([h.Key("kanban"), h.Class("ideas__kanban")], [search, kanbanBoard(h, ideas, shown)])
            : h.section([h.Key("list"), h.Class("panel ideas__list"), h.AriaLabel("Ideas list")], [
              search,
              h.div([h.Class("ideas__list-scrollport"), h.Tabindex(0)], [
                ideaGroup(h, "Open", shown.filter(({ status }) => !isClosedIdea(status)), ideas.selected, ideas.editor !== null),
                ideaGroup(h, "Closed", shown.filter(({ status }) => isClosedIdea(status)), ideas.selected, ideas.editor !== null),
              ]),
            ]),
          ...(!hasDetail && preview !== undefined && ideas.preview !== null ? [ideaPreview(h, preview, ideas.preview.pinned)] : []),
        ]),
        ...(split ? detailPane : []),
      ]),
      ...(kanban ? detailPane : []),
    ]),
  ])
}
