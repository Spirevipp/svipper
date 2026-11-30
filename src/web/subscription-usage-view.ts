import type { Html, HtmlBuilder } from "foldkit/html"

import { openAiProviderId, openCodeGoProviderId, type OpenCodeModel } from "../api"
import { hoverDropdown } from "./hover-dropdown"
import { Message, type Model } from "./model"

const chatGptUsageUrl = "https://chatgpt.com/settings/usage"
const percentage = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 })
const resetTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" })
const windows = [["rolling", "5-hour"], ["weekly", "Weekly"], ["monthly", "Monthly"]] as const

export const subscriptionTrackers = (model: Pick<Model, "settings" | "goUsage">) => {
  const providers = model.settings.data?.catalog.providers ?? []
  const chatGpt = providers.find(({ id }) => id === openAiProviderId)?.subscription
  const trackers = chatGpt?.connected ? chatGpt.accounts.filter(({ needsAuth }) => !needsAuth).map((account) => ({
    id: account.id, providerId: openAiProviderId, label: "ChatGPT", account: account.label,
    active: chatGpt.active && account.active,
  })) : []
  if (model.goUsage.data !== null || providers.some(({ id, connection }) =>
    id === openCodeGoProviderId && connection.active && connection.connected)) {
    trackers.push({ id: openCodeGoProviderId, providerId: openCodeGoProviderId, label: "OpenCode Go", account: "", active: true })
  }
  return trackers
}

const activeTracker = (trackers: ReturnType<typeof subscriptionTrackers>, selection: OpenCodeModel | null) =>
  trackers.find(({ providerId, active }) => active && providerId === selection?.providerID)

export const subscriptionUsageView = (
  model: Model, placement: "header" | "chat", selection: OpenCodeModel | null, h: HtmlBuilder<Message>,
): Html => {
  const trackers = subscriptionTrackers(model)
  const primary = activeTracker(trackers, selection) ?? (placement === "header" ? trackers[0] : undefined)
  if (primary === undefined) return null
  const go = model.goUsage
  const readings = placement === "header" ? trackers : [primary]
  const primaryValue = primary.providerId === openAiProviderId ? "View usage" : go.data !== null
    ? `${percentage.format(go.data.rolling.percent / 100)} used` : go.loading ? "Loading…" : "Unavailable"

  return hoverDropdown({
    id: `subscription-usage-${placement}`, label: `${primary.label} subscription usage`, className: `usage-tracker usage-tracker--${placement}`,
    disclosureContent: [h.span([h.Class("usage-tracker__label")], [primary.label]), h.span([h.Class("usage-tracker__reading")], [primaryValue])],
    content: readings.map((entry) => h.section([h.Key(entry.id), h.Class("usage-tracker__entry"), h.AriaLabel(entry.label)], [
      h.strong([h.Class("usage-tracker__label")], [entry.label]),
      ...(entry.account === "" ? [] : [h.span([h.Class("usage-tracker__reading")], [entry.account])]),
      ...(entry.providerId === openAiProviderId ? [h.a([
        h.Class("usage-tracker__link"), h.Href(chatGptUsageUrl), h.Target("_blank"), h.Rel("noopener noreferrer"),
      ], ["Manage usage"])] : [
        ...(go.data === null ? [h.p([h.Class("usage-tracker__reading")], [go.loading ? "Loading allowance…" : "Allowance unavailable."])] :
          windows.map(([key, label]) => {
            const window = go.data![key]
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
        ...(go.failed && go.data !== null ? [h.p([h.Class("usage-tracker__reading"), h.Role("status")], ["Could not update allowance."])] : []),
        h.button([
          h.Class("button button--compact"), h.Type("button"), h.Disabled(go.loading), h.OnClick(Message.RefreshGoUsage()),
        ], [go.loading ? "Refreshing…" : "Refresh allowance"]),
      ]),
    ])),
  }, h)
}
