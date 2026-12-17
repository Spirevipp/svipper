import type { HtmlBuilder } from "foldkit/html"

export type HelpTopic = {
  title: string
  summary: string
  sections: readonly (readonly [heading: string, text: string])[]
}

export const helpButton = <M>(id: string, page: string, h: HtmlBuilder<M>) => h.button([
  h.Class("page-help__trigger"), h.Type("button"), h.Popovertarget(id), h.AriaControls(id),
  h.AriaLabel(`Help for ${page}`), h.Title(`Help for ${page}`),
], [h.span([h.AriaHidden(true)], ["?"])])

export const helpPanel = <M>(id: string, topic: HelpTopic, h: HtmlBuilder<M>) => h.section([
  h.Class("page-help"), h.Id(id), h.Popover("auto"), h.AriaLabelledBy(id + "-title"),
], [
  h.div([h.Class("page-help__header")], [
    h.h2([h.Class("page-help__title"), h.Id(id + "-title")], [topic.title]),
    h.button([
      h.Class("page-help__close"), h.Type("button"), h.Popovertarget(id), h.Attribute("popovertargetaction", "hide"),
      h.AriaLabel("Close help"), h.Title("Close help"),
    ], ["×"]),
  ]),
  h.div([h.Class("page-help__body")], [
    h.p([h.Class("page-help__summary")], [topic.summary]),
    ...topic.sections.map(([heading, text]) => h.div([h.Key(heading)], [
      h.h3([h.Class("page-help__heading")], [heading]),
      h.p([h.Class("page-help__text")], [text]),
    ])),
  ]),
])
