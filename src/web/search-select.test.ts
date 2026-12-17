import { expect, test } from "bun:test"
import { Option } from "effect"
import { Scene } from "foldkit/test"

import { Message } from "./model"
import { MountSearchSelect, searchSelect, type SearchSelectMessage } from "./search-select"

test("compact search labels the trigger and describes the current choice after selection", () => {
  type Event = SearchSelectMessage | { _tag: "Choose"; value: string }
  Scene.scene<string, Event>({
    update: (model, event) => ({ model: event._tag === "Choose" ? event.value : model }),
    view: (value, h) => searchSelect<Event>({
      id: "project", label: "Projects", compact: true, value,
      options: [{ value: "one", label: "One" }, { value: "two", label: "Two" }],
      onChange: value => ({ _tag: "Choose", value }),
    }, h),
  }, Scene.given("one"), Scene.Mount.resolve(MountSearchSelect, Message.MountedSearchSelect()),
  Scene.click("#project-options-1"), Scene.tap(({ html }) => {
    const [trigger] = Scene.findAll(html, "button")
    expect(Option.getOrThrow(Scene.attr(trigger!, "aria-label"))).toBe("Search projects")
    expect(Option.getOrThrow(Scene.attr(trigger!, "aria-describedby"))).toBe("project-value")
    expect(Scene.textContent(Scene.findAll(html, "#project-value")[0]!)).toBe("Two")
  }))
})
