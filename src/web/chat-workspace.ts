import type { Html, HtmlBuilder } from "foldkit/html"

export const chatSections = [
  { id: "waiting", label: "Waiting on User" },
  { id: "active", label: "Active / working" },
  { id: "paused", label: "Not started / paused" },
  { id: "blocked", label: "Blocked" },
  { id: "complete", label: "Complete" },
] as const

type Workspace<M> = {
  readonly id: string
  readonly embedded?: boolean
  readonly title: string
  readonly listLabel: string
  readonly groups: readonly Html[]
  readonly intake?: Html
  readonly query: string
  readonly searchLabel: string
  readonly onSearch: (query: string) => M
  readonly conversation?: readonly Html[]
  readonly listOpen?: boolean
  readonly slide?: boolean
  readonly expanding?: boolean
  readonly withDetails?: boolean
  readonly onToggleList: M
}

export const chatWorkspace = <M>(workspace: Workspace<M>, h: HtmlBuilder<M>): Html => {
  const open = workspace.conversation !== undefined
  const layout = open ? workspace.listOpen ? " tasks--open tasks--list-open" : " tasks--open" : ""
  const container = workspace.embedded ? h.section : h.main
  return container([
    h.Key(workspace.id), h.Class(`app__page workspace tasks${layout}${workspace.expanding ? " tasks--expanding" : ""}`),
    h.AriaLabel(workspace.title),
  ], [
    h.section([h.Class("tasks__sidebar"), h.Id(`${workspace.id}-list`), h.AriaLabel(workspace.listLabel)], [
      ...(workspace.intake === undefined ? [] : [h.div([h.Key("intake"), h.Class("tasks__sidebar-intake")], [workspace.intake])]),
      h.div([h.Class("tasks__sidebar-controls")], [
        h.input([
          h.Class("task-field__control tasks__search"), h.Type("search"), h.AriaLabel(workspace.searchLabel),
          h.Placeholder(workspace.searchLabel), h.Value(workspace.query), h.OnInput(workspace.onSearch),
        ]),
        ...(open ? [h.button([
          h.Class("button button--compact tasks__close-list"), h.Type("button"), h.AriaLabel(`Close ${workspace.listLabel.toLowerCase()}`),
          h.OnClick(workspace.onToggleList, { focusSelector: ".tasks__toggle-list" }),
        ], ["×"])] : []),
      ]),
      h.div([h.Key("chat-groups"), h.Class("tasks__groups"), h.Tabindex(0)], [
        h.div([h.Class("tasks__groups-content")], workspace.groups),
      ]),
    ]),
    ...(workspace.conversation === undefined ? [] : [h.div([
      h.Class(`tasks__conversation${workspace.withDetails ? " tasks__conversation--with-details" : ""}${workspace.slide ? " tasks__conversation--slide-in" : ""}`),
    ], [h.div([h.Class("tasks__conversation-content")], workspace.conversation)])]),
  ])
}

export const chatGroup = <M>(
  id: string, label: string, rows: readonly Html[], countLabel: string, h: HtmlBuilder<M>,
) => h.section([
  h.Key(id), h.Class(`panel tasks__group${rows.length === 0 ? " tasks__group--empty" : ""}`), h.AriaLabelledBy(id),
], [
  h.div([h.Class("panel__heading tasks__heading")], [
    h.h2([h.Id(id), h.Class("panel__title")], [label]),
    h.span([h.Class("tasks__count")], [`${rows.length} ${countLabel}${rows.length === 1 ? "" : "s"}`]),
  ]),
  ...(rows.length === 0 ? [] : [h.ul([h.Class("tasks__list"), h.Role("list")], rows)]),
])

type ChatOverview<M> = {
  readonly id: string
  readonly title: string
  readonly activeLabel: string
  readonly chats: readonly { readonly id: string; readonly label: string; readonly active: boolean; readonly onOpen: M }[]
  readonly active: boolean
  readonly expanded: boolean
  readonly status: Html
  readonly onToggle: M
  readonly onOpen: M
}

export const chatOverview = <M>(row: ChatOverview<M>, h: HtmlBuilder<M>): Html => {
  const subChatsId = `task-chats-${row.id}`
  return h.li([h.Key(row.id), h.Class("tasks__task")], [
    h.div([h.Class("tasks__task-row")], [
      h.button([
        h.Class("button button--compact tasks__expander"), h.Type("button"),
        h.AriaLabel(`Chats for ${row.title}`), h.AriaExpanded(row.expanded), h.Disabled(row.chats.length === 0),
        ...(row.expanded ? [h.AriaControls(subChatsId)] : []), h.OnClick(row.onToggle),
      ], [h.span([h.Class("tasks__expander-icon"), h.AriaHidden(true)], ["›"])]),
      h.button([
        h.Class("tasks__task-button tasks__task-button--overview"), h.Type("button"), h.Title(row.title),
        ...(row.active ? [h.AriaCurrent("true")] : []), h.OnClick(row.onOpen),
      ], [
        h.span([h.Class("tasks__task-title")], [row.title]),
        h.span([h.Class("tasks__last-chat"), h.Title(row.activeLabel)], [row.activeLabel]),
        row.status,
      ]),
    ]),
    ...(row.expanded ? [h.ul([h.Id(subChatsId), h.Class("tasks__sub-chats"), h.Role("list"), h.AriaLabel(`Chats for ${row.title}`)],
      row.chats.map((chat) => h.li([h.Key(chat.id)], [
        h.button([
          h.Class("tasks__task-button tasks__task-button--sub-chat"), h.Type("button"), h.Title(chat.label),
          ...(chat.active ? [h.AriaCurrent("true")] : []), h.OnClick(chat.onOpen),
        ], [h.span([h.Class("tasks__task-title")], [chat.label])]),
      ])),
    )] : []),
  ])
}

export const chatListFilter = (query: string) => {
  const terms = query.trim().toLowerCase().split(/\s+/u).filter(Boolean)
  return (fields: readonly string[]) => {
    const text = fields.join(" ").toLowerCase()
    return terms.every((term) => text.includes(term))
  }
}
