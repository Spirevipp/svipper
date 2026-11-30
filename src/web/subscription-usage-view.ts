import type { Html, HtmlBuilder } from "foldkit/html"

import { openAiProviderId, openCodeGoProviderId, type ApiTokenUsage, type OpenCodeModel } from "../api"
import { hoverDropdown } from "./hover-dropdown"
import { Message, type Model } from "./model"

const chatGptUsageUrl = "https://chatgpt.com/settings/usage"
const percentage = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 })
const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 })
const number = new Intl.NumberFormat()
const resetTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" })
const windows = [["rolling", "5-hour"], ["weekly", "Weekly"], ["monthly", "Monthly"]] as const

type Tracker = {
  readonly kind: "chatgpt" | "go" | "api"
  readonly providerId: string
  readonly label: string
  readonly account: string
  readonly accountId: string | null
  readonly active: boolean
}

const trackersFor = (model: Model): readonly Tracker[] => {
  const providers = model.settings.data?.catalog.providers ?? []
  const chatGpt = providers.find(({ id }) => id === openAiProviderId)?.subscription
  const trackers: Tracker[] = chatGpt?.connected ? chatGpt.accounts.filter(({ needsAuth }) => !needsAuth).map((account) => ({
    kind: "chatgpt", providerId: openAiProviderId, label: "ChatGPT", account: account.label, accountId: account.id,
    active: chatGpt.active && account.active,
  })) : []
  if (model.goUsage.data !== null || providers.some(({ id, connection }) =>
    id === openCodeGoProviderId && connection.active && connection.connected)) {
    trackers.push({ kind: "go", providerId: openCodeGoProviderId, label: "OpenCode Go", account: "", accountId: null, active: true })
  }
  for (const { id, name, connection } of providers) {
    if (id === openCodeGoProviderId || !connection.connected) continue
    for (const account of connection.accounts) {
      if (account.method === "key" && !account.needsAuth) trackers.push({
        kind: "api", providerId: id, label: `${name} API`, account: account.label, accountId: account.id,
        active: connection.active && account.active,
      })
    }
    if (connection.activeMethod === "env") trackers.push({
      kind: "api", providerId: id, label: `${name} API`, account: "Environment credentials", accountId: null,
      active: connection.active,
    })
  }
  return trackers
}

const tokenTotal = ({ tokens }: ApiTokenUsage[number]) =>
  tokens.input + tokens.output + tokens.reasoning + tokens.cacheRead + tokens.cacheWrite

const apiRowsFor = (model: Model, entry: Tracker) => model.apiUsage.data
  ?.filter(({ providerId, accountId }) => providerId === entry.providerId && accountId === entry.accountId)

const apiUsageDetails = (model: Model, entry: Tracker, selection: OpenCodeModel | null, h: HtmlBuilder<Message>): readonly Html[] => {
  const rows = apiRowsFor(model, entry)?.sort((a, b) => tokenTotal(b) - tokenTotal(a))
  const api = model.apiUsage
  const modelNames = new Map(model.settings.data?.catalog.models.filter(({ providerID }) => providerID === entry.providerId)
    .map(({ id, name }) => [id, name]))
  return [
    h.p([h.Class("usage-tracker__reading")], ["Tokens recorded by this Svipper instance"]),
    ...(rows === undefined ? [h.p([h.Class("usage-tracker__reading")], [api.loading ? "Loading usage…" : "Usage unavailable."])] : [
      h.dl([h.Class("usage-tracker__totals")], [
        h.dt([], ["Last 30 days"]), h.dd([], [number.format(rows.reduce((sum, { last30Days }) => sum + last30Days, 0))]),
        h.dt([], ["All time"]), h.dd([], [number.format(rows.reduce((sum, row) => sum + tokenTotal(row), 0))]),
      ]),
      ...(rows.length === 0 ? [h.p([h.Class("usage-tracker__reading")], ["No usage recorded yet."])] : [
        h.ul([h.Class("usage-tracker__models"), h.AriaLabel("Tokens by model"), h.Role("list")], rows.map((row) => {
          const selected = selection?.providerID === row.providerId && selection.id === row.modelId
          return h.li([h.Key(row.modelId), h.Class("usage-tracker__window-line")], [
            h.span([h.Class(selected ? "usage-tracker__label" : ""), h.Title(row.modelId)],
              [modelNames.get(row.modelId) ?? row.modelId]),
            h.span([h.Class("usage-tracker__token-count"), h.Title(`${number.format(row.chats)} chats`)], [number.format(tokenTotal(row))]),
          ])
        })),
      ]),
    ]),
    ...(api.failed && rows !== undefined ? [h.p([h.Class("usage-tracker__reading"), h.Role("status")], ["Could not refresh usage."])] : []),
  ]
}

const goUsageDetails = ({ goUsage: go }: Model, h: HtmlBuilder<Message>): readonly Html[] => {
  const { data } = go
  return [
    ...(data === null ? [h.p([h.Class("usage-tracker__reading")], [go.loading ? "Loading allowance…" : "Allowance unavailable."])] :
      windows.map(([key, label]) => {
        const window = data[key]
        return h.div([h.Class("usage-tracker__window"), h.Key(key)], [
          h.div([h.Class("usage-tracker__window-line")], [
            h.span([], [label]), h.span([], [window.limited ? "Limit reached" : `${percentage.format(window.percent / 100)} used`]),
          ]),
          h.progress([
            h.Class("usage-tracker__meter"), h.Max("100"), h.Value(String(Math.min(100, Math.max(0, window.percent)))),
            h.AriaLabel(`${label} allowance used`),
          ], []),
          h.small([h.Class("usage-tracker__reading")], [`Resets ${resetTime.format(window.resetsAt)}`]),
        ])
      })),
    ...(go.failed && data !== null ? [h.p([h.Class("usage-tracker__reading"), h.Role("status")], ["Could not update allowance."])] : []),
    h.button([
      h.Class("button button--compact"), h.Type("button"), h.Disabled(go.loading), h.OnClick(Message.RefreshGoUsage()),
    ], [go.loading ? "Refreshing…" : "Refresh allowance"]),
  ]
}

const trackerReading = (model: Model, tracker: Tracker) => {
  if (tracker.kind === "chatgpt") return "View usage"
  if (tracker.kind === "go") return model.goUsage.data === null ? model.goUsage.loading ? "Loading…" : "Unavailable"
    : `${percentage.format(model.goUsage.data.rolling.percent / 100)} used`
  const rows = apiRowsFor(model, tracker)
  return rows === undefined ? model.apiUsage.loading ? "Loading…" : "Unavailable"
    : `${compact.format(rows.reduce((sum, row) => sum + tokenTotal(row), 0))} tokens`
}

export const providerUsageView = (
  model: Model, placement: "header" | "chat", selection: OpenCodeModel | null, h: HtmlBuilder<Message>,
): Html => {
  const trackers = trackersFor(model)
  const active = trackers.find(({ providerId, active }) => active && providerId === selection?.providerID)
  const primary = active ?? (placement === "header" ? trackers[0] : undefined)
  if (primary === undefined) return null
  const readings = placement === "header" ? [primary, ...trackers.filter((entry) => entry !== primary)] : [primary]
  return hoverDropdown({
    id: `provider-usage-${placement}`, label: `${primary.label} ${primary.kind === "api" ? "token" : "subscription"} usage`,
    className: `usage-tracker usage-tracker--${placement}`,
    disclosureContent: [
      h.span([h.Class("usage-tracker__label")], [primary.label]),
      h.span([h.Class("usage-tracker__reading")], [trackerReading(model, primary)]),
    ],
    content: [
      ...readings.map((entry) => h.section([
        h.Key(JSON.stringify([entry.kind, entry.providerId, entry.accountId])), h.Class("usage-tracker__entry"), h.AriaLabel(entry.label),
      ], [
        h.strong([h.Class("usage-tracker__label")], [entry.label]),
        ...(entry.account === "" ? [] : [h.span([h.Class("usage-tracker__reading")], [entry.account])]),
        ...(entry.kind === "chatgpt" ? [h.a([
          h.Class("usage-tracker__link"), h.Href(chatGptUsageUrl), h.Target("_blank"), h.Rel("noopener noreferrer"),
        ], ["Manage usage"])] : entry.kind === "go" ? goUsageDetails(model, h) : apiUsageDetails(model, entry, selection, h)),
      ])),
      ...(readings.some(({ kind }) => kind === "api") ? [h.button([
        h.Class("button button--compact usage-tracker__refresh"), h.Type("button"), h.Disabled(model.apiUsage.loading),
        h.OnClick(Message.RefreshApiUsage()),
      ], [model.apiUsage.loading ? "Refreshing…" : "Refresh token totals"])] : []),
    ],
  }, h)
}
