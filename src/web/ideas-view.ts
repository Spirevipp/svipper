import type { Html, HtmlBuilder } from "foldkit/html"

import { IdeaClosedStatus, IdeaDescriptionLimit, IdeaOpenStatus, IdeaOutcomeLimit, ideaNumber, isClosedIdea, type Idea, type IdeaStatus } from "../ideas-contract"
import { currentIdea } from "./ideas"
import { Message, type IdeaEditor, type Model } from "./model"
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

const ideaGroup = (h: HtmlBuilder<Message>, label: string, rows: readonly Idea[], selected: number | null, disabled: boolean) =>
  h.section([h.Class("ideas__group"), h.AriaLabel(label)], [
    h.h2([h.Class("ideas__group-title")], [label, h.span([h.Class("ideas__count")], [String(rows.length)])]),
    ...(rows.length === 0 ? [h.p([h.Class("ideas__empty")], [label === "Open" ? "No open Ideas." : "No closed Ideas."])] : [
      h.ul([h.Class("ideas__rows")], rows.map((idea) => h.li([h.Key(String(idea.id))], [
        h.button([
          h.Type("button"), h.Class("ideas__row"), h.AriaPressed(String(idea.id === selected)),
          h.Disabled(disabled), h.OnClick(Message.SelectedIdea({ id: idea.id })),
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
        h.div([h.Class("ideas__file")], [
          h.span([h.Class("ideas__number")], [ideaLabel(idea.id)]), h.code([], [idea.file]),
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
      ...(closed ? [button(h, "Create revision", Message.RevisedIdea(), loading, true)] : [
        button(h, "Edit", Message.EditedIdea(), loading),
        button(h, "Close Idea", Message.ClosedIdea(), loading),
      ]),
      button(h, "Create Task", Message.StartedIdeaTask(), loading, !closed),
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
    h.label([h.Class("task-field")], [
      h.span([], [label]),
      h.textarea([
        h.Class("task-field__control task-field__control--multiline"), h.Value(draft[field]), h.Rows(rows),
        h.Disabled(busy), h.Maxlength(maxLength), h.OnInput((text) => Message.ChangedIdeaField({ field, text })),
      ]),
    ])
  return h.form([h.Key(`${action}-${original?.id ?? "new"}`), h.Class("panel ideas__detail"), h.OnSubmit(Message.SubmittedIdea())], [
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
        textarea("Description (Markdown)", "description", IdeaDescriptionLimit, 8),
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

export const ideasView = (model: Model, h: HtmlBuilder<Message>): Html => {
  const { ideas } = model
  const projects = model.projects.data?.projects ?? []
  const rows = ideas.data?.ideas ?? []
  const selected = currentIdea(ideas)
  const query = ideas.query.trim().toLowerCase()
  const shown = rows.filter((item) => query === "" || [ideaLabel(item.id), item.title, item.description, statuses[item.status].label,
    item.assignee ?? "", item.createdBy, item.closedBy ?? "", item.outcome].some((text) => text.toLowerCase().includes(query)))
  const hasDetail = selected !== undefined || ideas.editor !== null
  return h.main([h.Key("ideas"), h.Class("app__page workspace ideas"), h.AriaLabel("Ideas")], [
    h.div([h.Class("ideas__toolbar")], [
      h.h1([h.Class("workspace__title")], ["Ideas"]),
      h.div([h.Class("ideas__tools")], [
        ...(projects.length === 0 ? [] : [searchSelect({
          id: "ideas-project", label: "Ideas project", value: ideas.projectName ?? "", className: "ideas__project-select",
          disabled: ideas.editor !== null || ideas.saving,
          options: projects.map(({ name, directory, available }) => ({ value: name, label: available ? name : `${name} (unavailable)`, keywords: directory })),
          onChange: (name) => Message.SelectedIdeasProject({ name }),
        }, h)]),
        button(h, "Refresh", Message.RefreshIdeas(), ideas.loading || ideas.saving || model.projects.loading),
        button(h, "New Idea", Message.StartedIdea(), ideas.data === null || ideas.editor !== null || ideas.loading || ideas.saving, true),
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
      ...(hasDetail && ideas.editor === null ? [h.div([h.Class("ideas__back")], [
        button(h, "Back to Ideas", Message.ClearedIdeaSelection()),
      ])] : []),
      h.div([h.Class(`ideas__board${hasDetail ? " ideas__board--detail" : ""}`)], [
        h.div([h.Class("panel ideas__list")], [
          h.input([
            h.Class("task-field__control"), h.Type("search"), h.AriaLabel("Search Ideas"),
            h.Placeholder("Search Ideas"), h.Value(ideas.query), h.OnInput((query) => Message.ChangedIdeaSearch({ query })),
          ]),
          ideaGroup(h, "Open", shown.filter(({ status }) => !isClosedIdea(status)), ideas.selected, ideas.editor !== null),
          ideaGroup(h, "Closed", shown.filter(({ status }) => isClosedIdea(status)), ideas.selected, ideas.editor !== null),
        ]),
        ...(ideas.editor !== null ? [ideaForm(h, ideas.editor, ideas.saving, ideas.loading)]
          : selected === undefined ? [] : [ideaDetail(h, selected, rows, ideas.loading)]),
      ]),
    ]),
  ])
}
