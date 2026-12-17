import { expect, test } from "bun:test"
import { Scene } from "foldkit/test"

import { agentQueueView } from "./agent-queue-view"
import { chatMessageList } from "./chat-message-list"
import { chatWorkspace } from "./chat-workspace"

test("an embedded queue can reorder and cancel jobs using its own messages", () => {
  type Event = { _tag: "Move"; id: number; target: number } | { _tag: "Cancel"; id: number } | { _tag: "Idle" }
  const idle = { _tag: "Idle" } as const
  Scene.scene<number[], Event>({
    update: (model, event) => {
      if (event._tag === "Cancel") return { model: model.filter(id => id !== event.id) }
      if (event._tag === "Move") return {
        model: model.map(id => id === event.id ? event.target : id === event.target ? event.id : id),
      }
      return { model }
    },
    view: (ids, h) => chatWorkspace<Event>({
      id: "jobs", embedded: true, title: "Jobs", listLabel: "Job list", query: "", searchLabel: "Search jobs",
      onSearch: () => idle, onToggleList: idle,
      groups: [agentQueueView<Event>(ids.map(id => ({
        id, name: String(id), title: String(id), prompt: String(id), status: "Queued", cancel: { _tag: "Cancel", id },
      })), {
        id: "queue", heading: "Queue", busy: false, target: null,
        drag: () => idle, end: idle, enter: () => idle, leave: () => idle, drop: () => idle,
        move: (id, target) => ({ _tag: "Move", id, target }),
      }, h)],
    }, h),
  }, Scene.given([1, 2]), Scene.click(Scene.role("button", { name: "Move 2 up" })),
  Scene.tap(({ html }) => {
    expect(html.sel).toBe("section")
    expect(Scene.findAll(html, ".tasks__task-title").map(item => Scene.textContent(item))).toEqual(["2", "1"])
  }), Scene.click(Scene.first(Scene.all.role("button", { name: "Cancel" }))),
  Scene.tap(({ html }) => {
    expect(Scene.findAll(html, ".tasks__task-title").map(item => Scene.textContent(item))).toEqual(["1"])
  }))
})

test("answered messages retain activity without duplicating the final reply", () => {
  Scene.scene<null, never>({
    update: model => ({ model }),
    view: (_, h) => chatMessageList([
      { id: 1, role: "user", text: "Question", turnState: "answered" },
      { id: 2, role: "assistant", text: "Answer" },
    ], [{ inputId: "input", turnId: 1, outputs: [
      { type: "text", id: "a", text: "Progress", final: false },
      { type: "text", id: "b", text: "Answer", final: true },
    ] }], h),
  }, Scene.given(null), Scene.tap(({ html }) => {
    expect(Scene.findAll(html, "p").map(item => Scene.textContent(item))).toEqual(["Question", "Progress", "Answer"])
  }))
})
