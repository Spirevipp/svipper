import type { Html, HtmlBuilder } from "foldkit/html"

import { effectiveComposerModel } from "./chat-composer"
import { Message, type Model } from "./model"

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 })
const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 })
const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 })

export const chatUsageView = (
  thread: NonNullable<Model["thread"]>, settings: Model["settings"], h: HtmlBuilder<Message>,
): Html => {
  const { chatId, usage } = thread
  if (chatId === null || thread.loadState !== "ready") return null

  const stats = usage.data
  const model = stats?.model ?? effectiveComposerModel(settings, "chat", thread.model)
  const catalogModel = settings.data?.catalog.models.find(({ id, providerID }) => id === model?.id && providerID === model.providerID)
  const limits = stats === null ? catalogModel?.contextLimits : stats.limits
  const window = limits?.contextWindow ?? null
  const inputLimit = limits?.inputLimit ?? null
  const limit = inputLimit === null ? window : window === null ? inputLimit : Math.min(inputLimit, window)
  const measured = stats?.lastInput ?? null
  const tokens = stats?.tokens
  const total = tokens === undefined ? 0 : tokens.input + tokens.output + tokens.reasoning + tokens.cacheRead + tokens.cacheWrite
  const ratio = measured === null || limit === null ? null : measured / limit
  const contextSummary = ratio !== null ? `${percent.format(ratio)} context` : window !== null ? `${compact.format(window)} context`
    : inputLimit === null ? "" : `${compact.format(inputLimit)} input limit`
  const summary = [contextSummary, ...(total === 0 ? [] : [`${compact.format(total)} tokens`])].filter(Boolean).join(" · ")
  const tokenRows = tokens === undefined ? [] : [
    ["Input (uncached)", tokens.input], ["Output", tokens.output], ["Reasoning", tokens.reasoning],
    ["Cache read", tokens.cacheRead], ["Cache write", tokens.cacheWrite],
  ] as const

  return h.details([
    h.Key(`usage:${chatId}`), h.Class("thread__context thread-usage"), h.Open(usage.open),
    h.OnToggle((open) => Message.ToggledChatUsage({ chatId, open })),
  ], [
    h.summary([h.Class("thread__context-toggle thread-usage__toggle")], [
      "Context & token usage", ...(summary === "" ? [] : [h.span([h.Class("thread-usage__summary")], [` · ${summary}`])]),
    ]),
    h.div([h.Class("thread__context-scroll thread-usage__body")], [
      h.div([h.Class("thread-usage__header")], [
        ...(model === null ? [] : [h.span([h.Class("thread-usage__model")], [catalogModel?.name ?? model.id])]),
        h.button([
          h.Class("button button--compact"), h.Type("button"), h.Disabled(usage.loading), h.OnClick(Message.RefreshChatUsage()),
        ], [usage.loading ? "Refreshing…" : "Refresh usage"]),
      ]),
      ...(usage.failed ? [h.p([h.Class("thread-usage__hint"), h.Role("alert")], ["Could not refresh usage."])] : []),
      h.div([h.Class("thread-usage__columns")], [
        h.section([h.Class("thread-usage__group"), h.AriaLabel("Context window")], [
          h.h3([h.Class("thread-usage__heading")], ["Context window"]),
          h.dl([h.Class("thread-usage__values")], [
            h.dt([], ["Model capacity"]), h.dd([], [window === null ? "Unavailable" : `${number.format(window)} tokens`]),
            ...(inputLimit === null || inputLimit === window ? [] : [h.dt([], ["Model input limit"]), h.dd([], [`${number.format(inputLimit)} tokens`])]),
            h.dt([], ["Last measured input"]),
            h.dd([], [measured === null ? "Unavailable" : `${number.format(measured)} tokens${ratio === null ? "" : ` (${percent.format(ratio)})`}`]),
          ]),
          ...(measured === null || limit === null ? [] : [h.progress([
            h.Class("thread-usage__meter"), h.AriaLabel("Last measured input as a share of the input limit"),
            h.Max(String(limit)), h.Value(String(Math.min(measured, limit))),
          ], [])]),
        ]),
        h.section([h.Class("thread-usage__group"), h.AriaLabel("Session token totals")], [
          h.h3([h.Class("thread-usage__heading")], ["Session tokens"]),
          ...(total === 0 ? [h.p([h.Class("thread-usage__hint")], [usage.loading ? "Loading usage…"
            : usage.failed ? "Unavailable" : "No token usage reported yet."])] : [
            h.dl([h.Class("thread-usage__values")], [
              h.dt([], ["Total"]), h.dd([h.Class("thread-usage__total")], [number.format(total)]),
              ...tokenRows.flatMap(([label, count]) => [h.dt([], [label]), h.dd([], [number.format(count)])]),
            ]),
          ]),
        ]),
      ]),
    ]),
  ])
}
