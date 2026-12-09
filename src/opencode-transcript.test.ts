import { expect, test } from "bun:test"
import type { OpenCode } from "@opencode/sdk"

import { readChatTranscript, readFinalReply } from "./opencode-transcript"

type List = OpenCode.Interface["message"]["list"]
type Message = Awaited<ReturnType<List>>["data"][number]
type Assistant = Extract<Message, { type: "assistant" }>

const user = (id: string): Message => ({ type: "user", id, text: "Fixture input", time: { created: 1 } })
const assistant = (id: string, ...content: Assistant["content"]): Assistant => ({
  type: "assistant", id, agent: "build", model: { id: "fixture", providerID: "fixture" }, time: { created: 2 }, content,
})
const pages = (first: Message[], second: Message[]) => {
  const list: List = async (input) => {
    if (input.cursor === undefined) {
      expect(input.order).toBe("desc")
      return { data: first, cursor: { next: "older" } }
    }
    expect(input).not.toHaveProperty("order")
    return { data: second, cursor: {} }
  }
  return { message: { list } }
}

test("reads a paginated turn with reasoning, tool results, progress and a separate final answer", async () => {
  const firstId = "msg_svipper_chat_1"
  const secondId = "msg_svipper_chat_2"
  const client = pages([
    assistant("final", { type: "text", text: "Final answer" }),
    assistant("step", { type: "reasoning", text: "Plan the check" }, { type: "text", text: "Checking the fixture" }, {
      type: "tool", id: "read", name: "read", time: { created: 2 },
      state: { status: "completed", input: { path: "fixture.txt" }, content: [{ type: "text", text: "fixture contents" }] },
    }),
  ], [user(secondId), assistant("older", { type: "text", text: "Old answer" }), user(firstId)])
  const signal = new AbortController().signal
  const turns = await readChatTranscript(client, "session", "task", "chat", secondId, signal)
  expect(turns.map((turn) => turn.turnId)).toEqual([2])
  expect(turns[0]?.outputs).toMatchObject([
    { type: "reasoning", text: "Plan the check" }, { type: "text", text: "Checking the fixture", final: false },
    { type: "tool", name: "read", output: ["fixture contents"], status: "completed" },
    { type: "text", text: "Final answer", final: true },
  ])
  expect(await readFinalReply(client, "session", secondId, signal)).toBe("Final answer")
  expect(await readFinalReply(client, "session", firstId, signal)).toBe("Old answer")
})

test("keeps resumed Improve attempts with their original turn and shows tool failures without a final reply", async () => {
  const firstId = "msg_svipper_improve_4"
  const resumedId = `${firstId}_b21958d2-8c2d-4486-ac7c-69cf105dea91`
  const client = pages([
    assistant("tool", { type: "text", text: "Attempting the check" }, {
      type: "tool", id: "check", name: "shell", time: { created: 3 },
      state: { status: "error", input: { command: "check" }, error: { type: "fixture", message: "Check failed" },
        content: [{ type: "text", text: "Error output" }] },
    }), user(resumedId),
  ], [assistant("old", { type: "reasoning", text: "Earlier reasoning" }), user(firstId)])
  const signal = new AbortController().signal
  const turns = await readChatTranscript(client, "session", "improve", "chat", undefined, signal)
  expect(turns.map(({ turnId, inputId }) => [turnId, inputId])).toEqual([[4, firstId], [4, resumedId]])
  expect(turns[1]?.outputs).toMatchObject([
    { type: "text", final: false }, { type: "tool", error: "Check failed", output: ["Error output"] },
  ])
  expect(await readFinalReply(client, "session", resumedId, signal)).toBe("")
})
