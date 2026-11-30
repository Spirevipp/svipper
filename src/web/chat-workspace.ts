import type { Html, HtmlBuilder } from "foldkit/html"

import type { Message } from "./model"

export const chatSections = [
  { id: "waiting", label: "Waiting on User" },
  { id: "active", label: "Active / working" },
  { id: "paused", label: "Not started / paused" },
  { id: "blocked", label: "Blocked" },
  { id: "complete", label: "Complete" },
] as const

type Workspace = {
  readonly id: "tasks" | "improve"
  readonly title: string
  readonly listLabel: string
  readonly groups: readonly Html[]
  readonly conversation?: readonly Html[]
  readonly listOpen?: boolean
  readonly slide?: boolean
  readonly expanding?: boolean
  readonly withDetails?: boolean
  readonly onToggleList: Message
}

export const chatWorkspace = (workspace: Workspace, h: HtmlBuilder<Message>): Html => {
  const open = workspace.conversation !== undefined
  const layout = open ? workspace.listOpen ? " tasks--open tasks--list-open" : " tasks--open" : ""
  return h.main([
    h.Key(workspace.id), h.Class(`app__page workspace tasks${layout}${workspace.expanding ? " tasks--expanding" : ""}`),
    h.AriaLabel(workspace.title),
  ], [
    h.section([h.Class("tasks__sidebar"), h.Id(`${workspace.id}-list`), h.AriaLabel(workspace.listLabel)], [
      ...(open ? [h.div([h.Class("tasks__sidebar-heading")], [
        h.h2([h.Class("panel__title")], [workspace.title]),
        h.button([
          h.Class("button button--compact tasks__close-list"), h.Type("button"), h.AriaLabel(`Close ${workspace.listLabel.toLowerCase()}`),
          h.OnClick(workspace.onToggleList, { focusSelector: ".tasks__toggle-list" }),
        ], ["×"]),
      ])] : []),
      h.div([h.Key("chat-groups"), h.Class("tasks__groups"), h.Tabindex(0)], [
        h.div([h.Class("tasks__groups-content")], workspace.groups),
      ]),
    ]),
    ...(workspace.conversation === undefined ? [] : [h.div([
      h.Class(`tasks__conversation${workspace.withDetails ? " tasks__conversation--with-details" : ""}${workspace.slide ? " tasks__conversation--slide-in" : ""}`),
    ], [h.div([h.Class("tasks__conversation-content")], workspace.conversation)])]),
  ])
}

export const chatGroup = (
  id: string, label: string, rows: readonly Html[], countLabel: string, h: HtmlBuilder<Message>,
) => h.section([
  h.Key(id), h.Class(`panel tasks__group${rows.length === 0 ? " tasks__group--empty" : ""}`), h.AriaLabelledBy(id),
], [
  h.div([h.Class("panel__heading tasks__heading")], [
    h.h2([h.Id(id), h.Class("panel__title")], [label]),
    h.span([h.Class("tasks__count")], [`${rows.length} ${countLabel}${rows.length === 1 ? "" : "s"}`]),
  ]),
  ...(rows.length === 0 ? [] : [h.ul([h.Class("tasks__list"), h.Role("list")], rows)]),
])

type ChatOverview = {
  readonly id: string
  readonly title: string
  readonly activeLabel: string
  readonly chats: readonly { readonly id: string; readonly label: string; readonly onOpen: Message }[]
  readonly expanded: boolean
  readonly status: Html
  readonly onToggle: Message
  readonly onOpen: Message
}

export const chatOverview = (row: ChatOverview, h: HtmlBuilder<Message>): Html => {
  const subChatsId = `task-chats-${row.id}`
  return h.li([h.Key(row.id), h.Class("tasks__task")], [
    h.div([h.Class("tasks__task-row")], [
      h.button([
        h.Class("button button--compact tasks__expander"), h.Type("button"),
        h.AriaLabel(`Chats for ${row.title}`), h.AriaExpanded(row.expanded), h.Disabled(row.chats.length === 0),
        ...(row.expanded ? [h.AriaControls(subChatsId)] : []), h.OnClick(row.onToggle),
      ], [h.span([h.Class("tasks__expander-icon"), h.AriaHidden(true)], ["›"])]),
      h.button([
        h.Class("tasks__task-button tasks__task-button--overview"), h.Type("button"), h.Title(row.title), h.OnClick(row.onOpen),
      ], [
        h.span([h.Class("tasks__task-title")], [row.title]),
        h.span([h.Class("tasks__last-chat"), h.Title(row.activeLabel)], [row.activeLabel]),
        row.status,
      ]),
    ]),
    ...(row.expanded ? [h.ul([h.Id(subChatsId), h.Class("tasks__sub-chats"), h.Role("list"), h.AriaLabel(`Chats for ${row.title}`)],
      row.chats.map((chat) => h.li([h.Key(chat.id)], [
        h.button([h.Class("tasks__task-button tasks__task-button--sub-chat"), h.Type("button"), h.OnClick(chat.onOpen)], [chat.label]),
      ])),
    )] : []),
  ])
}

export const chatSidebarRow = (id: string, title: string, active: boolean, open: Message, h: HtmlBuilder<Message>) =>
  h.li([h.Key(id), h.Class("tasks__task")], [
    h.button([
      h.Class("tasks__task-button"), h.Type("button"), h.Title(title),
      ...(active ? [h.AriaCurrent("true")] : []), h.OnClick(open),
    ], [
      h.span([h.Class("tasks__task-title")], [title]),
      h.span([h.Class("tasks__task-arrow"), h.AriaHidden(true)], ["›"]),
    ]),
  ])
