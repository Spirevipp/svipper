import type { Html, HtmlBuilder } from "foldkit/html"

import { openAiProviderId, openCodeGoProviderId, type OpenCodeModel, type OpenCodeProvider, type ProviderTokenUsage } from "../api"
import { hoverDropdown } from "./hover-dropdown"
import type { Message, Model } from "./model"

const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 })
const number = new Intl.NumberFormat()
const zero = { last7Days: 0, last30Days: 0, allTime: 0 }
type Counts = typeof zero
type Usage = Model["providerUsage"]

const configured = (provider: OpenCodeProvider, hasModels: boolean) => hasModels
  || provider.connection.connected || provider.connection.active || provider.subscription?.connected === true || provider.subscription?.active === true

const summarize = (provider: OpenCodeProvider, data: ProviderTokenUsage) => {
  const rows = data.filter(({ providerId }) => providerId === provider.id)
  const total = rows.reduce(({ last7Days, last30Days, allTime }, row) => ({
    last7Days: last7Days + row.last7Days, last30Days: last30Days + row.last30Days, allTime: allTime + row.allTime,
  }), zero)
  const subscription = rows.find(({ kind }) => kind === "subscription")
  const { connection } = provider
  const hasSubscription = provider.id === openCodeGoProviderId || provider.subscription?.connected === true
    || provider.subscription?.removable === true || connection.accounts.some(({ method }) => method === "oauth")
    || connection.activeMethod === "oauth" || subscription !== undefined
  const api = rows.find(({ kind }) => kind === "api")
  const hasApi = api !== undefined || provider.id !== openCodeGoProviderId && (
    connection.activeMethod === "key" || connection.activeMethod === "env"
    || connection.accounts.some(({ method }) => method === "key")
    || connection.connected && connection.accounts.length === 0 && connection.activeMethod === undefined
  )
  const other = rows.find(({ kind }) => kind === "unattributed")
  const lines: readonly { label: string; counts: Counts }[] = hasSubscription ? [
    ...(hasApi ? [{ label: "API", counts: api ?? zero }] : []),
    { label: "Subscription", counts: subscription ?? zero },
    ...(other === undefined ? [] : [{ label: "Other", counts: other }]),
  ] : []
  return { total, lines }
}

const reading = (usage: Usage, count: number, format: Intl.NumberFormat) => usage.data === null ? "—" : format.format(count)

export const providerUsageView = (
  model: Model, placement: "header" | "chat", selection: OpenCodeModel | null, h: HtmlBuilder<Message>,
): Html => {
  const catalog = model.settings.data?.catalog
  const providersWithModels = new Set(catalog?.models.map(({ providerID }) => providerID))
  const usage = model.providerUsage
  const providers = (catalog?.providers ?? []).filter((provider) => configured(provider, providersWithModels.has(provider.id)))
  const active = providers.find(({ id }) => id === selection?.providerID)
  const primary = active ?? (placement === "header" ? providers[0] : undefined)
  if (primary === undefined) return null

  const { total } = summarize(primary, usage.data ?? [])
  return hoverDropdown({
    id: `provider-usage-${placement}`, label: `${primary.name} token usage`,
    className: `usage-tracker usage-tracker--${placement}`,
    disclosureContent: [
      h.span([h.Class("usage-tracker__label")], [primary.name]),
      h.span([h.Class("usage-tracker__reading")], [
        usage.data === null ? "—" : `${compact.format(total.last7Days)} tokens`,
      ]),
    ],
    content: [
      h.p([h.Class("usage-tracker__period")], ["Last 7 days"]),
      h.ul([h.Class("usage-tracker__providers"), h.Role("list")], providers.map((provider) => {
        const { total, lines } = summarize(provider, usage.data ?? [])
        return h.li([h.Key(provider.id), h.Class("usage-tracker__provider")], [
          h.div([h.Class("usage-tracker__row")], [
            h.strong([h.Class("usage-tracker__label")], [provider.name]),
            ...(lines.length > 0 ? [] : [h.span([h.Class("usage-tracker__count")], [reading(usage, total.last7Days, number)])]),
          ]),
          ...lines.map(({ label, counts }) => h.div([h.Key(label), h.Class("usage-tracker__row usage-tracker__row--method")], [
            h.span([], [label]), h.span([h.Class("usage-tracker__count")], [reading(usage, counts.last7Days, number)]),
          ])),
        ])
      })),
      ...(usage.failed ? [h.p([h.Class("usage-tracker__period"), h.Role("status")], [
        usage.data === null ? "Usage unavailable" : "Showing last available totals",
      ])] : []),
    ],
  }, h)
}

const subscriptionUsageLinks = new Map([
  [openAiProviderId, { href: "https://chatgpt.com/settings/usage", label: "Manage ChatGPT usage" }],
  [openCodeGoProviderId, { href: "https://opencode.ai/console/go", label: "Manage OpenCode Go usage" }],
])

export const connectionUsageView = (
  provider: OpenCodeProvider, hasModels: boolean, usage: Usage, h: HtmlBuilder<Message>,
): Html => {
  const { total, lines } = summarize(provider, usage.data ?? [])
  if (!configured(provider, hasModels) && total.allTime === 0) return null
  const link = lines.some(({ label }) => label === "Subscription") ? subscriptionUsageLinks.get(provider.id) : undefined
  return h.section([h.Class("connection-card__usage"), h.AriaLabel("Local token usage")], [
    h.div([h.Class("connection-card__method-heading")], [
      h.h3([], ["Local token usage"]),
      ...(link === undefined ? [] : [h.a([
        h.Class("connection-card__usage-link"), h.Href(link.href), h.Target("_blank"), h.Rel("noopener noreferrer"),
      ], [link.label])]),
    ]),
    h.table([h.Class("connection-card__usage-table")], [
      h.thead([], [h.tr([], [
        h.th([], ["Tokens"]), h.th([], ["Last 30 days"]), h.th([], ["All time"]),
      ])]),
      h.tbody([], (lines.length === 0 ? [{ label: "Total", counts: total }] : lines).map(({ label, counts }) => h.tr([h.Key(label)], [
        h.th([], [label]), h.td([], [reading(usage, counts.last30Days, number)]), h.td([], [reading(usage, counts.allTime, number)]),
      ]))),
    ]),
    ...(usage.failed ? [h.p([h.Class("connection-card__hint"), h.Role("status")], [
      usage.data === null ? "Usage unavailable" : "Showing last available totals",
    ])] : []),
  ])
}
