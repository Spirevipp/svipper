import { Effect } from "effect"
import { Mount } from "foldkit"
import type { Html, HtmlBuilder } from "foldkit/html"

import type { ChatOutput, ChatTranscript } from "../api"
import { Message, type Model } from "./model"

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
  h.button([
    h.Class("button button--compact thread__new-chat"), h.Type("button"),
    h.Disabled(busy || !canCreate), h.OnClick(onCreate),
  ], [creating ? "Opening…" : "New chat"]),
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

export type ChatHistoryMessage = {
  readonly id: string | number
  readonly role: "user" | "assistant"
  readonly text: string
  readonly turnState?: string | null | undefined
  readonly annotation?: string
  readonly actions?: readonly Html[]
  readonly activity?: { readonly turnId: number; readonly running: boolean; readonly answered: boolean }
}

const outputView = (output: ChatOutput, h: HtmlBuilder<Message>): Html => {
  if (output.type === "text") return h.p([h.Key(output.id), h.Class("thread__activity-text")], [output.text])
  if (output.type === "reasoning") return h.div([h.Key(output.id), h.Class("thread__reasoning")], [
    h.strong([h.Class("thread__output-label")], ["Reasoning"]),
    h.p([h.Class("thread__activity-text")], [output.text || "Thinking…"]),
  ])
  const status = { streaming: "Preparing", running: "Running", completed: "", error: "Failed" }[output.status]
  return h.details([h.Key(output.id), h.Class("thread__tool")], [
    h.summary([h.Class("thread__tool-toggle")], [output.name, ...(status === "" ? [] : [` · ${status}`])]),
    h.div([h.Class("thread__tool-body")], [
      ...(output.input === "" ? [] : [
        h.strong([h.Class("thread__output-label")], ["Input"]), h.pre([h.Class("thread__tool-text")], [output.input]),
      ]),
      ...(output.output.length === 0 ? [] : [
        h.strong([h.Class("thread__output-label")], ["Output"]),
        ...output.output.map((text, index) => h.pre([h.Key(String(index)), h.Class("thread__tool-text")], [text])),
      ]),
      ...(output.error === null ? [] : [
        h.strong([h.Class("thread__output-label")], ["Error"]), h.pre([h.Class("thread__tool-text")], [output.error]),
      ]),
    ]),
  ])
}

const activityView = (message: ChatHistoryMessage, turns: ReadonlyMap<number, ChatTranscript>, h: HtmlBuilder<Message>): Html => {
  if (message.role !== "user") return null
  const turn = message.activity ?? (typeof message.id === "number" ? {
    turnId: message.id, running: message.turnState === "running", answered: message.turnState === "answered",
  } : undefined)
  if (turn === undefined) return null
  const attempts = turns.get(turn.turnId) ?? []
  const outputs = attempts.flatMap((attempt) => attempt.outputs.filter((output) => {
    if (output.type === "tool") return true
    if (output.type === "reasoning") return output.text !== "" || turn.running
    return output.text !== "" && !(output.final && turn.answered && attempt === attempts.at(-1))
  }))
  if (outputs.length === 0) return null
  // Use a new details element when the run finishes so it closes even if it was open during the run.
  return h.li([h.Key(`activity-${message.id}`), h.Class("thread__activity"), h.AriaLive("off")], [
    h.details([h.Key(turn.running ? "running" : "finished"), ...(turn.running ? [h.Open(true)] : [])], [
      h.summary([h.Class("thread__activity-toggle")], [turn.running ? "Working…" : "Turn activity"]),
      h.div([h.Class("thread__activity-body")], outputs.map((output) => outputView(output, h))),
    ]),
  ])
}

export const chatHistory = (
  id: string | null, loadState: "loading" | "ready" | "failed", messages: readonly ChatHistoryMessage[],
  transcript: Model["chatTranscript"] | null, retry: Message, h: HtmlBuilder<Message>,
): Html => {
  const turns = Map.groupBy(transcript?.data ?? [], ({ turnId }) => turnId)
  return h.div([
    h.Key(id ?? "history"), h.Class("thread__history"),
    h.Role("region"), h.AriaLabel("Messages"), h.Tabindex(0), h.OnMount(FollowNewMessages()),
  ], [
    h.div([h.Class("thread__history-content")], [
      ...(loadState === "ready" && messages.length > 0 ? [
        h.ol([h.Class("thread__messages"), h.Role("list"), h.AriaLive("polite")], messages.flatMap((message) => [
          h.li([h.Key(String(message.id)), h.Class(`thread__message thread__message--${message.role}`)], [
            h.strong([h.Class("thread__sender")], [message.role === "user" ? "You" : "Agent"]),
            h.p([h.Class("thread__text")], [message.text]),
            ...(message.annotation !== undefined ? [h.small([h.Class("thread__message-state")], [message.annotation])] : []),
            ...(message.turnState === "running" || message.turnState === "interrupted"
              ? [h.small([h.Class("thread__message-state")], [message.turnState === "running" ? "Running" : "Stopped"])] : []),
            ...(message.actions === undefined ? [] : [h.div([h.Class("thread__actions")], message.actions)]),
          ]),
          activityView(message, turns, h),
        ])),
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
