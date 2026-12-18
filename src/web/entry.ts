import { startWithFeatures } from "./access"
import { BrowserKeyValueStore } from "@effect/platform-browser"
import { Effect } from "effect"
import { Runtime, Subscription } from "foldkit"

import { chatTranscriptSubscriptions } from "./chat-transcript"
import { graphSubscriptions } from "./graph-preview"
import { improveSubscriptions } from "./improve"
import { Flags, flags, init, Message, Model, update, view } from "./main"
import { navigationSubscriptions } from "./navigation"
import { settingsSubscriptions } from "./settings"
import { browserResources } from "./services"
import { providerUsageSubscriptions } from "./provider-usage"
import { chatSubscriptions } from "./threads"
import { themeSubscriptions } from "./theme"
import "./style.css"
import "./home.css"
import "./help.css"

const application = Runtime.makeApplication({
  Model,
  Flags,
  init,
  update,
  view,
  subscriptions: Subscription.aggregate(navigationSubscriptions, graphSubscriptions, improveSubscriptions, settingsSubscriptions, chatSubscriptions, chatTranscriptSubscriptions, themeSubscriptions, providerUsageSubscriptions),
  resources: browserResources,
  container: document.getElementById("root"),
  devTools: { Message },
})

void startWithFeatures(() => Runtime.run(application, { flags: flags.pipe(Effect.provide(BrowserKeyValueStore.layerLocalStorage)) }))
