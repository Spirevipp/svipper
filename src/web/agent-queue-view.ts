import type { Html, HtmlBuilder } from "foldkit/html"

type QueueRow<M> = {
  id: number
  name: string
  title: string
  prompt: string
  status: string
  selected?: boolean
  open?: M
  cancel: M
}

type Actions<M> = {
  id: string
  heading: string
  busy: boolean
  readOnly?: boolean
  target: number | null
  drag: (id: number) => M
  end: M
  enter: (id: number) => M
  leave: (id: number) => M
  drop: (target: number) => M
  move: (id: number, target: number) => M
}

export function agentQueueView<M>(rows: readonly QueueRow<M>[], actions: Actions<M>, h: HtmlBuilder<M>): Html {
  if (!rows.length) return null
  const heading = actions.id + "-heading"
  return h.section([h.Key(actions.id), h.Class("panel tasks__group"), h.AriaLabelledBy(heading)], [
    h.div([h.Class("panel__heading tasks__heading")], [h.h2([h.Id(heading), h.Class("panel__title")], [actions.heading])]),
    h.ul([h.Class("tasks__list"), h.Role("list")], rows.map((row, index) => {
      const move = (label: string, glyph: string, target: number | undefined) => h.button([
        h.Class("button button--compact"), h.Type("button"), h.AriaLabel(`Move ${row.name} ${label}`),
        h.Disabled(target === undefined || actions.busy), h.OnClick(actions.move(row.id, target ?? row.id)),
      ], [glyph])
      return h.li([
        h.Key(String(row.id)), h.Class(`tasks__task tasks__queue-row improve__queue-row${actions.target === row.id ? " improve__queue-row--target" : ""}`),
        ...(actions.readOnly || rows.length < 2 ? [] : [
          h.AllowDrop(), h.OnDragEnter(actions.enter(row.id)), h.OnDragLeave(actions.leave(row.id)), h.OnDrop(actions.drop(row.id)),
        ]),
      ], [
        ...(actions.readOnly || rows.length < 2 ? [] : [h.span([
          h.Class("improve__queue-grip"), h.Draggable(!actions.busy), h.AriaHidden(true),
          h.OnDragStart(actions.drag(row.id)), h.OnDragEnd(actions.end),
        ], ["⠿"])]),
        h.button([
          h.Class("tasks__task-button"), h.Type("button"), h.Disabled(row.open === undefined),
          ...(row.selected ? [h.AriaCurrent("true")] : []),
          ...(row.open === undefined ? [] : [h.OnClick(row.open)]),
        ], [
          h.span([h.Class("tasks__task-title"), h.Title(row.prompt)], [row.title]),
          h.span([h.Class("tasks__queue-state")], [row.status]),
        ]),
        ...(actions.readOnly || rows.length < 2 ? [] : [move("up", "↑", rows[index - 1]?.id), move("down", "↓", rows[index + 1]?.id)]),
        actions.readOnly ? null : h.button([h.Class("button button--compact"), h.Type("button"), h.Disabled(actions.busy), h.OnClick(row.cancel)], ["Cancel"]),
      ])
    })),
  ])
}
