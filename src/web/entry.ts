import { Runtime } from "foldkit"

import { Flags, flags, init, Message, Model, update, view } from "./main"
import "./style.css"

const application = Runtime.makeApplication({
  Model,
  Flags,
  init,
  update,
  view,
  container: document.getElementById("root"),
  devTools: { Message },
})

Runtime.run(application, { flags })
