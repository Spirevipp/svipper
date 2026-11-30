import { BrowserKeyValueStore } from "@effect/platform-browser"
import { Effect } from "effect"
import { Runtime, Subscription } from "foldkit"

import { graphSubscriptions } from "./graph-preview"
import { improveSubscriptions } from "./improve"
import { Flags, flags, init, Message, Model, update, view } from "./main"
import { settingsSubscriptions } from "./settings"
import { browserResources } from "./services"
import { subscriptionUsageSubscriptions } from "./subscription-usage"
import { chatSubscriptions } from "./threads"
import { themeSubscriptions } from "./theme"
import "./style.css"
import "./improve-queue.css"

const application = Runtime.makeApplication({
  Model,
  Flags,
  init,
  update,
  view,
  subscriptions: Subscription.aggregate(graphSubscriptions, improveSubscriptions, settingsSubscriptions, chatSubscriptions, themeSubscriptions, subscriptionUsageSubscriptions),
  resources: browserResources,
  container: document.getElementById("root"),
  devTools: { Message },
})

Runtime.run(application, { flags: flags.pipe(Effect.provide(BrowserKeyValueStore.layerLocalStorage)) })
