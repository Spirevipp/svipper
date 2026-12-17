import type { Html, HtmlBuilder } from "foldkit/html"
import type { ChatOutput, ChatTranscript } from "../api"

export type ChatHistoryMessage = {
  readonly id: string | number
  readonly role: "user" | "assistant"
  readonly text: string
  readonly turnState?: string | null | undefined
  readonly annotation?: string
  readonly actions?: readonly Html[]
  readonly activity?: { readonly turnId: number; readonly running: boolean; readonly answered: boolean }
}

const outputView = <M>(output: ChatOutput, h: HtmlBuilder<M>): Html => {
  if (output.type === "text") return h.p([h.Key(output.id), h.Class("thread__activity-text")], [output.text])
  if (output.type === "reasoning") return h.div([h.Key(output.id), h.Class("thread__reasoning")], [
    h.strong([h.Class("thread__output-label")], ["Reasoning"]),
    h.p([h.Class("thread__activity-text")], [output.text || "Thinking…"]),
  ])
  const status = { streaming: "Preparing", running: "Running", completed: "", error: "Failed" }[output.status]
  return h.details([h.Key(output.id), h.Class("thread__tool")], [
    h.summary([h.Class("thread__tool-toggle")], [output.name, ...(status === "" ? [] : [` · ${status}`])]),
    h.div([h.Class("thread__tool-body")], [
      ...(output.input === "" ? [] : [
        h.strong([h.Class("thread__output-label")], ["Input"]), h.pre([h.Class("thread__tool-text")], [output.input]),
      ]),
      ...(output.output.length === 0 ? [] : [
        h.strong([h.Class("thread__output-label")], ["Output"]),
        ...output.output.map((text, index) => h.pre([h.Key(String(index)), h.Class("thread__tool-text")], [text])),
      ]),
      ...(output.error === null ? [] : [
        h.strong([h.Class("thread__output-label")], ["Error"]), h.pre([h.Class("thread__tool-text")], [output.error]),
      ]),
    ]),
  ])
}

const activityView = <M>(message: ChatHistoryMessage, turns: ReadonlyMap<number, ChatTranscript>, h: HtmlBuilder<M>): Html => {
  if (message.role !== "user") return null
  const turn = message.activity ?? (typeof message.id === "number" ? {
    turnId: message.id, running: message.turnState === "running", answered: message.turnState === "answered",
  } : undefined)
  if (turn === undefined) return null
  const attempts = turns.get(turn.turnId) ?? []
  const outputs = attempts.flatMap((attempt) => attempt.outputs.filter((output) => {
    if (output.type === "tool") return true
    if (output.type === "reasoning") return output.text !== "" || turn.running
    return output.text !== "" && !(output.final && turn.answered && attempt === attempts.at(-1))
  }))
  if (outputs.length === 0) return null
  // Use a new details element when the run finishes so it closes even if it was open during the run.
  return h.li([h.Key(`activity-${message.id}`), h.Class("thread__activity"), h.AriaLive("off")], [
    h.details([h.Key(turn.running ? "running" : "finished"), ...(turn.running ? [h.Open(true)] : [])], [
      h.summary([h.Class("thread__activity-toggle")], [turn.running ? "Working…" : "Turn activity"]),
      h.div([h.Class("thread__activity-body")], outputs.map((output) => outputView(output, h))),
    ]),
  ])
}

export function chatMessageList<M>(messages: readonly ChatHistoryMessage[], transcript: ChatTranscript, h: HtmlBuilder<M>) {
  const turns = Map.groupBy(transcript, ({ turnId }) => turnId)
  return h.ol([h.Class("thread__messages"), h.Role("list"), h.AriaLive("polite")], messages.flatMap((message) => [
    h.li([h.Key(String(message.id)), h.Class(`thread__message thread__message--${message.role}`)], [
      h.strong([h.Class("thread__sender")], [message.role === "user" ? "You" : "Agent"]),
      h.p([h.Class("thread__text")], [message.text]),
      ...(message.annotation !== undefined ? [h.small([h.Class("thread__message-state")], [message.annotation])] : []),
      ...(message.turnState === "running" || message.turnState === "interrupted"
        ? [h.small([h.Class("thread__message-state")], [message.turnState === "running" ? "Running" : "Stopped"])] : []),
      ...(message.actions === undefined ? [] : [h.div([h.Class("thread__actions")], message.actions)]),
    ]),
    activityView(message, turns, h),
  ]))
}
