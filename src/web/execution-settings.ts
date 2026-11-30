import { Effect, Schema } from "effect"
import { Command } from "foldkit"
import type { Html, HtmlBuilder } from "foldkit/html"

import { ExecutionSettings } from "../api"
import { Message, type Model } from "./model"
import { BrowserApi } from "./services"
import { toggleSwitch } from "./toggle-switch"

export const FetchExecutionSettings = Command.define("FetchExecutionSettings", {
  messages: [Message.ReceivedExecutionSettings, Message.FailedExecutionSettings],
  execute: BrowserApi.use((client) => client.execution.read()).pipe(
    Effect.timeout("10 seconds"), Effect.map((data) => Message.ReceivedExecutionSettings({ data })),
    Effect.catch(() => Effect.succeed(Message.FailedExecutionSettings({ error: "Could not load execution settings." }))),
  ),
})

export const SaveExecutionSettings = Command.define("SaveExecutionSettings", {
  args: ExecutionSettings.fields,
  messages: [Message.ReceivedExecutionSettings, Message.FailedExecutionSettings],
  execute: (payload) => BrowserApi.use((client) => client.execution.save({
    payload, headers: { "x-svipper-intent": "settings" },
  })).pipe(
    Effect.timeout("10 seconds"), Effect.map((data) => Message.ReceivedExecutionSettings({ data })),
    Effect.catch(() => Effect.succeed(Message.FailedExecutionSettings({ error: "Could not save execution settings. Try again." }))),
  ),
})

export const executionSettingsDraft = ({ parallelLimit, overrideIgnoresLimit }: Model["execution"]) => ({
  parallelLimit: Number(parallelLimit), overrideIgnoresLimit,
})

export const executionSettingsView = (execution: Model["execution"], h: HtmlBuilder<Message>): Html => {
  const { data, parallelLimit, overrideIgnoresLimit, busy, error } = execution
  const candidate = executionSettingsDraft(execution)
  const dirty = candidate.parallelLimit !== data?.parallelLimit || overrideIgnoresLimit !== data?.overrideIgnoresLimit
  return h.section([h.Class("panel settings__execution"), h.AriaLabelledBy("execution-title")], [
    h.div([h.Class("panel__heading")], [h.h2([h.Id("execution-title"), h.Class("panel__title")], ["Task execution"])]),
    h.form([h.Class("settings__body settings__form"), h.OnSubmit(Message.SubmittedExecutionSettings())], [
      ...(error === null ? [] : [h.p([h.Class("workspace__error"), h.Role("alert")], [error])]),
      ...(data === null ? [busy ? h.p([h.Role("status")], ["Loading execution settings…"]) : h.button([
        h.Class("button button--compact"), h.Type("button"), h.OnClick(Message.RefreshExecutionSettings()),
      ], ["Retry"])] : [
        h.label([h.Class("task-field")], [
          h.span([], ["Maximum simultaneous runs"]),
          h.input([
            h.Class("task-field__control settings__execution-limit"), h.Type("number"), h.Min("1"), h.Max("32"),
            h.Required(true), h.Value(parallelLimit), h.Disabled(busy),
            h.OnInput((value) => Message.ChangedParallelLimit({ value })),
          ]),
        ]),
        h.p([h.Class("workspace__description")], ["Applies to task chats. Improve and metadata jobs use their own queues."]),
        toggleSwitch({ label: "Let Override ignore the run limit", checked: overrideIgnoresLimit, disabled: busy,
          onClick: Message.ToggledOverrideLimit() }, h),
        h.div([h.Class("settings__actions")], [h.button([
          h.Class("button button--primary"), h.Type("submit"), h.Disabled(busy || !dirty || !Schema.is(ExecutionSettings)(candidate)),
        ], [busy ? "Saving…" : "Save execution settings"])]),
      ]),
    ]),
  ])
}
