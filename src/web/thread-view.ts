import { Effect } from "effect"
import { Mount } from "foldkit"
import type { Html, HtmlBuilder } from "foldkit/html"

import { ChatMode, ThreadRelation, type Task, type TaskChat } from "../api"
import { chatComposer, effectiveComposerModel } from "./chat-composer"
import { chatDeliveryLabels } from "./chat-preferences"
import { chatQueueView } from "./chat-queue-view"
import { chatUsageView } from "./chat-usage-view"
import { Message, type Model } from "./model"
import { canStartInProject, selectedThreadProject } from "./projects"
import { searchSelect } from "./search-select"
import { taskStatusTag } from "./status-tag"
import { taskStatus, unmetPrerequisites } from "./task-status"
import { subscriptionUsageView } from "./subscription-usage-view"
import { toggleSwitch } from "./toggle-switch"

const relationLabels = {
  follow_up: "Independent follow-up",
  prerequisite: "Blocks the source task until complete",
  dependent: "Waits for the source task to complete",
}

export const chatModeLabels: Record<ChatMode, string> = { discussion: "Discussion", build: "Build", worktree: "Build in worktree" }

const executionControls = (
  target: "new" | "chat", mode: ChatMode, override: boolean, locked: boolean, disabled: boolean, h: HtmlBuilder<Message>,
) => h.div([h.Class("chat-execution")], [
  locked ? h.span([h.Class("chat-execution__mode")], [chatModeLabels[mode]]) : h.label([h.Class("task-field")], [
    h.span([], ["Chat mode"]),
    h.select([
      h.Class("task-field__control dropdown"), h.Value(mode), h.Disabled(disabled),
      h.OnChange((value) => Message.SelectedChatMode({ target, mode: ChatMode.literals.find((entry) => entry === value) ?? mode })),
    ], ChatMode.literals.map((entry) => h.option([h.Value(entry), h.Selected(entry === mode)], [chatModeLabels[entry]]))),
  ]),
  ...(mode === "discussion" ? [] : [toggleSwitch({
    label: "Override for this message", checked: override, disabled, onClick: Message.ToggledChatOverride({ target }),
  }, h)]),
  ...(!locked || override ? [h.small([h.Class("chat-execution__hint")], [override
    ? "Allows this build to run alongside other builds. The run limit follows Settings."
    : mode === "discussion" ? "Can inspect project files. File edits and shell commands are disabled."
      : mode === "build" ? "Works in the project folder, one shared build at a time."
        : "Creates a separate Git worktree and branch for this chat."])] : []),
])

export const chatLabel = (chat: TaskChat, index: number, task: Task) =>
  chat.title ?? (chat.id === task.id ? task.title : `Chat ${index + 1}`)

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
  const projects = model.projects.data?.projects ?? []
  const projectName = selectedThreadProject(model)
  const projectOptions = projects.map(({ name, directory, available }) => ({
    value: name, label: available ? name : `${name} (unavailable)`, keywords: directory, disabled: !available,
  }))
  return h.main([h.Key("new"), h.Class("app__page workspace workspace--new"), h.AriaLabel(source === null ? "New chat" : "New follow-up")], [
    chatComposer({
      target: "new", settings: model.settings, selection: model.newThread.model, text, rows: 7, label: "Prompt",
      placeholder: "What would you like to do?", busy: saving, submitDisabled: model.loadState === "loading" || !canStartInProject(model),
      submitLabel: saving ? "Queuing…" : source === null ? "Queue chat" : "Queue follow-up",
      onInput: (text) => Message.ChangedThreadPrompt({ text }), onSubmit: Message.SubmittedNewThread(),
      beforeInput: [
        executionControls("new", model.newThread.mode, model.newThread.override, false, saving, h),
        ...(projects.length === 0 ? [] : [
          h.div([h.Class("task-field")], [
            h.span([], ["Project"]),
            searchSelect({
              id: "new-thread-project", label: "Project", value: projectName ?? "", disabled: saving,
              options: [
                ...(source === null ? [{ value: "", label: "Choose a project", disabled: true }] : [
                  { value: "", label: `Inherit · ${sourceTask?.project?.name ?? "Svipper"}` },
                ]),
                ...projectOptions,
              ],
              onChange: (name) => Message.SelectedThreadProject({ name: name || null }),
            }, h),
          ]),
        ]),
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
      ],
      feedback: [
        ...(model.projects.data === null && model.projects.error !== null ? [
          h.div([h.Class("workspace__error"), h.Role("alert")], [
            h.span([], [model.projects.error]),
            h.button([
              h.Class("button button--compact"), h.Type("button"), h.OnClick(Message.RefreshProjectSettings()),
            ], ["Retry projects"]),
          ]),
        ] : []),
        ...(error === null ? [] : [h.p([h.Class("workspace__error"), h.Role("alert")], [error])]),
      ],
    }, h),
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
  const busy = model.taskAction !== "idle" || thread.sending || thread.creatingChat || thread.savingModel || thread.savingTitle || thread.queueBusy
  const navigation = h.nav([h.Class("thread__actions thread__actions--navigation"), h.AriaLabel("Task navigation")], [
    h.button([
      h.Class("button button--compact"), h.Type("button"),
      h.Disabled(busy), h.OnClick(Message.ClosedThread()),
    ], ["Back"]),
    h.button([
      h.Class("button button--compact tasks__toggle-list"), h.Type("button"),
      h.AriaExpanded(thread.listOpen), h.AriaControls("tasks-list"),
      h.OnClick(Message.ToggledTaskList()),
    ], ["Tasks"]),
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
  const history = thread.messages.filter(({ turnState }) => turnState !== "queued")
  const mode = (thread.modeLocked ? thread.mode : thread.modeChoice ?? thread.mode) ?? "build"
  const inputDisabled = status === "blocked" || status === "done" || thread.loadState !== "ready"
  const canPause = status === "in_progress" || status === "waiting_on_input"
  const error = thread.error ?? (model.draft === null ? model.error : null)
  const chatLabels = new Map(thread.chats.map((chat, index) => [chat.id, chatLabel(chat, index, task)]))
  const chatOptions = [...chatLabels]
  const { context, titleEditor } = thread
  const handoffs = thread.handoffs ?? []
  const hasContext = context !== null && (context.description.trim() !== "" || context.summaries.length > 0 || context.sourceTask !== undefined)
  const titleButton = (target: "task" | "chat", text: string) => h.button([
    h.Class("button button--compact"), h.Type("button"), h.AriaExpanded(titleEditor?.target === target),
    h.Disabled(busy || model.dirty || thread.loadState !== "ready"),
    h.OnClick(Message.OpenedTitleEditor({ target, text })),
  ], [`Rename ${target}`])
  const turnHint = thread.turnState === "queued"
    ? thread.metadataPending ? "Preparing…" : status === "blocked" ? "Queued until the task is unblocked." : "Waiting in the task queue…"
    : thread.turnState === "running" ? "OpenCode is working…"
    : thread.turnState === "model_unavailable" ? "That model or reasoning level was unavailable. Change the selection and send the message again."
    : thread.turnState === "project_unavailable" ? `Restore the project folder at ${task.project?.directory ?? "its saved location"} and send the message again.`
    : thread.turnState === "worktree_unavailable" ? "Could not open this chat’s worktree. Check that the project has a Git commit and that the saved worktree is still available."
    : thread.turnState === "failed" ? "OpenCode couldn’t finish the last message. Check the connection in Settings and send a message to continue."
    : thread.turnState === "interrupted" ? "The last turn stopped. Send a message to continue this session." : ""
  return h.section([h.Key(task.id), h.Class("panel thread"), h.AriaLabelledBy("thread-title")], [
    h.header([h.Class("thread__header")], [
      h.div([h.Class("thread__toolbar")], [
        navigation,
        h.div([h.Class("thread__actions")], [
          titleButton("task", task.title),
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
      ...(task.project == null ? [] : [
        h.p([h.Class("thread__project"), h.Title(task.project.directory)], [`Project · ${task.project.name}`]),
      ]),
      ...(thread.worktreeDirectory == null ? [] : [
        h.p([h.Class("thread__project"), h.Title(thread.worktreeDirectory)], [`Worktree · ${thread.worktreeDirectory}`]),
      ]),
      h.div([h.Class("thread__toolbar")], [
        taskStatusTag(status, h, true),
        ...(thread.metadataPending && !turnActive ? [h.span([h.Class("thread__metadata-status"), h.Role("status")], ["Preparing metadata…"])] : []),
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
        ...(thread.chatId === null ? [] : [titleButton("chat", chatLabels.get(thread.chatId) ?? "")]),
        ...(titleEditor === null ? [] : [
          h.form([h.Class("thread__title-editor"), h.OnSubmit(Message.SubmittedTitleChange({ regenerate: false }))], [
            h.input([
              h.Class("task-field__control"), h.Type("text"), h.AriaLabel(`${titleEditor.target === "task" ? "Task" : "Chat"} title`),
              h.Value(titleEditor.text), h.Maxlength(160), h.Required(true), h.Disabled(thread.savingTitle),
              h.OnInput((text) => Message.ChangedTitleText({ text })),
            ]),
            h.button([h.Class("button button--compact"), h.Type("submit"), h.Disabled(busy)], ["Save title"]),
            h.button([
              h.Class("button button--compact"), h.Type("button"),
              h.Disabled(busy || (titleEditor.target === "chat" && !thread.messages.some(({ role }) => role === "user"))),
              h.OnClick(Message.SubmittedTitleChange({ regenerate: true })),
            ], ["Regenerate title"]),
            h.button([
              h.Class("button button--compact"), h.Type("button"), h.Disabled(busy), h.OnClick(Message.ClosedTitleEditor()),
            ], ["Cancel"]),
          ]),
        ]),
        ...(hasContext ? [
          h.details([h.Key(thread.chatId ?? "context"), h.Class("thread__context")], [
            h.summary([h.Class("thread__context-toggle")], ["Chat context"]),
            h.div([h.Class("thread__context-scroll")], [
              h.dl([h.Class("thread__context-content")], [
                ...(context.description.trim() === "" ? [] : [
                  h.dt([], ["Task description"]), h.dd([], [context.description]),
                ]),
                ...(context.sourceTask === undefined ? [] : [
                  h.dt([], [`Source task · ${context.sourceTask.title}`]),
                  h.dd([], [context.sourceTask.summary?.text || context.sourceTask.description || "No saved summary."]),
                ]),
                ...context.summaries.flatMap(({ chatId, summary }) => [
                  h.dt([h.Key(`${chatId}-title`)], [`${chatLabels.get(chatId) ?? "Earlier chat"} summary`]),
                  h.dd([h.Key(chatId)], [summary]),
                ]),
              ]),
            ]),
          ]),
        ] : []),
        ...(task.summary == null && handoffs.length === 0 ? [] : [
          h.details([h.Class("thread__context")], [
            h.summary([h.Class("thread__context-toggle")], ["Task summary and handoffs"]),
            h.div([h.Class("thread__context-scroll")], [
              h.dl([h.Class("thread__context-content")], [
                ...(task.summary == null ? [] : [h.dt([], ["Task summary"]), h.dd([], [task.summary.text])]),
                ...handoffs.flatMap(({ taskId, title, summary }) => [
                  h.dt([h.Key(`${taskId}-title`)], [`Completed · ${title}`]), h.dd([h.Key(taskId)], [summary.text]),
                ]),
              ]),
            ]),
          ]),
        ]),
      ]),
    ]),
    h.div([
      h.Key(thread.chatId ?? "history"), h.Class("thread__history"),
      h.Role("region"), h.AriaLabel("Messages"), h.Tabindex(0),
      h.OnMount(FollowNewMessages()),
    ], [
      h.div([h.Class("thread__history-content")], [
        ...(thread.loadState === "ready" && history.length > 0 ? [
          h.ol([h.Class("thread__messages"), h.Role("list"), h.AriaLive("polite")],
            history.map((message) => h.li([
              h.Key(String(message.id)), h.Class(`thread__message thread__message--${message.role}`),
            ], [
              h.strong([h.Class("thread__sender")], [message.role === "user" ? "You" : "Agent"]),
              h.p([h.Class("thread__text")], [message.text]),
              ...(message.turnState === "running" || message.turnState === "interrupted"
                ? [h.small([h.Class("thread__message-state")], [message.turnState === "running" ? "Running" : "Stopped"])] : []),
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
    chatComposer({
      target: "chat", settings: model.settings, selection: thread.model, text: thread.reply, rows: 3, label: "Message",
      placeholder: status === "done" ? "Reopen this task to send a message."
        : status === "blocked" ? "This task is blocked." : "Write a message…",
      busy: busy || thread.loadState !== "ready", submitDisabled: inputDisabled || model.dirty,
      delivery: model.chatPreferences,
      submitLabel: thread.sending ? "Sending…" : chatDeliveryLabels[model.chatPreferences.delivery],
      onInput: (text) => Message.ChangedThreadReply({ text }), onSubmit: Message.SubmittedThreadReply({ delivery: model.chatPreferences.delivery }),
      beforeInput: thread.loadState === "ready" ? [
        executionControls("chat", mode, thread.override, thread.modeLocked === true, busy || inputDisabled, h),
        ...chatQueueView(thread, busy, h),
      ] : [],
      feedback: [
        ...(error === null ? [] : [h.p([h.Class("workspace__error"), h.Role("alert")], [error])]),
        ...(turnHint === "" ? [] : [h.p([h.Class("thread__hint"), h.Role("status")], [turnHint])]),
      ],
    }, h),
    ...(thread.loadState !== "ready" ? [] : [h.div([h.Class("thread__usage-bar")], [
      chatUsageView(thread, model.settings, h),
      subscriptionUsageView(model, "chat", effectiveComposerModel(model.settings, "chat", thread.model), h),
    ])]),
  ])
}
