import type { OpenCode } from "@opencode/sdk"
import { Context, Effect, FileSystem, Layer, Path, Redacted, Stream, type Scope } from "effect"
import { isDeepStrictEqual } from "node:util"

import {
  InvalidOpenCodeSelection, type ChatGptAuthorization, type ChatGptStatus, type CredentialImportResult,
  type OpenCodeAccountSelection, type OpenCodeConnectionAccount, type OpenCodeConnectionTarget, type OpenCodeModel,
} from "./api"
import type { ImportableCredential } from "./opencode-credential-import"
import { OpenCodeError } from "./services"

export type OpenCodeModelInfo = {
  readonly providerID: string
  readonly id: string
  readonly name: string
  readonly enabled: boolean
  readonly variants: readonly string[]
}

export type OpenCodeIntegrationInfo = {
  readonly id: string
  readonly name: string
  readonly acceptsKey: boolean
  readonly connected: boolean
  readonly needsAuth: boolean
  readonly removable: boolean
  readonly active: boolean
  readonly accounts: readonly OpenCodeConnectionAccount[]
  readonly chatGptAvailable: boolean
  readonly chatGptConnected: boolean
  readonly chatGptNeedsAuth: boolean
  readonly chatGptAccounts: readonly OpenCodeConnectionAccount[]
}

export type RunEvent = "connected" | "succeeded" | "failed" | "interrupted" | "permissionAsked"

export interface OpenCodeSession {
  readonly id: string
  readonly subscribe: Effect.Effect<{
    readonly events: Stream.Stream<RunEvent, OpenCodeError>
    readonly close: Effect.Effect<void>
  }, never, Scope.Scope>
  readonly prompt: (text: string) => Effect.Effect<void, OpenCodeError>
  readonly wait: Effect.Effect<void, OpenCodeError>
  readonly interrupt: Effect.Effect<void, OpenCodeError>
  readonly summary: Effect.Effect<string, OpenCodeError>
}

export interface OpenCodeLocation {
  readonly ready: Effect.Effect<void, OpenCodeError>
  readonly models: Effect.Effect<readonly OpenCodeModelInfo[], OpenCodeError>
  readonly providers: Effect.Effect<readonly { readonly id: string; readonly name: string }[], OpenCodeError>
  readonly integrations: Effect.Effect<readonly OpenCodeIntegrationInfo[], OpenCodeError>
  readonly connectKey: (id: string, secret: Redacted.Redacted<string>) => Effect.Effect<void, OpenCodeError>
  readonly removeConnection: (target: OpenCodeConnectionTarget) => Effect.Effect<void, OpenCodeError>
  readonly activateConnection: (selection: OpenCodeAccountSelection) => Effect.Effect<void, OpenCodeError | InvalidOpenCodeSelection>
  readonly importCredentials: (accounts: readonly ImportableCredential[]) => Effect.Effect<CredentialImportResult, OpenCodeError>
  readonly beginChatGpt: Effect.Effect<ChatGptAuthorization & { readonly mode: "auto" | "code" }, OpenCodeError>
  readonly chatGptStatus: (id: string) => Effect.Effect<typeof ChatGptStatus.Type, OpenCodeError>
  readonly cancelChatGpt: (id: string) => Effect.Effect<void, OpenCodeError>
  readonly openSession: (id: string) => Effect.Effect<OpenCodeSession, OpenCodeError>
  readonly createSession: (request: {
    readonly title: string
    readonly model?: OpenCodeModel | undefined
  }) => Effect.Effect<OpenCodeSession, OpenCodeError>
}

export class OpenCodeHost extends Context.Service<OpenCodeHost, {
  readonly open: (root: string) => Effect.Effect<OpenCodeLocation, OpenCodeError, Scope.Scope>
}>()("svipper/OpenCodeHost") {}

const integrationID = "openai"
const methodID = "chatgpt-token-sharing"
type SdkIntegration = Awaited<ReturnType<OpenCode.Interface["integration"]["list"]>>["data"][number]
type SavedCredential = Awaited<ReturnType<OpenCode.Interface["credential"]["list"]>>[number]

const alreadySaved = (saved: SavedCredential, account: ImportableCredential) => {
  if (saved.id === account.storedId) return true
  if (saved.integrationID !== account.provider) return false
  const value = Redacted.value(account.value)
  const existing = saved.value
  if (existing.type === "key" && value.type === "key") {
    return existing.key === value.key && isDeepStrictEqual(existing.metadata ?? {}, value.metadata ?? {})
  }
  if (existing.type !== "oauth" || value.type !== "oauth") return false
  const accountID = value.metadata?.accountID
  return (value.refresh !== "" && existing.refresh === value.refresh)
    || (value.access !== "" && existing.access === value.access)
    || (existing.methodID === value.methodID && typeof accountID === "string" && accountID !== "" && existing.metadata?.accountID === accountID)
}

const splitConnections = ({ id, connections }: SdkIntegration) => {
  const isSubscription = (connection: SdkIntegration["connections"][number]) =>
    id === integrationID && connection.type === "credential" && connection.method === "oauth"
  return {
    subscriptions: connections.filter(isSubscription),
    provider: connections.filter((connection) => !isSubscription(connection)),
  }
}

const connectionAccounts = (connections: SdkIntegration["connections"], active: SdkIntegration["connections"][number] | undefined) =>
  connections.flatMap((connection) => connection.type === "credential" ? [{
    id: connection.id, label: connection.label, active: connection === active, needsAuth: connection.status !== undefined,
  }] : [])

const connectionGroup = (data: readonly SdkIntegration[], target: OpenCodeConnectionTarget) => {
  const integration = data.find((entry) => entry.id === (target.kind === "subscription" ? integrationID : target.id))
  if (!integration) return []
  const { subscriptions, provider } = splitConnections(integration)
  return target.kind === "subscription" ? subscriptions : provider
}

const eventNames = {
  "server.connected": "connected",
  "session.execution.succeeded": "succeeded",
  "session.execution.failed": "failed",
  "session.execution.interrupted": "interrupted",
  "permission.asked": "permissionAsked",
} as const

const subscribedEvents = [
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
  "permission.asked",
] as const

const sdk = <A>(request: (signal: AbortSignal) => Promise<A>) => Effect.tryPromise({
  try: request,
  catch: (cause) => new OpenCodeError({ cause }),
})

export const hasOpenCodeModel = (
  models: readonly Pick<OpenCodeModelInfo, "id" | "providerID" | "enabled" | "variants">[],
  selection: OpenCodeModel,
) =>
  models.some((model) => model.enabled && model.id === selection.id && model.providerID === selection.providerID
    && (selection.variant === null || model.variants.includes(selection.variant)))

const session = (client: OpenCode.Interface, sessionID: string): OpenCodeSession => ({
  id: sessionID,
  subscribe: Effect.acquireRelease(
    Effect.sync(() => {
      const controller = new AbortController()
      const close = Effect.sync(() => controller.abort())
      const events = Stream.fromAsyncIterable(
        client.events.subscribe({ types: subscribedEvents, signal: controller.signal }),
        (cause) => new OpenCodeError({ cause }),
      ).pipe(
        Stream.filter((event) => event.type === "server.connected" || event.data.sessionID === sessionID),
        Stream.map((event) => eventNames[event.type]),
      )
      return { events, close }
    }),
    (subscription) => subscription.close,
  ),
  prompt: (text) => sdk((signal) => client.sessions.prompt({ sessionID, text }, { signal })).pipe(Effect.asVoid),
  wait: sdk((signal) => client.sessions.wait({ sessionID }, { signal })),
  interrupt: sdk((signal) => client.sessions.interrupt({ sessionID, resume: false }, { signal })).pipe(Effect.asVoid),
  summary: sdk((signal) => client.sessions.context({ sessionID }, { signal })).pipe(
    Effect.map((messages) => {
      const lastText = messages.findLast((message) => message.type === "assistant"
        && message.content.some((content) => content.type === "text"))
      return lastText?.type === "assistant"
        ? lastText.content.flatMap((content) => content.type === "text" ? [content.text] : []).join("\n\n").trim()
        : ""
    }),
  ),
})

const locationClient = (client: OpenCode.Interface, directory: string): OpenCodeLocation => {
  const location = { directory }
  const integrations = sdk((signal) => client.integration.list({ location }, { signal }))
  return {
    ready: Effect.gen(function*() {
      // The SDK starts location plugins asynchronously on the first request.
      for (;;) {
        const { data } = yield* sdk((signal) => client.plugin.list({ location }, { signal }))
        if (data.length > 0) return
        yield* Effect.sleep("100 millis")
      }
    }).pipe(Effect.timeout("5 seconds"), Effect.mapError((cause) =>
      cause instanceof OpenCodeError ? cause : new OpenCodeError({ cause }))),
    models: sdk((signal) => client.model.list({ location, types: ["chat"] }, { signal })).pipe(
      Effect.map(({ data }) => data.map(({ id, providerID, name, enabled, variants }) => ({
        id, providerID, name, enabled, variants: variants.map((variant) => variant.id),
      }))),
    ),
    providers: sdk((signal) => client.provider.list({ location }, { signal })).pipe(
      Effect.map(({ data }) => data.map(({ id, name }) => ({ id, name }))),
    ),
    integrations: integrations.pipe(
      Effect.map(({ data }) => data.map((integration) => {
        const { id, name, methods } = integration
        const { subscriptions, provider } = splitConnections(integration)
        // The SDK orders connections the same way its provider resolver selects them.
        const active = integration.connections[0]
        return {
          id, name,
          acceptsKey: methods.some((method) => method.type === "key" && Object.keys(method.form ?? {}).length === 0),
          connected: provider.some((connection) => connection.status === undefined),
          needsAuth: provider.some((connection) => connection.status !== undefined),
          removable: provider.some((connection) => connection.type === "credential"),
          active: active !== undefined && provider.includes(active),
          accounts: connectionAccounts(provider, active),
          chatGptAvailable: id === integrationID && methods.some((method) => method.type === "oauth" && method.id === methodID),
          chatGptConnected: subscriptions.some((connection) => connection.status === undefined),
          chatGptNeedsAuth: subscriptions.some((connection) => connection.status !== undefined),
          chatGptAccounts: connectionAccounts(subscriptions, active),
        }
      })),
    ),
    connectKey: (id, secret) => sdk((signal) => client.integration.connect.key({
      location, integrationID: id, key: Redacted.value(secret).trim(),
    }, { signal })),
    removeConnection: (target) => Effect.gen(function*() {
      const { data } = yield* integrations
      for (const connection of connectionGroup(data, target)) {
        if (connection.type === "credential") {
          yield* sdk((signal) => client.credential.remove({ credentialID: connection.id }, { signal }))
        }
      }
    }),
    activateConnection: ({ target, accountId }) => Effect.gen(function*() {
      const { data } = yield* integrations
      if (!connectionGroup(data, target).some((connection) => connection.type === "credential"
        && connection.id === accountId && connection.status === undefined)) {
        return yield* new InvalidOpenCodeSelection({})
      }
      yield* sdk((signal) => client.credential.activate({ credentialID: accountId }, { signal }))
    }),
    importCredentials: (accounts) => Effect.gen(function*() {
      if (accounts.length === 0) return { imported: 0, skipped: 0, failed: 0 }
      const existing = yield* sdk((signal) => client.credential.list({ signal }))
      let imported = 0
      let skipped = 0
      let failed = 0
      // Copy the source's active account first when the destination has no account for that provider.
      for (const account of accounts.toSorted((left, right) => Number(right.active) - Number(left.active))) {
        if (existing.some((saved) => alreadySaved(saved, account))) {
          skipped++
          continue
        }
        const result = yield* sdk((signal) => client.credential.create({
          ...(account.storedId === undefined ? {} : { id: account.storedId }),
          // The SDK types JSON arrays as mutable. The imported values are decoded from JSON.
          integrationID: account.provider, label: account.label, value: Redacted.value(account.value) as SavedCredential["value"], activate: false,
        }, { signal })).pipe(Effect.option)
        if (result._tag === "Some") {
          existing.push(result.value)
          imported++
        } else failed++
      }
      return { imported, skipped, failed }
    }),
    beginChatGpt: sdk((signal) => client.integration.oauth.connect({
      location, integrationID, methodID,
    }, { signal })).pipe(Effect.map(({ data }) => ({
      id: data.attemptID, url: data.url, expiresAt: data.time.expires, mode: data.mode,
    }))),
    chatGptStatus: (id) => sdk((signal) => client.integration.oauth.status({
      location, integrationID, attemptID: id,
    }, { signal })).pipe(Effect.map(({ data }) => data.status)),
    cancelChatGpt: (id) => sdk((signal) => client.integration.oauth.cancel({
      location, integrationID, attemptID: id,
    }, { signal })),
    openSession: (sessionID) => sdk((signal) => client.sessions.get({ sessionID }, { signal })).pipe(
      Effect.map(({ id }) => session(client, id)),
    ),
    createSession: ({ title, model }) => sdk((signal) => client.sessions.create({
      title,
      location,
      agent: "build",
      model: model === undefined ? undefined : { ...model, variant: model.variant ?? undefined },
      permissions: [
        { action: "external_directory", resource: "*", effect: "deny" },
        { action: "shell", resource: "git push *", effect: "deny" },
        { action: "question", resource: "*", effect: "deny" },
      ],
    }, { signal })).pipe(Effect.map(({ id }) => session(client, id))),
  }
}

export const openCodeHostLayer = (root: string) => Layer.effect(
  OpenCodeHost,
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const data = path.join(root, ".data")
    const database = { path: path.join(data, "opencode.sqlite") }
    const create = fs.makeDirectory(data, { recursive: true, mode: 0o700 }).pipe(
      Effect.mapError((cause) => new OpenCodeError({ cause })),
      // Use promises at the boundary so the SDK keeps its own pinned Effect runtime.
      Effect.andThen(sdk(async () => (await import("@opencode/sdk")).OpenCode.create({ database }))),
    )

    return OpenCodeHost.of({
      open: (directory) => Effect.acquireRelease(
        create,
        (client) => sdk(() => client.close()).pipe(Effect.orDie),
      ).pipe(Effect.map((client) => locationClient(client, directory))),
    })
  }),
)
