import { Database } from "bun:sqlite"
import { readFile, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { isAbsolute, join, resolve } from "node:path"
import { Option, Redacted, Schema } from "effect"

import { CredentialImportSelection, CredentialImportSource, type CredentialImportPreview } from "./api"

const identifier = CredentialImportSelection.fields.id
const secret = Schema.String.check(Schema.isNonEmpty())
const metadata = Schema.optionalKey(Schema.Record(Schema.String, Schema.Json))
const oauthFields = { refresh: Schema.String, access: Schema.String, expires: Schema.Int }
const v1Value = Schema.Union([
  Schema.Struct({ type: Schema.Literal("api"), key: secret, metadata }),
  Schema.Struct({
    type: Schema.Literal("oauth"), ...oauthFields,
    accountId: Schema.optionalKey(Schema.String), enterpriseUrl: Schema.optionalKey(Schema.String),
  }),
])
const v2Value = Schema.Union([
  Schema.Struct({ type: Schema.Literal("key"), key: secret, metadata, configuration: metadata }),
  Schema.Struct({ type: Schema.Literal("oauth"), methodID: identifier, ...oauthFields, metadata }),
])
const decodeV1 = Schema.decodeUnknownOption(v1Value)
const decodeV2 = Schema.decodeUnknownOption(Schema.fromJsonString(v2Value))
const decodeIdentifier = Schema.decodeUnknownOption(identifier)

type ImportValue = typeof v2Value.Type
export type ImportableCredential = {
  readonly id: string
  readonly provider: string
  readonly label: string
  readonly active: boolean
  readonly value: Redacted.Redacted<ImportValue>
  readonly storedId?: string
}

const legacyOAuthMethod = (provider: string) => {
  if (provider === "openai") return "chatgpt-browser"
  return ["github-copilot", "opencode", "xai"].includes(provider) ? "device" : "oauth"
}

const readLegacy = async (path: string): Promise<ImportableCredential[]> => {
  const input: unknown = JSON.parse(await readFile(path, "utf8"))
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw new Error("Invalid legacy auth file")
  return Object.entries(input).flatMap(([id, raw]) => {
    const provider = id.replace(/\/+$/, "")
    const credential = Option.getOrUndefined(decodeV1(raw))
    if (!credential || Option.isNone(decodeIdentifier(id)) || provider === "") return []
    const value: ImportValue = credential.type === "api" ? {
      type: "key", key: credential.key, ...(credential.metadata ? { metadata: credential.metadata } : {}),
    } : {
      type: "oauth", methodID: legacyOAuthMethod(provider),
      access: credential.access, refresh: credential.refresh, expires: credential.expires,
      metadata: {
        ...(credential.accountId === undefined ? {} : { accountID: credential.accountId }),
        ...(credential.enterpriseUrl === undefined ? {} : { enterpriseUrl: credential.enterpriseUrl }),
      },
    }
    return [{ id, provider, label: credential.type === "api" ? "API key" : "Sign-in", active: true, value: Redacted.make(value) }]
  })
}

const readDatabase = (path: string): ImportableCredential[] => {
  using db = new Database(path, { readonly: true })
  const rows = db.query<{ id: string; integration_id: string | null; label: string; active: number | null; value: string }, []>(`
    SELECT id, integration_id, label, active, value FROM credential ORDER BY integration_id, active DESC, label, id
  `).all()
  return rows.flatMap(({ id, integration_id, label, active, value: raw }) => {
    const provider = Option.getOrUndefined(decodeIdentifier(integration_id))
    const value = Option.getOrUndefined(decodeV2(raw))
    if (!provider || !value || Option.isNone(decodeIdentifier(id))) return []
    const normalized = value.type === "key" && value.configuration !== undefined
      ? { type: "key" as const, key: value.key, metadata: { ...value.metadata, ...value.configuration } } : value
    return [{ id, provider, label, active: active === 1, storedId: id, value: Redacted.make(normalized) }]
  })
}

type ImportSource = CredentialImportPreview[number]["source"]
const sourcePath = (source: ImportSource) => {
  const xdg = process.env.XDG_DATA_HOME
  const data = join(xdg && isAbsolute(xdg) ? xdg : join(homedir(), ".local", "share"), "opencode")
  return resolve(data, source === "legacy" ? "auth.json" : process.env.OPENCODE_DB || "opencode.db")
}

export const readCredentialImport = async (source: ImportSource): Promise<{
  source: ImportSource
  status: CredentialImportPreview[number]["status"]
  accounts: readonly ImportableCredential[]
}> => {
  if (source === "database" && process.env.OPENCODE_DB === ":memory:") return { source, status: "missing", accounts: [] }
  const path = sourcePath(source)
  try {
    if (!(await stat(path)).isFile()) return { source, status: "unreadable", accounts: [] }
    return { source, status: "ready", accounts: source === "legacy" ? await readLegacy(path) : readDatabase(path) }
  } catch (cause) {
    const missing = typeof cause === "object" && cause !== null && "code" in cause && cause.code === "ENOENT"
    return { source, status: missing ? "missing" : "unreadable", accounts: [] }
  }
}

export const previewCredentialImport = async (): Promise<CredentialImportPreview> =>
  Promise.all(CredentialImportSource.literals.map(async (source) => {
    const { status, accounts } = await readCredentialImport(source)
    return {
      source, status,
      accounts: accounts.map(({ id, provider, label, value }) => ({ id, provider, label, method: Redacted.value(value).type })),
    }
  }))
