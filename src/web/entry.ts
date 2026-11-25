import { Runtime, Subscription } from "foldkit"

import { improveSubscriptions } from "./improve"
import { Flags, flags, init, Message, Model, update, view } from "./main"
import { settingsSubscriptions } from "./settings"
import "./style.css"

const application = Runtime.makeApplication({
  Model,
  Flags,
  init,
  update,
  view,
  subscriptions: Subscription.aggregate(improveSubscriptions, settingsSubscriptions),
  container: document.getElementById("root"),
  devTools: { Message },
})

Runtime.run(application, { flags })
