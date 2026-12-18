import { Effect } from "effect"
import { Mount } from "foldkit"
import type { Html, HtmlBuilder } from "foldkit/html"

import { chatMessageList, type ChatHistoryMessage } from "./chat-message-list"
import { Message, type Model } from "./model"

export type { ChatHistoryMessage } from "./chat-message-list"

const FollowNewMessages = Mount.define("FollowNewMessages", {
  messages: [Message.FollowingNewMessages],
  execute: ({ element }) => Effect.gen(function*() {
    if (element instanceof HTMLElement && element.firstElementChild !== null) {
      const content = element.firstElementChild
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const listeners = new AbortController()
          // The reversed flex layout places the newest message at scrollTop 0.
          let atBottom = element.scrollTop >= -1
          element.addEventListener("scroll", () => { atBottom = element.scrollTop >= -1 }, {
            passive: true, signal: listeners.signal,
          })
          const observer = new MutationObserver(() => { if (atBottom) element.scrollTop = 0 })
          observer.observe(content, { childList: true, characterData: true, subtree: true })
          return { observer, listeners }
        }),
        ({ observer, listeners }) => Effect.sync(() => {
          observer.disconnect()
          listeners.abort()
        }),
      )
    }
    return Message.FollowingNewMessages()
  }),
})

type ChatTabs = {
  readonly id: string | null
  readonly options: readonly (readonly [string, string])[]
  readonly busy: boolean
  readonly canCreate: boolean
  readonly creating: boolean
  readonly label: string
  readonly onCreate: Message
  readonly onSelect: (id: string) => Message
}

export const chatTabs = ({ id, options, busy, canCreate, creating, label, onCreate, onSelect }: ChatTabs, h: HtmlBuilder<Message>): Html[] => [
  ...(canCreate ? [h.button([
    h.Class("button button--compact thread__new-chat"), h.Type("button"),
    h.Disabled(busy || !canCreate), h.OnClick(onCreate),
  ], [creating ? "Opening…" : "New chat"])] : []),
  ...(options.length > 1 ? [h.div([h.Class("button button--compact thread__chat-menu")], [
    h.span([h.Class("thread__chat-menu-fallback"), h.AriaHidden(true)], ["▾"]),
    h.select([
      h.Class("dropdown dropdown--icon thread__chat-menu-select"), h.AriaLabel(label),
      h.Value(id ?? ""), h.Disabled(busy), h.OnChange(onSelect),
    ], [
      h.button([h.Class("dropdown__icon-trigger"), h.Type("button")], [
        h.span([h.Class("dropdown__chevron"), h.AriaHidden(true)], []),
      ]),
      ...options.map(([key, title]) => h.option([h.Key(key), h.Value(key), h.Selected(key === id)], [title])),
    ]),
  ])] : []),
  h.div([h.Class("thread__chat-strip"), h.Role("group"), h.AriaLabel("Chat titles")], [
    h.div([h.Class("thread__chat-titles")], options.map(([key, title]) => h.button([
      h.Key(key), h.Class("button button--compact thread__chat-title"), h.Type("button"), h.Disabled(busy),
      ...(key === id ? [h.AriaCurrent("true")] : []), h.OnClick(onSelect(key)),
    ], [title]))),
  ]),
]

export const chatHistory = (
  id: string | null, loadState: "loading" | "ready" | "failed", messages: readonly ChatHistoryMessage[],
  transcript: Model["chatTranscript"] | null, retry: Message, h: HtmlBuilder<Message>,
): Html => {
  return h.div([
    h.Key(id ?? "history"), h.Class("thread__history"),
    h.Role("region"), h.AriaLabel("Messages"), h.Tabindex(0), h.OnMount(FollowNewMessages()),
  ], [
    h.div([h.Class("thread__history-content")], [
      ...(loadState === "ready" && messages.length > 0 ? [
        chatMessageList(messages, transcript?.data ?? [], h),
      ] : [
        h.div([h.Class("thread__empty")], [
          h.p([h.Role(loadState === "failed" ? "alert" : "status")], [
            loadState === "loading" ? "Loading messages…" : loadState === "failed" ? "Could not load messages." : "No messages yet.",
          ]),
          ...(loadState === "failed" ? [h.button([
            h.Class("button button--compact"), h.Type("button"), h.OnClick(retry),
          ], ["Retry"])] : []),
        ]),
      ]),
      ...(transcript?.failed ? [h.div([h.Class("thread__empty")], [
        h.span([], ["Could not load turn activity."]),
        h.button([h.Class("button button--compact"), h.Type("button"), h.OnClick(Message.RefreshChatTranscript({ force: true }))], ["Retry"]),
      ])] : []),
    ]),
  ])
}
