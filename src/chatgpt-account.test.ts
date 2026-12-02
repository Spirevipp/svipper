import { Database } from "bun:sqlite"
import { expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { chatGptAccountEmails } from "./chatgpt-account"

test("returns only display email addresses for the matching ChatGPT sign-ins", async () => {
  const dir = await mkdtemp(join(tmpdir(), "svipper-account-test-"))
  const path = join(dir, "test.sqlite")
  const access = (claims: object) => `header.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`
  try {
    using db = new Database(path)
    db.run("CREATE TABLE credential (id TEXT, integration_id TEXT, value TEXT)")
    const insert = db.prepare("INSERT INTO credential VALUES (?, ?, ?)")
    const profile = { email: "first@example.org" }
    insert.run("first", "openai", JSON.stringify({ type: "oauth", access: access({ "https://api.openai.com/profile": profile }) }))
    insert.run("second", "openai", JSON.stringify({ type: "oauth", access: access({ email: "second@example.org" }) }))
    insert.run("opaque", "openai", JSON.stringify({ type: "oauth", access: "opaque" }))
    insert.run("invalid", "openai", JSON.stringify({ type: "oauth", access: access({ email: { private: true } }) }))
    insert.run("key", "openai", JSON.stringify({ type: "key", access: access(profile) }))
    insert.run("other", "another-provider", JSON.stringify({ type: "oauth", access: access(profile) }))
    expect([...chatGptAccountEmails(path)]).toEqual([["first", "first@example.org"], ["second", "second@example.org"]])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
