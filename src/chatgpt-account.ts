import { Database } from "bun:sqlite"

// The SDK's account label can be just "OAuth" for migrated sign-ins.
// Read only this instance's ChatGPT subscriptions. Claims are for display only.
export const chatGptAccountEmails = (databasePath: string): Map<string, string> => {
  const emails = new Map<string, string>()
  try {
    using db = new Database(databasePath, { readonly: true })
    const accounts = db.query<{ id: string; access: string }, []>(`
      SELECT id, json_extract(value, '$.access') AS access FROM credential
      WHERE integration_id = 'openai' AND json_extract(value, '$.type') = 'oauth'
    `).all()
    for (const { id, access } of accounts) {
      const parts = typeof access === "string" ? access.split(".") : []
      if (parts.length !== 3 || !parts[1]) continue
      try {
        const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"))
        const email = claims?.["https://api.openai.com/profile"]?.email ?? claims?.email
        if (typeof email === "string" && email.length <= 254 && /^[^\s@\p{C}]+@[^\s@\p{C}]+$/u.test(email)) {
          emails.set(id, email)
        }
      } catch {
        // An opaque or older credential may have no readable profile.
      }
    }
  } catch {
    // Account identity is optional. Connections must still work without it.
  }
  return emails
}
