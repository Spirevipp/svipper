import type { Html, HtmlBuilder } from "foldkit/html"

import type { Improvement, ImprovementAction } from "../api"
import { chatComposer } from "./chat-composer"
import { queuedImprovements } from "./improve"
import { Message, type Model } from "./model"
import { modelKey } from "./settings-model"
import { statusTag, type StatusTone } from "./status-tag"

const labels = {
  queued: "Queued",
  running: "Running",
  succeeded: "Completed",
  failed: "Failed",
  interrupted: "Interrupted",
  skipped: "Skipped",
  stopped: "Stopped",
  cancelled: "Cancelled",
  stopping: "Stopping…",
  cancelling: "Cancelling…",
}

const tones = {
  queued: "neutral",
  running: "active",
  succeeded: "complete",
  failed: "blocked",
  interrupted: "waiting",
  skipped: "neutral",
  stopped: "paused",
  cancelled: "neutral",
  stopping: "waiting",
  cancelling: "waiting",
} satisfies Record<keyof typeof labels, StatusTone>

type QueueControls = {
  readonly busy: boolean
  readonly draggedId: number | null
  readonly dropTarget: number | null
  readonly up?: number | undefined
  readonly down?: number | undefined
}

const runView = (
  run: Improvement, modelNames: ReadonlyMap<string, string>, hasRetry: boolean, retrying: number | null,
  h: HtmlBuilder<Message>, queue?: QueueControls,
) => {
  const status = run.control === "stop" ? "stopping" : run.control === "cancel" ? "cancelling"
    : run.status === "done" ? run.outcome ?? "interrupted" : run.status
  const movable = queue !== undefined && (queue.up !== undefined || queue.down !== undefined)
  const model = run.model
  const selection = model == null ? "Model and reasoning unavailable" : [
    modelNames.get(modelKey(model.providerID, model.id)) ?? `${model.providerID}/${model.id}`,
    model.variant === null ? "Default reasoning" : `${model.variant} reasoning`,
  ].join(" · ")
  const control = (action: ImprovementAction, label: string, disabled = false) => h.button([
    h.Class("button button--compact"),
    h.Type("button"),
    h.AriaLabel(`${label} run #${run.id}`),
    h.Disabled(disabled || queue?.busy === true),
    h.OnClick(Message.ClickedImprovementControl({ id: run.id, action })),
  ], [label])
  const move = (label: string, glyph: string, target: number | undefined) => h.button([
    h.Class("button button--compact improve-run__move"),
    h.Type("button"),
    h.AriaLabel(`Move run #${run.id} ${label}`),
    h.Title(`Move ${label}`),
    h.Disabled(target === undefined || queue?.busy === true),
    h.OnClick(Message.MovedImprovement({ id: run.id, target: target ?? run.id })),
  ], [glyph])
  return h.div([
    h.Class([
      "improve-run",
      queue === undefined ? "" : "improve-run--active",
      movable ? "improve-run--movable" : "",
      queue?.draggedId === run.id ? "improve-run--dragging" : "",
      queue?.dropTarget === run.id ? "improve-run--drop-target" : "",
    ].filter(Boolean).join(" ")),
    h.Key(run.requestId),
    ...(movable ? [
      h.AllowDrop(),
      h.OnDragEnter(Message.EnteredImprovementDropTarget({ id: run.id })),
      h.OnDragLeave(Message.LeftImprovementDropTarget({ id: run.id })),
      h.OnDrop(Message.DroppedImprovement({ target: run.id })),
    ] : []),
  ], [
    ...(movable ? [
      h.div([
        h.Class("improve-run__grip"),
        h.AriaHidden(true),
        h.Title("Drag to reorder"),
        h.Draggable(!queue.busy),
        h.OnDragStart(Message.DraggedImprovement({ id: run.id })),
        h.OnDragEnd(Message.EndedImprovementDrag()),
      ], ["⠿"]),
    ] : []),
    h.details([h.Class("improve-run__details")], [
      h.summary([h.Class("improve-run__summary")], [
        h.span([h.Class("improve-run__prompt")], [run.title ?? run.prompt]),
        statusTag(run.preparing && status === "queued" ? "Preparing…" : labels[status], tones[status], h),
        h.span([h.Class("improve-run__selection")], [selection]),
      ]),
      h.div([h.Class("improve-run__detail")], [
        h.p([h.Class("improve-run__meta")], [
          `Run #${run.id} · ${new Date(run.queuedAt).toLocaleString()}`,
        ]),
        ...(run.retryOf === null ? [] : [
          h.p([h.Class("improve-run__meta")], [`Retry of run #${run.retryOf}`]),
        ]),
        ...(run.project == null ? [] : [
          h.p([h.Class("improve-run__meta")], [`Project · ${run.project.name} · `, h.code([], [run.project.directory])]),
        ]),
        h.p([h.Class("improve-run__text")], [run.prompt]),
        ...(run.detail === null ? [] : [h.p([h.Class("improve-run__result")], [run.detail])]),
        ...(run.sessionId === null ? [] : [
          h.p([h.Class("improve-run__meta")], ["OpenCode session ", h.code([], [run.sessionId])]),
        ]),
      ]),
    ]),
    ...(queue === undefined ? [] : [
      h.div([h.Class("improve-run__controls")], [
        ...(movable ? [move("up", "↑", queue.up), move("down", "↓", queue.down)] : []),
        ...(run.status === "running" ? [control("stop", "Stop", run.control !== null)] : []),
        ...(status === "stopped" ? [control("start", "Start")] : []),
        control("cancel", "Cancel", run.control === "cancel"),
      ]),
    ]),
    ...(status !== "failed" || hasRetry ? [] : [
      h.button([
        h.Class("button button--compact improve-run__retry"),
        h.Type("button"),
        h.AriaLabel(`Retry run #${run.id}`),
        h.Disabled(retrying !== null),
        h.OnClick(Message.ClickedRetryImprovement({ id: run.id })),
      ], [retrying === run.id ? "Queuing…" : "Retry"]),
    ]),
  ])
}

export const improveView = ({ improve, settings }: Model, h: HtmlBuilder<Message>): Html => {
  const empty = improve.loaded ? "No finished runs yet." : improve.loadFailed ? "History unavailable." : "Loading history…"
  const retried = new Set(improve.requests.map((run) => run.retryOf))
  const queued = queuedImprovements(improve.requests)
  const running = improve.requests.filter((run) => run.status === "running")
  const stopped = improve.requests.filter((run) => run.outcome === "stopped")
  const history = improve.requests.filter((run) => run.status === "done" && run.outcome !== "stopped")
  const modelNames = new Map(settings.data?.catalog.models.map(({ id, providerID, providerName, name }) =>
    [modelKey(providerID, id), `${providerName} · ${name}`] as const))
  const queueControls = { busy: improve.queueMutation, draggedId: improve.draggedId, dropTarget: improve.dropTarget }
  return h.main([h.Key("improve"), h.Class("app__page workspace improve")], [
    h.div([h.Class("workspace__heading")], [
      h.div([], [
        h.h1([h.Class("workspace__title")], ["Improve"]),
        h.p([h.Class("workspace__description")], ["Send OpenCode work to update this checkout of the Svipper task graph app."]),
      ]),
    ]),
    h.div([h.Class("improve__grid")], [
      h.section([h.Class("panel"), h.AriaLabel("New improvement")], [
        h.div([h.Class("panel__heading")], [h.h2([h.Class("panel__title")], ["New request"])]),
        chatComposer({
          target: "improve", settings, selection: improve.model, text: improve.prompt, rows: 7,
          label: "What should change?", placeholder: "What should change?", busy: improve.sending,
          onInput: (prompt) => Message.ChangedImprovePrompt({ prompt }), onSubmit: Message.SubmittedImprove(),
          submitLabel: improve.sending ? "Queuing…" : "Queue request",
          beforeInput: improve.project === null ? [] : [
            h.div([h.Class("improve__project")], [
              h.p([], [h.strong([], [`Project access · ${improve.project.name}`]), h.code([], [improve.project.directory])]),
              h.button([
                h.Class("button button--compact"), h.Type("button"), h.Disabled(improve.sending), h.OnClick(Message.RemovedImproveProject()),
              ], ["Remove project"]),
            ]),
          ],
          feedback: improve.sendError === null ? [] : [
            h.p([h.Class("improve__error"), h.Role("alert")], [improve.sendError]),
          ],
        }, h),
      ]),
      h.div([h.Class("improve__runs")], [
        h.section([h.Class("panel"), h.AriaLabel("Improve queue")], [
          h.div([h.Class("panel__heading")], [
            h.h2([h.Class("panel__title")], ["Queue"]),
            h.button([
              h.Class("button button--compact"),
              h.Type("button"),
              h.Disabled(improve.loading || improve.sending || improve.queueMutation),
              h.OnClick(Message.RefreshImprove()),
            ], ["Refresh"]),
          ]),
          ...(improve.loadFailed ? [
            h.p([h.Class("improve__error improve__error--history"), h.Role("alert")], ["Could not refresh Improve runs."]),
          ] : []),
          ...(improve.queueError === null ? [] : [
            h.p([h.Class("improve__error improve__error--history"), h.Role("alert")], [improve.queueError]),
          ]),
          running.length + queued.length + stopped.length === 0
            ? h.p([h.Class("improve__empty"), h.Role("status")], [
              improve.loaded ? "No active runs." : improve.loadFailed ? "Queue unavailable." : "Loading queue…",
            ])
            : h.div([], [
              ...running.map((run) => runView(run, modelNames, false, null, h, queueControls)),
              ...queued.map((run, index) => runView(run, modelNames, false, null, h, {
                ...queueControls,
                up: queued[index - 1]?.id,
                down: queued[index + 1]?.id,
              })),
              ...stopped.map((run) => runView(run, modelNames, false, null, h, queueControls)),
            ]),
        ]),
        h.section([h.Class("panel"), h.AriaLabel("Improvement history")], [
          h.div([h.Class("panel__heading")], [h.h2([h.Class("panel__title")], ["Run history"])]),
          ...(improve.retryError === null ? [] : [
            h.p([h.Class("improve__error improve__error--history"), h.Role("alert")], [improve.retryError]),
          ]),
          history.length === 0
            ? h.p([h.Class("improve__empty"), h.Role("status")], [empty])
            : h.div([h.Class("improve__history")], history.map((run) =>
              runView(run, modelNames, retried.has(run.id), improve.retrying, h))),
        ]),
      ]),
    ]),
  ])
}
