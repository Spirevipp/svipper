import { Database } from "bun:sqlite"

// Older ChatGPT sign-ins stored the profile in the access token.
const legacyEmail = (access: string | null): unknown => {
  if (typeof access !== "string") return undefined
  const parts = access.split(".")
  if (parts.length !== 3 || !parts[1]) return undefined
  try {
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"))
    return claims?.["https://api.openai.com/profile"]?.email ?? claims?.email
  } catch {
    return undefined
  }
}

// The SDK's account label can be just "OAuth" for migrated sign-ins.
// Read only this instance's ChatGPT subscriptions. Claims are for display only.
export const chatGptAccountEmails = (databasePath: string): Map<string, string> => {
  const emails = new Map<string, string>()
  try {
    using db = new Database(databasePath, { readonly: true })
    const accounts = db.query<{ id: string; identityEmail: string | null; legacyAccess: string | null }, []>(`
      SELECT id,
        CASE WHEN json_extract(value, '$.methodID') = 'chatgpt-token-sharing'
          THEN json_extract(value, '$.metadata.email')
          ELSE NULL END AS identityEmail,
        CASE WHEN json_extract(value, '$.methodID') = 'chatgpt-token-sharing'
          THEN NULL ELSE json_extract(value, '$.access') END AS legacyAccess
      FROM credential WHERE integration_id = 'openai' AND json_extract(value, '$.type') = 'oauth'
    `).all()
    for (const { id, identityEmail, legacyAccess } of accounts) {
      const email = identityEmail ?? legacyEmail(legacyAccess)
      if (typeof email === "string" && email.length <= 254 && /^[^\s@\p{C}]+@[^\s@\p{C}]+$/u.test(email)) {
        emails.set(id, email)
      }
    }
  } catch {
    // Account identity is optional. Connections must still work without it.
  }
  return emails
}
