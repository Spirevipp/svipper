import type { OpenCode } from "@opencode/sdk"

import type { ChatKind, ChatOutput, ChatTranscript } from "./api"

type Message = Awaited<ReturnType<OpenCode.Interface["message"]["list"]>>["data"][number]
type Assistant = Extract<Message, { type: "assistant" }>
type TranscriptClient = Pick<OpenCode.Interface, "message">

async function* history(client: TranscriptClient, sessionID: string, signal: AbortSignal) {
  let cursor: string | undefined
  do {
    const page = await client.message.list({
      sessionID, limit: 50, ...(cursor === undefined ? { order: "desc" as const } : { cursor }),
    }, { signal })
    yield* page.data
    cursor = page.cursor.next ?? undefined
  } while (cursor !== undefined)
}

const finalStep = (newestFirst: readonly Assistant[]) => {
  for (const { id, content } of newestFirst) {
    const after = content.findLastIndex(({ type }) => type === "tool") + 1
    const text = content.slice(after).flatMap((part) => part.type === "text" ? [part.text] : []).join("\n\n").trim()
    if (text !== "") return { id, after, text }
    if (after > 0) break
  }
  return undefined
}

export const readFinalReply = async (client: TranscriptClient, sessionID: string, inputId: string, signal: AbortSignal) => {
  const steps: Assistant[] = []
  for await (const message of history(client, sessionID, signal)) {
    if (message.id === inputId) return finalStep(steps)?.text ?? ""
    if (message.type === "user") steps.length = 0
    if (message.type === "assistant") steps.push(message)
  }
  return ""
}

const turnOutputs = (steps: readonly Assistant[]): readonly ChatOutput[] => {
  const final = finalStep(steps.toReversed())
  return steps.flatMap((step) => step.content.map((part, index): ChatOutput => {
    const id = `${step.id}:${part.type === "tool" ? `tool:${part.id}` : index}`
    if (part.type === "reasoning") return { type: part.type, id, text: part.text }
    if (part.type === "text") return { type: part.type, id, text: part.text, final: final?.id === step.id && index >= final.after }
    const { state } = part
    const output = state.status === "completed" || state.status === "error"
      ? (state.content ?? []).map((entry) => entry.type === "text" ? entry.text : `${entry.name ?? entry.mime}\n${entry.uri}`)
      : state.status === "running" && typeof state.metadata.output === "string" ? [state.metadata.output] : []
    return {
      type: "tool", id, name: part.name, status: state.status,
      input: typeof state.input === "string" ? state.input : JSON.stringify(state.input, null, 2),
      output, error: state.status === "error" ? state.error.message : null,
    }
  }))
}

export const readChatTranscript = async (
  client: TranscriptClient, sessionID: string, kind: ChatKind, chatId: string, from: string | undefined, signal: AbortSignal,
): Promise<ChatTranscript> => {
  const prefix = kind === "improve" ? "msg_svipper_improve_" : `msg_svipper_${chatId}_`
  const turns: ChatTranscript[number][] = []
  let steps: Assistant[] = []
  for await (const message of history(client, sessionID, signal)) {
    if (message.type === "assistant") steps.push(message)
    if (message.type !== "user") continue
    if (message.id.startsWith(prefix)) {
      // A resumed Improve run appends a UUID to the numeric run ID.
      const token = message.id.slice(prefix.length).split("_", 1)[0]
      const turnId = Number(token)
      if (token === String(turnId) && Number.isSafeInteger(turnId) && turnId > 0) {
        turns.push({ inputId: message.id, turnId, outputs: turnOutputs(steps.reverse()) })
      }
    }
    if (message.id === from) break
    steps = []
  }
  return turns.reverse()
}
