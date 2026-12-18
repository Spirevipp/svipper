import { modes } from "./access"
import { Effect, Stream } from "effect"
import { Command, Subscription } from "foldkit"

import { Message, type Model } from "./model"
import { BrowserApi } from "./services"

export const FetchProviderUsage = Command.define("FetchProviderUsage", {
  messages: [Message.ReceivedProviderUsage, Message.FailedProviderUsage],
  execute: BrowserApi.use((client) => client.chatUsage.providerTokens()).pipe(
    Effect.timeout("8 seconds"), Effect.map((data) => Message.ReceivedProviderUsage({ data })),
    Effect.catch(() => Effect.succeed(Message.FailedProviderUsage())),
  ),
})

export const providerUsageSubscriptions = Subscription.make<Model, Message>()((entry) => ({
  providerUsage: entry({}, {
    modelToDependencies: () => ({}),
    dependenciesToStream: () => !modes.agents ? Stream.empty : Stream.tick("30 seconds").pipe(Stream.drop(1), Stream.map(Message.RefreshProviderUsage)),
  }),
}))
