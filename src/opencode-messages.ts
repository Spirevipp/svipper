import type { OpenCode } from "@opencode/sdk"

export async function* messagePagesNewestFirst(
  client: Pick<OpenCode.Interface, "message">, sessionID: string, limit: number, signal: AbortSignal,
) {
  let cursor: string | undefined
  do {
    // OpenCode encodes the sort order in the cursor and rejects an explicit order alongside it.
    const page = await client.message.list({
      sessionID, limit, ...(cursor === undefined ? { order: "desc" as const } : { cursor }),
    }, { signal })
    yield page.data
    cursor = page.cursor.next ?? undefined
  } while (cursor !== undefined)
}
