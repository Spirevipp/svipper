import { Effect } from "effect"
import { Mount } from "foldkit"
import type { Html, HtmlBuilder } from "foldkit/html"

import { ThreadRelation, ThreadTextLimit, type Task, type TaskChat } from "../api"
import { chatModelAvailable, chatModelPicker } from "./chat-model-picker"
import { Message, type Model } from "./model"
import { taskStatusTag } from "./status-tag"
import { taskStatus, unmetPrerequisites } from "./task-status"

const relationLabels = {
  follow_up: "Independent follow-up",
  prerequisite: "Blocks the source task until complete",
  dependent: "Waits for the source task to complete",
}

export const chatLabel = (chat: TaskChat, index: number) => chat.title ?? `Chat ${index + 1}`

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
          const observer = new MutationObserver(() => {
            if (atBottom) element.scrollTop = 0
          })
          observer.observe(content, { childList: true, subtree: true })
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

export const newThreadView = (model: Model, h: HtmlBuilder<Message>): Html => {
  const { text, source, saving, error } = model.newThread
  const sourceTask = source === null ? undefined : model.tasks.find(({ id }) => id === source.id)
  return h.main([h.Key("new"), h.Class("app__page workspace workspace--new"), h.AriaLabel(source === null ? "New chat" : "New follow-up")], [
    h.form([h.Class("new-thread"), h.OnSubmit(Message.SubmittedNewThread())], [
      ...(source === null ? [] : [
        h.div([h.Class("new-thread__source")], [
          h.p([h.Class("new-thread__source-title")], [h.strong([], ["Follow-up to "]), sourceTask?.title ?? "Unavailable task"]),
          h.button([
            h.Class("button button--compact"), h.Type("button"), h.Disabled(saving),
            h.OnClick(Message.ClearedThreadSource()),
          ], ["Unlink source"]),
        ]),
        h.label([h.Class("task-field")], [
          h.span([], ["Relationship"]),
          h.select([
            h.Class("task-field__control dropdown"), h.Value(source.relation), h.Disabled(saving),
            h.OnChange((value) => Message.ChangedThreadRelation({
              relation: ThreadRelation.literals.find((relation) => relation === value) ?? source.relation,
            })),
          ], ThreadRelation.literals.map((relation) =>
            h.option([h.Value(relation), h.Selected(source.relation === relation)], [relationLabels[relation]]))),
        ]),
      ]),
      h.textarea([
        h.Class("task-field__control task-field__control--multiline"), h.AriaLabel("Prompt"),
        h.Placeholder("What would you like to do?"), h.Rows(7), h.Maxlength(ThreadTextLimit), h.Required(true),
        h.Value(text), h.Disabled(saving), h.OnInput((value) => Message.ChangedThreadPrompt({ text: value })),
      ]),
      ...(error === null ? [] : [h.p([h.Class("workspace__error"), h.Role("alert")], [error])]),
      h.div([h.Class("new-thread__actions")], [
        chatModelPicker(model.settings, model.newThread.model, saving, (key) => Message.ChangedNewThreadModel({ key }), h),
        h.button([
          h.Class("button button--primary"), h.Type("submit"),
          h.Disabled(saving || model.loadState === "loading" || model.settings.busy || text.trim() === ""
            || !chatModelAvailable(model.settings, model.newThread.model)),
        ], [saving ? "Creating…" : source === null ? "Start chat" : "Create follow-up"]),
      ]),
    ]),
  ])
}

const relatedTasks = (label: string, tasks: readonly Task[], h: HtmlBuilder<Message>) =>
  h.div([h.Class("thread__relation")], [
    h.strong([], [label]),
    h.ul([h.Class("thread__related-list"), h.Role("list")], tasks.map(({ id, title }) => h.li([h.Key(id)], [
      h.button([
        h.Class("thread__link"), h.Type("button"), h.OnClick(Message.SelectedTask({ id })),
      ], [title]),
    ]))),
  ])

export const threadView = (model: Model, thread: NonNullable<Model["thread"]>, h: HtmlBuilder<Message>): Html => {
  const task = model.tasks.find(({ id }) => id === thread.taskId)
  const busy = model.taskAction !== "idle" || thread.sending || thread.creatingChat || thread.savingModel
  const navigation = h.nav([h.Class("thread__actions thread__actions--navigation"), h.AriaLabel("Chat navigation")], [
    h.button([
      h.Class("button button--compact"), h.Type("button"),
      h.Disabled(busy), h.OnClick(Message.ClosedThread()),
    ], ["Back"]),
    h.button([
      h.Class("button button--compact chats__toggle-list"), h.Type("button"),
      h.AriaExpanded(thread.listOpen), h.AriaControls("chats-list"),
      h.OnClick(Message.ToggledChatList()),
    ], ["Chats"]),
    h.button([
      h.Class("button button--compact"), h.Type("button"),
      h.Disabled(busy || task === undefined), h.OnClick(Message.ViewedThreadGraph()),
    ], ["View Graph"]),
  ])
  if (task === undefined) return h.section([h.Class("panel thread"), h.AriaLabel("Chat")], [
    h.header([h.Class("thread__header")], [navigation]),
    h.p([h.Class("thread__empty"), h.Role("status")], ["This task is no longer available."]),
  ])

  const byId = new Map(model.tasks.map((entry) => [entry.id, entry]))
  const waiting = new Set(task.status === "done" ? [] : unmetPrerequisites(task, byId))
  const status = taskStatus(task, waiting.size > 0)
  const source = task.sourceTaskId === null ? undefined : byId.get(task.sourceTaskId)
  const followUps = model.tasks.filter(({ id, sourceTaskId }) => sourceTaskId === task.id && !waiting.has(id))
  const blocking = model.tasks.filter(({ id }) => waiting.has(id) && id !== source?.id)
  const turnActive = thread.turnState === "queued" || thread.turnState === "running"
  const canSend = status !== "blocked" && status !== "done" && thread.loadState === "ready" && !turnActive
    && !model.settings.busy && chatModelAvailable(model.settings, thread.model)
  const canPause = status === "in_progress" || status === "waiting_on_input"
  const error = thread.error ?? (model.draft === null ? model.error : null)
  const chatLabels = new Map(thread.chats.map((chat, index) => [chat.id, chatLabel(chat, index)]))
  const chatOptions = [...chatLabels]
  const { context } = thread
  const hasContext = context !== null && (context.description.trim() !== "" || context.summaries.length > 0)
  const turnHint = thread.turnState === "queued" ? status === "blocked" ? "Queued until prerequisites are complete." : "Queued for OpenCode…"
    : thread.turnState === "running" ? "OpenCode is working…"
    : thread.turnState === "model_unavailable" ? "That model was unavailable. Choose an available model and send the message again."
    : thread.turnState === "failed" ? "OpenCode couldn’t finish the last message. Check the connection in Settings and send a message to continue."
    : thread.turnState === "interrupted" ? "The last turn stopped. Send a message to continue this session." : ""
  return h.section([h.Key(task.id), h.Class("panel thread"), h.AriaLabelledBy("thread-title")], [
    h.header([h.Class("thread__header")], [
      h.div([h.Class("thread__toolbar")], [
        navigation,
        h.div([h.Class("thread__actions")], [
          h.button([
            h.Class("button button--compact"), h.Type("button"), h.Disabled(busy || model.draft !== null),
            h.OnClick(Message.ClickedThreadDetails({ id: task.id })),
          ], ["Task details"]),
          h.button([
            h.Class("button button--compact"), h.Type("button"), h.Disabled(busy),
            h.OnClick(Message.StartedFollowUp({ id: task.id })),
          ], ["New follow-up"]),
        ]),
      ]),
      h.h1([h.Class("thread__title"), h.Id("thread-title")], [task.title]),
      h.div([h.Class("thread__toolbar")], [
        taskStatusTag(status, h, true),
        h.div([h.Class("thread__actions")], [
          ...(canPause ? [h.button([
            h.Class("button button--compact"), h.Type("button"),
            h.Disabled(busy || model.dirty || model.loadState === "loading"),
            h.OnClick(Message.SubmittedThreadStatus({ status: "pending" })),
          ], ["Pause"])] : []),
          h.button([
            h.Class("button button--compact"), h.Type("button"),
            h.Disabled(busy || model.dirty || model.loadState === "loading" || waiting.size > 0),
            h.OnClick(Message.SubmittedThreadStatus({ status: status === "done" ? "pending" : "done" })),
          ], [status === "done" ? "Reopen" : "Mark complete"]),
        ]),
      ]),
      ...(source !== undefined || blocking.length > 0 || followUps.length > 0 ? [
        h.div([h.Class("thread__relations"), h.Inert(busy)], [
          h.div([h.Class("thread__relations-content")], [
            ...(source === undefined ? [] : [relatedTasks(waiting.has(source.id) ? "Waiting for source" : "Source", [source], h)]),
            ...(blocking.length === 0 ? [] : [relatedTasks("Waiting for", blocking, h)]),
            ...(followUps.length === 0 ? [] : [relatedTasks("Follow-ups", followUps, h)]),
          ]),
        ]),
      ] : []),
      h.div([h.Class("thread__chat-controls")], [
        h.button([
          h.Class("button button--compact thread__new-chat"), h.Type("button"),
          h.Disabled(busy || thread.loadState !== "ready"),
          h.OnClick(Message.ClickedNewTaskChat()),
        ], [thread.creatingChat ? "Opening…" : "New chat"]),
        ...(chatOptions.length > 1 ? [h.div([h.Class("button button--compact thread__chat-menu")], [
          h.span([h.Class("thread__chat-menu-fallback"), h.AriaHidden(true)], ["▾"]),
          h.select([
            h.Class("dropdown dropdown--icon thread__chat-menu-select"), h.AriaLabel("Task chats"),
            h.Value(thread.chatId ?? ""), h.Disabled(busy),
            h.OnChange((id) => Message.SelectedTaskChat({ id })),
          ], [
            h.button([h.Class("dropdown__icon-trigger"), h.Type("button")], [
              h.span([h.Class("dropdown__chevron"), h.AriaHidden(true)], []),
            ]),
            ...chatOptions.map(([id, label]) => h.option([
              h.Key(id), h.Value(id), h.Selected(id === thread.chatId),
            ], [label])),
          ]),
        ])] : []),
        h.div([
          h.Class("thread__chat-strip"), h.Role("group"), h.AriaLabel("Chat titles"),
        ], [
          h.div([h.Class("thread__chat-titles")], chatOptions.map(([id, label]) => h.button([
              h.Key(id), h.Class("button button--compact thread__chat-title"), h.Type("button"), h.Disabled(busy),
              ...(id === thread.chatId ? [h.AriaCurrent("true")] : []),
              h.OnClick(Message.SelectedTaskChat({ id })),
            ], [label]),
          )),
        ]),
        ...(hasContext ? [
          h.details([h.Key(thread.chatId ?? "context"), h.Class("thread__context")], [
            h.summary([h.Class("thread__context-toggle")], ["Chat context"]),
            h.div([h.Class("thread__context-scroll")], [
              h.dl([h.Class("thread__context-content")], [
                ...(context.description.trim() === "" ? [] : [
                  h.dt([], ["Task description"]), h.dd([], [context.description]),
                ]),
                ...context.summaries.flatMap(({ chatId, summary }) => [
                  h.dt([h.Key(`${chatId}-title`)], [`${chatLabels.get(chatId) ?? "Earlier chat"} summary`]),
                  h.dd([h.Key(chatId)], [summary]),
                ]),
              ]),
            ]),
          ]),
        ] : []),
      ]),
    ]),
    h.div([
      h.Key(thread.chatId ?? "history"), h.Class("thread__history"),
      h.Role("region"), h.AriaLabel("Messages"), h.Tabindex(0),
      h.OnMount(FollowNewMessages()),
    ], [
      h.div([h.Class("thread__history-content")], [
        ...(thread.loadState === "ready" && thread.messages.length > 0 ? [
          h.ol([h.Class("thread__messages"), h.Role("list"), h.AriaLive("polite")],
            thread.messages.map((message) => h.li([
              h.Key(String(message.id)), h.Class(`thread__message thread__message--${message.role}`),
            ], [
              h.strong([h.Class("thread__sender")], [message.role === "user" ? "You" : "Agent"]),
              h.p([h.Class("thread__text")], [message.text]),
            ]))),
        ] : [
          h.div([h.Class("thread__empty")], [
            h.p([h.Role(thread.loadState === "failed" ? "alert" : "status")], [
              thread.loadState === "loading" ? "Loading messages…"
                : thread.loadState === "failed" ? "Could not load messages." : "No messages yet.",
            ]),
            ...(thread.loadState === "failed" ? [h.button([
              h.Class("button button--compact"), h.Type("button"), h.OnClick(Message.RetryTaskChat()),
            ], ["Retry"])] : []),
          ]),
        ]),
      ]),
    ]),
    h.form([h.Class("thread__composer"), h.OnSubmit(Message.SubmittedThreadReply())], [
      ...(error === null ? [] : [h.p([h.Class("workspace__error"), h.Role("alert")], [error])]),
      h.textarea([
        h.Class("task-field__control thread__reply"), h.AriaLabel("Message"), h.Rows(3), h.Maxlength(ThreadTextLimit),
        h.Placeholder(status === "done" ? "Reopen this task to send a message."
          : status === "blocked" ? "This task is blocked." : "Write a message…"),
        h.Value(thread.reply), h.Disabled(status === "blocked" || status === "done" || thread.loadState !== "ready" || busy), h.Required(true),
        h.OnInput((text) => Message.ChangedThreadReply({ text })),
      ]),
      ...(turnHint === "" ? [] : [h.p([h.Class("thread__hint"), h.Role("status")], [turnHint])]),
      h.div([h.Class("thread__actions thread__actions--composer")], [
        chatModelPicker(model.settings, thread.model, busy || thread.loadState !== "ready",
          (key) => Message.ChangedTaskChatModel({ key }), h),
        h.button([
          h.Class("button button--primary"), h.Type("submit"),
          h.Disabled(!canSend || busy || model.dirty || thread.reply.trim() === ""),
        ], [thread.sending ? "Sending…" : "Send"]),
      ]),
    ]),
  ])
}
