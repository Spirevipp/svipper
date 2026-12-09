import type { Html, HtmlBuilder } from "foldkit/html"

import type { Improvement, ImprovementAction, ImproveTask } from "../api"
import { chatComposer, effectiveComposerModel, newConversationForm } from "./chat-composer"
import { alternateChatDelivery, chatDeliveryLabels } from "./chat-preferences"
import { queuedMessageList } from "./chat-queue-view"
import { chatHistory, chatTabs, type ChatHistoryMessage } from "./chat-thread"
import { visibleChatTranscript } from "./chat-transcript"
import { chatGroup, chatListFilter, chatOverview, chatSections, chatWorkspace } from "./chat-workspace"
import { chatUsageView } from "./chat-usage-view"
import { improveActiveChat, improveTaskStatus, queuedImprovements } from "./improve"
import { Message, type Model } from "./model"
import { providerUsageView } from "./provider-usage-view"
import { modelKey } from "./settings-model"
import { statusTag, taskStatusLabel, taskStatusTag } from "./status-tag"

type Selected = NonNullable<Model["improve"]["selected"]>

const improveSections = chatSections.filter((section) => section.id !== "blocked")
const sectionByStatus = {
  waiting_on_input: "waiting", in_progress: "active", todo: "paused", pending: "paused", done: "complete",
} satisfies Record<ReturnType<typeof improveTaskStatus>, (typeof improveSections)[number]["id"]>

const chatName = (task: ImproveTask, chat: ImproveTask["chats"][number]) =>
  chat.title ?? (chat.id === task.id ? task.title : `Chat ${task.chats.indexOf(chat) + 1}`)

const control = (run: Improvement, action: ImprovementAction, label: string, busy: boolean, h: HtmlBuilder<Message>) =>
  h.button([
    h.Class("button button--compact"), h.Type("button"), h.Disabled(busy),
    h.OnClick(Message.ClickedImprovementControl({ id: run.id, action })),
  ], [label])

const modelNames = (model: Model) => new Map(model.settings.data?.catalog.models.map(({ id, providerID, providerName, name }) =>
  [modelKey(providerID, id), `${providerName} · ${name}`] as const))

const runModel = (run: Improvement, models: ReturnType<typeof modelNames>) => {
  if (run.model == null) return undefined
  const { providerID, id, variant } = run.model
  return [models.get(modelKey(providerID, id)) ?? `${providerID}/${id}`, variant ?? "Default reasoning"].join(" · ")
}

const runHistory = (runs: readonly Improvement[], task: ImproveTask, transcript: Model["chatTranscript"] | null, model: Model, h: HtmlBuilder<Message>): ChatHistoryMessage[] => {
  const allRetried = new Set(model.improve.requests.map(({ retryOf }) => retryOf))
  const names = modelNames(model)
  const { improve } = model
  return runs.filter(({ status, steeringOf }) => status !== "queued" || steeringOf != null).toReversed().flatMap((run): ChatHistoryMessage[] => {
    const annotation = [runModel(run, names), run.control === "stop" ? "Stopping…" : run.control === "cancel" ? "Cancelling…"
      : run.outcome === "stopped" ? "Stopped" : run.outcome === "cancelled" ? "Cancelled" : undefined].filter(Boolean).join(" · ")
    const actions = run.outcome === "stopped" ? [
      ...(task.complete ? [] : [control(run, "start", "Resume", improve.queueMutation, h)]),
      control(run, "cancel", "Cancel", improve.queueMutation, h),
    ] : []
    const outputs = run.outcome === "succeeded" ? transcript?.data.findLast(({ turnId }) => turnId === run.id)?.outputs : undefined
    const final = outputs?.flatMap((part) => part.type === "text" && part.final ? [part.text] : []).join("\n\n").trim()
    return [
      { id: `prompt-${run.id}`, role: "user", text: run.prompt,
        activity: { turnId: run.id, running: run.status === "running", answered: run.outcome === "succeeded" },
        ...(annotation === "" ? {} : { annotation }),
        ...(run.control !== null ? {} : { turnState: run.status !== "done" ? "running" : run.outcome === "interrupted" ? "interrupted" : null }),
        ...(actions.length === 0 ? {} : { actions }),
      },
      ...(run.detail === null ? [] : [{
        id: `reply-${run.id}`, role: "assistant" as const, text: final || run.detail,
        ...(run.outcome !== "failed" || task.complete || allRetried.has(run.id) ? {} : { actions: [h.button([
          h.Class("button button--compact"), h.Type("button"), h.Disabled(improve.retrying !== null || improve.queueMutation),
          h.OnClick(Message.ClickedRetryImprovement({ id: run.id })),
        ], [improve.retrying === run.id ? "Queuing…" : "Retry"])] }),
      }]),
    ]
  })
}

const intake = (model: Model, h: HtmlBuilder<Message>): Html => {
  const { improve, settings } = model
  return newConversationForm({
    target: "improve", title: "New improvement", settings, selection: improve.model, text: improve.prompt,
    busy: improve.sending, submitDisabled: improve.queueMutation, error: improve.sendError, submitLabel: "Queue improvement",
    onInput: (prompt) => Message.ChangedImprovePrompt({ prompt }), onSubmit: Message.SubmittedImprove(),
    beforeInput: improve.project === null ? [] : [
      h.div([h.Class("improve__project")], [
        h.p([], [h.strong([], [`Project access · ${improve.project.name}`]), h.code([], [improve.project.directory])]),
        h.button([
          h.Class("button button--compact"), h.Type("button"), h.Disabled(improve.sending), h.OnClick(Message.RemovedImproveProject()),
        ], ["Remove project"]),
      ]),
    ],
  }, h)
}

const queue = (
  rows: readonly Improvement[], tasksByChat: ReadonlyMap<string, ImproveTask>, model: Model, h: HtmlBuilder<Message>,
): Html => {
  if (rows.length === 0) return null
  const { improve } = model
  const names = modelNames(model)
  return h.section([h.Key("improve-queue"), h.Class("panel tasks__group"), h.AriaLabelledBy("improve-queue-heading")], [
    h.div([h.Class("panel__heading tasks__heading")], [h.h2([h.Id("improve-queue-heading"), h.Class("panel__title")], ["Improve queue"])]),
    h.ul([h.Class("tasks__list"), h.Role("list")], rows.map((run, index) => {
      const task = run.chatId == null ? undefined : tasksByChat.get(run.chatId)
      const title = task?.title ?? run.title ?? run.prompt
      const move = (label: string, glyph: string, target: number | undefined) => h.button([
        h.Class("button button--compact"), h.Type("button"), h.AriaLabel(`Move ${title} ${label}`),
        h.Disabled(target === undefined || improve.queueMutation), h.OnClick(Message.MovedImprovement({ id: run.id, target: target ?? run.id })),
      ], [glyph])
      return h.li([
        h.Key(String(run.id)), h.Class(`tasks__task tasks__queue-row improve__queue-row${improve.dropTarget === run.id ? " improve__queue-row--target" : ""}`),
        ...(rows.length < 2 ? [] : [
          h.AllowDrop(), h.OnDragEnter(Message.EnteredImprovementDropTarget({ id: run.id })),
          h.OnDragLeave(Message.LeftImprovementDropTarget({ id: run.id })), h.OnDrop(Message.DroppedImprovement({ target: run.id })),
        ]),
      ], [
        ...(rows.length < 2 ? [] : [h.span([
          h.Class("improve__queue-grip"), h.Draggable(!improve.queueMutation), h.AriaHidden(true),
          h.OnDragStart(Message.DraggedImprovement({ id: run.id })), h.OnDragEnd(Message.EndedImprovementDrag()),
        ], ["⠿"])]),
        h.button([
          h.Class("tasks__task-button"), h.Type("button"), h.Disabled(task === undefined),
          h.OnClick(Message.OpenedImprove({ id: task?.id ?? "", ...(run.chatId == null ? {} : { chatId: run.chatId }) })),
        ], [
          h.span([h.Class("tasks__task-title"), h.Title(run.prompt)], [run.title ?? run.prompt]),
          h.span([h.Class("tasks__queue-state")], [runModel(run, names) ?? "Queued"]),
        ]),
        ...(rows.length < 2 ? [] : [move("up", "↑", rows[index - 1]?.id), move("down", "↓", rows[index + 1]?.id)]),
        control(run, "cancel", "Cancel", improve.queueMutation, h),
      ])
    })),
  ])
}

const improvementThread = (
  model: Model, task: ImproveTask, chat: ImproveTask["chats"][number], taskRuns: readonly Improvement[], selected: Selected, h: HtmlBuilder<Message>,
): Html => {
  const { improve, settings } = model
  const transcript = visibleChatTranscript(model, "improve", chat.id)
  const runs = taskRuns.filter(({ chatId }) => chatId === chat.id)
  const waiting = queuedImprovements(runs)
  const names = modelNames(model)
  const running = runs.find(({ status }) => status === "running")
  const busy = improve.sending || improve.queueMutation
  const status = improveTaskStatus(task, taskRuns)
  const active = taskRuns.some(({ status }) => status !== "done")
  const tabs = task.chats.map((entry) => [entry.id, chatName(task, entry)] as const)
  const rename = (target: "task" | "chat", text: string) => h.button([
    h.Type("button"), h.Class("button button--compact"), h.Disabled(busy), h.AriaExpanded(selected.titleEditor?.target === target),
    h.OnClick(Message.OpenedImproveTitle({ target, text })),
  ], [target === "task" ? "Rename improvement" : "Rename chat"])
  return h.section([h.Key(task.id), h.Class("panel thread"), h.AriaLabelledBy("improve-thread-title")], [
    h.header([h.Class("thread__header")], [
      h.div([h.Class("thread__toolbar")], [
        h.nav([h.Class("thread__actions thread__actions--navigation"), h.AriaLabel("Improve navigation")], [
          h.button([h.Type("button"), h.Class("button button--compact"), h.Disabled(busy), h.OnClick(Message.ClosedImprove())], ["Back"]),
          h.button([
            h.Type("button"), h.Class("button button--compact tasks__toggle-list"), h.AriaExpanded(selected.listOpen),
            h.AriaControls("improve-list"), h.OnClick(Message.ToggledImproveList()),
          ], ["Improve"]),
        ]),
        rename("task", task.title),
      ]),
      h.h1([h.Class("thread__title"), h.Id("improve-thread-title")], [task.title]),
      ...(task.project === null ? [] : [h.p([h.Class("thread__project"), h.Title(task.project.directory)], [`Project · ${task.project.name}`])]),
      h.div([h.Class("thread__toolbar")], [
        taskStatusTag(status, h, true),
        h.div([h.Class("thread__actions")], [
          ...(running === undefined ? [] : [control(running, "stop", "Stop", busy || running.control !== null, h)]),
          h.button([
            h.Type("button"), h.Class("button button--compact"), h.Disabled(busy || !task.complete && active),
            h.OnClick(Message.ChangedImproveTask({ change: { action: "complete", value: !task.complete } })),
          ], [task.complete ? "Reopen" : "Mark complete"]),
        ]),
      ]),
      h.div([h.Class("thread__chat-controls")], [
        ...chatTabs({
          id: chat.id, options: tabs, busy, canCreate: !task.complete, creating: false, label: "Improve chats",
          onCreate: Message.ClickedNewImproveChat(), onSelect: (chatId) => Message.OpenedImprove({ id: task.id, chatId }),
        }, h),
        rename("chat", chatName(task, chat)),
        ...(selected.titleEditor === null ? [] : [
          h.form([h.Class("thread__title-editor"), h.OnSubmit(Message.SubmittedImproveTitle())], [
            h.input([
              h.Class("task-field__control"), h.Type("text"), h.AriaLabel(selected.titleEditor.target === "task" ? "Improvement title" : "Chat title"),
              h.Value(selected.titleEditor.text), h.Maxlength(160), h.Required(true), h.Disabled(busy),
              h.OnInput((text) => Message.ChangedImproveTitle({ text })),
            ]),
            h.button([h.Type("submit"), h.Class("button button--compact"), h.Disabled(busy)], ["Save title"]),
            h.button([h.Type("button"), h.Class("button button--compact"), h.OnClick(Message.ClosedImproveTitle()), h.Disabled(busy)], ["Cancel"]),
          ]),
        ]),
        ...(chat.context === null ? [] : [h.details([h.Key(chat.id), h.Class("thread__context")], [
          h.summary([h.Class("thread__context-toggle")], ["Chat context"]),
          h.div([h.Class("thread__context-scroll")], [h.dl([h.Class("thread__context-content")], [
            h.dt([], ["Original improvement"]), h.dd([], [chat.context.description]),
            ...chat.context.summaries.flatMap(({ chatId, summary }) => [
              h.dt([h.Key(`${chatId}-title`)], [`${tabs.find(([id]) => id === chatId)?.[1] ?? "Earlier chat"} summary`]),
              h.dd([h.Key(chatId)], [summary]),
            ]),
          ])]),
        ])]),
      ]),
    ]),
    chatHistory(chat.id, "ready", runHistory(runs, task, transcript, model, h), transcript, Message.RefreshImprove(), h),
    chatComposer({
      target: "improve-chat", settings, selection: chat.model, text: selected.reply, rows: 3, label: "Message",
      placeholder: task.complete ? "Reopen this improvement to send a message." : "Write a message…",
      busy, inputDisabled: task.complete, submitDisabled: task.complete, delivery: model.chatPreferences,
      submitLabel: improve.sending ? "Sending…" : chatDeliveryLabels[model.chatPreferences.delivery],
      onInput: (text) => Message.ChangedImproveReply({ text }),
      onSubmit: Message.SubmittedImproveReply({ delivery: model.chatPreferences.delivery }),
      onAlternateSubmit: Message.SubmittedImproveReply({ delivery: alternateChatDelivery(model.chatPreferences.delivery) }),
      beforeInput: queuedMessageList(waiting.map((run) => ({
        id: run.id, text: run.prompt, delivery: run.delivery, locked: run.sessionId !== null, annotation: runModel(run, names),
      })), {
        disabled: busy, editDisabled: selected.reply.trim() !== "", dragged: improve.draggedId, target: improve.dropTarget,
        onTarget: (id) => Message.EnteredImprovementDropTarget({ id }), onLeave: (id) => Message.LeftImprovementDropTarget({ id }),
        onDrop: (target) => Message.DroppedImproveInput({ target }), onDrag: (id) => Message.DraggedImprovement({ id }),
        onDragEnd: Message.EndedImprovementDrag(), onMove: (id, target) => Message.MovedImproveInput({ id, target }),
        onChange: (id, action) => Message.ChangedImproveInput({ id, action }),
        onCancel: (id) => Message.ClickedImprovementControl({ id, action: "cancel" }),
      }, h),
      feedback: [selected.sendError, improve.queueError, improve.retryError].flatMap((error) => error === null ? [] : [
        h.p([h.Class("workspace__error"), h.Role("alert")], [error]),
      ]),
    }, h),
    h.div([h.Class("thread__usage-bar")], [
      chatUsageView({ chatId: chat.id, model: chat.model, usage: selected.usage, loadState: "ready" }, settings, h, "improve-chat"),
      providerUsageView(model, "chat", effectiveComposerModel(settings, "improve-chat", chat.model), h),
    ]),
  ])
}

export const improveView = (model: Model, h: HtmlBuilder<Message>): Html => {
  const { improve } = model
  const tasksByChat = new Map(improve.tasks.flatMap((task) => task.chats.map(({ id }) => [id, task] as const)))
  const byTask = Map.groupBy(improve.requests, ({ chatId }) => chatId == null ? undefined : tasksByChat.get(chatId)?.id)
  const { query } = improve
  const filtering = query.trim() !== ""
  const matches = chatListFilter(query)
  const sections = Map.groupBy(improve.tasks.flatMap((task) => {
    const runs = byTask.get(task.id) ?? []
    const status = improveTaskStatus(task, runs)
    const queued = status === "in_progress" && !runs.some(({ status }) => status === "running")
    const section = improveSections.find(({ id }) => id === sectionByStatus[status])
    return !filtering || matches([task.title, task.description, queued ? "Queued" : taskStatusLabel(status),
      section?.label ?? "", ...task.chats.map((chat) => chatName(task, chat))]) ? [{ task, status, queued }] : []
  }), ({ status }) => sectionByStatus[status])
  const { selected } = improve
  const task = improve.tasks.find(({ id }) => id === selected?.taskId)
  const chat = task?.chats.find(({ id }) => id === selected?.chatId)
  const conversation = selected !== null && task !== undefined && chat !== undefined
    ? [improvementThread(model, task, chat, byTask.get(task.id) ?? [], selected, h)] : undefined
  const groups = [
    ...(conversation === undefined ? [queue(queuedImprovements(improve.requests), tasksByChat, model, h)] : []),
    ...(improve.loadFailed ? [h.div([h.Class("workspace__error tasks__load-error")], [
      h.span([h.Role("alert")], ["Could not load improvements."]),
      h.button([h.Type("button"), h.Class("button button--compact"), h.OnClick(Message.RefreshImprove())], ["Retry"]),
    ])] : []),
    ...(!improve.loaded && !improve.loadFailed ? [h.p([h.Class("tasks__loading"), h.Role("status")], ["Loading improvements…"])] : []),
    ...(conversation === undefined && improve.queueError !== null ? [h.p([h.Class("workspace__error"), h.Role("alert")], [improve.queueError])] : []),
    ...(improve.loaded && filtering && sections.size === 0 ? [
      h.p([h.Key("improve-search-empty"), h.Class("tasks__loading"), h.Role("status")], ["No matching improvements."]),
    ] : []),
    ...(improve.loaded ? improveSections.filter(({ id }) => !filtering || sections.has(id)).map(({ id, label }) => chatGroup(
      `improve-${id}`, label, (sections.get(id) ?? []).map(({ task, status, queued }) => {
        const runs = byTask.get(task.id) ?? []
        const latest = improveActiveChat(task, runs)
        const open = (chatId?: string) => Message.OpenedImprove(chatId === undefined ? { id: task.id } : { id: task.id, chatId })
        const active = selected?.taskId === task.id
        return chatOverview({
          id: task.id, title: task.title, activeLabel: latest === undefined ? "—" : chatName(task, latest), active,
          chats: task.chats.map((entry) => ({
            id: entry.id, label: chatName(task, entry), active: active && selected.chatId === entry.id, onOpen: open(entry.id),
          })),
          expanded: improve.expanded.includes(task.id), status: queued ? statusTag("Queued", "neutral", h) : taskStatusTag(status, h),
          onOpen: open(active ? selected.chatId : latest?.id), onToggle: Message.ToggledImproveChats({ id: task.id }),
        }, h)
      }), "improvement", h,
    )) : []),
  ]
  return chatWorkspace({
    id: "improve", title: "Improve", listLabel: "Improvement list", groups, intake: intake(model, h), onToggleList: Message.ToggledImproveList(),
    query, searchLabel: "Search improvements", onSearch: (query) => Message.ChangedImproveSearch({ query }),
    ...(conversation === undefined ? {} : { conversation, listOpen: selected?.listOpen ?? false, slide: selected?.slide ?? false }),
  }, h)
}
