import { Effect, Schema, Stream } from "effect"
import { Command, Subscription } from "foldkit"

import { builtInOpenCodeProviderId, openCodeGoProviderId } from "../api"
import { Message, type Model } from "./model"
import { BrowserApi } from "./services"

export const goConnectionKey = (settings: Model["settings"]) => {
  const connections = settings.data?.catalog.providers.filter(({ id, connection }) =>
    (id === builtInOpenCodeProviderId || id === openCodeGoProviderId) && connection.active && connection.connected,
  ) ?? []
  return connections.length === 0 ? null : JSON.stringify(connections.map(({ id, connection }) => [
    id, connection.accounts.find(({ active }) => active)?.id ?? null,
  ]))
}

export const FetchGoUsage = Command.define("FetchGoUsage", {
  args: { version: Schema.Int },
  messages: [Message.ReceivedGoUsage, Message.FailedGoUsage],
  execute: ({ version }) => BrowserApi.use((client) => client.settings.goUsage()).pipe(
    Effect.timeout("10 seconds"), Effect.map((data) => Message.ReceivedGoUsage({ version, data })),
    Effect.catch(() => Effect.succeed(Message.FailedGoUsage({ version }))),
  ),
})

export const FetchApiUsage = Command.define("FetchApiUsage", {
  messages: [Message.ReceivedApiUsage, Message.FailedApiUsage],
  execute: BrowserApi.use((client) => client.chatUsage.apiTokens()).pipe(
    Effect.timeout("8 seconds"), Effect.map((data) => Message.ReceivedApiUsage({ data })),
    Effect.catch(() => Effect.succeed(Message.FailedApiUsage())),
  ),
})

export const subscriptionUsageSubscriptions = Subscription.make<Model, Message>()((entry) => ({
  goUsage: entry({ active: Schema.Boolean }, {
    modelToDependencies: ({ goUsage }) => ({ active: goUsage.connection !== null }),
    dependenciesToStream: ({ active }) => active
      ? Stream.tick("5 minutes").pipe(Stream.drop(1), Stream.map(Message.RefreshGoUsage)) : Stream.empty,
  }),
  apiUsage: entry({}, {
    modelToDependencies: () => ({}),
    dependenciesToStream: () => Stream.tick("30 seconds").pipe(Stream.drop(1), Stream.map(Message.RefreshApiUsage)),
  }),
}))
