import type { Html, HtmlBuilder } from "foldkit/html"

import type { Improvement } from "../api"
import { Message, type Model } from "./model"

const labels = {
  queued: "Queued",
  running: "Running",
  succeeded: "Completed",
  failed: "Failed",
  interrupted: "Interrupted",
}

const runView = (
  run: Improvement, hasRetry: boolean, retrying: number | null, h: HtmlBuilder<Message>,
) => {
  const status = run.status === "done" ? run.outcome ?? "interrupted" : run.status
  return h.div([h.Class("improve-run"), h.Key(run.requestId)], [
    h.details([h.Class("improve-run__details")], [
      h.summary([h.Class("improve-run__summary")], [
        h.span([h.Class("improve-run__prompt")], [run.prompt]),
        h.span([h.Class(`improve-run__status improve-run__status--${status}`)], [labels[status]]),
      ]),
      h.div([h.Class("improve-run__detail")], [
        h.p([h.Class("improve-run__meta")], [
          `Run #${run.id} · ${new Date(run.queuedAt).toLocaleString()}`,
        ]),
        ...(run.retryOf === null ? [] : [
          h.p([h.Class("improve-run__meta")], [`Retry of run #${run.retryOf}`]),
        ]),
        h.p([h.Class("improve-run__text")], [run.prompt]),
        ...(run.detail === null ? [] : [h.p([h.Class("improve-run__result")], [run.detail])]),
        ...(run.sessionId === null ? [] : [
          h.p([h.Class("improve-run__meta")], ["OpenCode session ", h.code([], [run.sessionId])]),
        ]),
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

export const improveView = ({ improve }: Model, h: HtmlBuilder<Message>): Html => {
  const empty = improve.loaded ? "No requests yet." : improve.loadFailed ? "History unavailable." : "Loading history…"
  const retried = new Set(improve.requests.map((run) => run.retryOf))
  return h.main([h.Class("workspace improve")], [
    h.div([h.Class("workspace__heading")], [
      h.div([], [
        h.h1([h.Class("workspace__title")], ["Improve"]),
        h.p([h.Class("workspace__description")], ["Send OpenCode work to update this checkout of the Svipper task graph app."]),
      ]),
    ]),
    h.div([h.Class("improve__grid")], [
      h.section([h.Class("panel"), h.AriaLabel("New improvement")], [
        h.div([h.Class("panel__heading")], [h.h2([h.Class("panel__title")], ["New request"])]),
        h.form([h.Class("improve__form"), h.OnSubmit(Message.SubmittedImprove())], [
          h.label([h.Class("task-field")], [
            h.span([], ["What should change?"]),
            h.textarea([
              h.Class("task-field__control task-field__control--multiline improve__prompt"),
              h.Maxlength(12_000),
              h.Required(true),
              h.Disabled(improve.sending),
              h.Value(improve.prompt),
              h.OnInput((prompt) => Message.ChangedImprovePrompt({ prompt })),
            ]),
          ]),
          ...(improve.sendError === null ? [] : [
            h.p([h.Class("improve__error"), h.Role("alert")], [improve.sendError]),
          ]),
          h.div([h.Class("improve__actions")], [
            h.button([
              h.Class("button button--primary"),
              h.Type("submit"),
              h.Disabled(improve.sending || improve.prompt.trim().length === 0),
            ], [improve.sending ? "Queuing…" : "Queue request"]),
          ]),
          h.p([h.Class("improve__hint")], [
            "Start the OpenCode worker with ", h.code([], ["bun run improve:worker"]), ".",
          ]),
        ]),
      ]),
      h.section([h.Class("panel"), h.AriaLabel("Improvement history")], [
        h.div([h.Class("panel__heading")], [
          h.h2([h.Class("panel__title")], ["Run history"]),
          h.button([
            h.Class("button button--compact"),
            h.Type("button"),
            h.Disabled(improve.loading || improve.sending),
            h.OnClick(Message.RefreshImprove()),
          ], ["Refresh"]),
        ]),
        ...(improve.loadFailed ? [
          h.p([h.Class("improve__error improve__error--history"), h.Role("alert")], ["Could not refresh the run history."]),
        ] : []),
        ...(improve.retryError === null ? [] : [
          h.p([h.Class("improve__error improve__error--history"), h.Role("alert")], [improve.retryError]),
        ]),
        improve.requests.length === 0
          ? h.p([h.Class("improve__empty"), h.Role("status")], [empty])
          : h.div([h.Class("improve__history")], improve.requests.map((run) =>
            runView(run, retried.has(run.id), improve.retrying, h))),
      ]),
    ]),
  ])
}
