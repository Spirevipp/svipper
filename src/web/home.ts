import type { HtmlBuilder } from "foldkit/html"
import { pageEnabled, setupEnabled } from "./access"
import { Message, type Model } from "./model"
import { directory, workspaces, type HomeGroup } from "./workspaces"

export function homeView(model: Model, h: HtmlBuilder<Message>) {
  const showSetup = setupEnabled() && !model.setup.dismissed && model.loadState === "ready" && model.tasks.length === 0
  return h.main([h.Key("home"), h.Class("app__page workspace home"), h.AriaLabel("Home")], [
    h.div([h.Class("home__intro")], [
      h.div([h.Class("home__overview")], [
        h.h1([h.Class("home__title")], [directory.name]),
        h.p([h.Class("home__summary")], [directory.description]),
        ...(showSetup ? [h.button([
          h.Class("button home__setup"), h.Type("button"), h.OnClick(Message.OpenedSetup()),
        ], ["Start setup"])] : []),
      ]),
      h.svg([h.Class("home__diagram"), h.AriaHidden(true), h.Xmlns("http://www.w3.org/2000/svg"), h.ViewBox("0 0 256 112")], [
        h.path([h.Class("home__edges"), h.D("M24 56H232M24 56C64 56 48 20 88 20H168C208 20 192 56 232 56M88 20C128 20 128 92 168 92H208M88 56C128 56 128 20 168 20")]),
        ...[[24,56],[88,20],[88,56],[168,20],[168,92],[208,92],[232,56]].map(([x,y]) =>
          h.path([h.Class("home__node"), h.D(`M${x} ${y}m-6 0a6 6 0 1 0 12 0a6 6 0 1 0 -12 0`)])),
      ]),
    ]),
    ...directory.groups.map(group => workspaceGroup(group, h)),
  ])
}

function workspaceGroup(group: HomeGroup, h: HtmlBuilder<Message>) {
  const visible = group.pages.filter(pageEnabled)
  if (!visible.length) return null
  return h.section([h.Key(group.title), h.Class("home__group"), h.AriaLabel(group.title)], [
    h.h2([h.Class("home__heading")], [group.title]),
    h.div([h.Class("home__links")], visible.map(page => {
      const { label, icon, description, note } = workspaces[page]
      return h.a([
        h.Key(page), h.Class("home__link"), h.Href("/" + page), h.DataAttribute("workspace-link", ""),
        h.AriaLabel(label), h.AriaDescribedBy("description-" + page),
      ], [
        h.svg([h.Class("home__icon"), h.AriaHidden(true), h.Xmlns("http://www.w3.org/2000/svg"), h.ViewBox("0 0 24 24")], [
          h.path([h.D(icon)]),
        ]),
        h.span([h.Class("home__copy")], [
          h.span([h.Class("home__label")], [label]),
          h.span([h.Class("home__description"), h.Id("description-" + page)], [
            ...(note ? [h.span([h.Class("home__note")], [note + " · "])] : []), description,
          ]),
        ]),
        h.svg([h.Class("home__arrow"), h.AriaHidden(true), h.Xmlns("http://www.w3.org/2000/svg"), h.ViewBox("0 0 24 24")], [
          h.path([h.D("M4 12h15m-6-6 6 6-6 6")]),
        ]),
      ])
    })),
  ])
}
