import type { OpenCode } from "@opencode/sdk"
import { Context, Effect, FileSystem, Layer, Path, Redacted, Ref, Schema, Scope, Semaphore, Stream } from "effect"
import { isDeepStrictEqual } from "node:util"

import {
  builtInOpenCodeProviderId, InvalidOpenCodeSelection, openAiProviderId, openCodeGoProviderId,
  type ChatDelivery, type ChatGptAuthorization, type ChatGptStatus, type ChatUsage, type CredentialImportResult,
  type ModelContextLimits, type OpenCodeAccountSelection, type OpenCodeGoUsage, type OpenCodeModel, type OpenCodeProvider, type OpenCodeRemovalTarget,
} from "./api"
import type { ImportableCredential } from "./opencode-credential-import"
import { projectPermissionResource } from "./projects"
import type { UsageConnection } from "./schema"
import { OpenCodeError } from "./services"
import { TokenUsageStore, type ReadUsageMessages, type UsageMessage } from "./token-usage"

export type OpenCodeModelInfo = {
  readonly providerID: string
  readonly id: string
  readonly name: string
  readonly enabled: boolean
  readonly variants: readonly string[]
  readonly contextLimits?: ModelContextLimits
}

export type RunEvent = "connected" | "succeeded" | "failed" | "interrupted" | "permissionAsked"

export interface OpenCodeSession {
  readonly id: string
  readonly subscribe: Effect.Effect<{
    readonly events: Stream.Stream<RunEvent, OpenCodeError>
    readonly close: Effect.Effect<void>
  }, never, Scope.Scope>
  readonly prompt: (text: string, messageId?: string, delivery?: ChatDelivery) => Effect.Effect<void, OpenCodeError>
  readonly wait: Effect.Effect<void, OpenCodeError>
  readonly interrupt: Effect.Effect<void, OpenCodeError>
  readonly summary: Effect.Effect<string, OpenCodeError>
}

export interface OpenCodeChatSession extends OpenCodeSession {
  readonly setContext: (text: string) => Effect.Effect<void, OpenCodeError>
  readonly setHandoffs: (text: string) => Effect.Effect<void, OpenCodeError>
  readonly replyTo: (messageId: string) => Effect.Effect<string, OpenCodeError>
  readonly cancelPending: (messageIds: readonly string[]) => Effect.Effect<void, OpenCodeError>
}

export interface OpenCodeLocation {
  readonly ready: Effect.Effect<void, OpenCodeError>
  readonly models: Effect.Effect<readonly OpenCodeModelInfo[], OpenCodeError>
  readonly defaultModel: Effect.Effect<OpenCodeModel | null, OpenCodeError>
  readonly chatUsage: (sessionID: string) => Effect.Effect<ChatUsage, OpenCodeError>
  readonly goUsage: Effect.Effect<OpenCodeGoUsage | null, OpenCodeError>
  readonly generateText: (prompt: string, model: OpenCodeModel) => Effect.Effect<string, OpenCodeError>
  readonly providers: Effect.Effect<readonly { readonly id: string; readonly name: string }[], OpenCodeError>
  readonly integrations: Effect.Effect<readonly OpenCodeProvider[], OpenCodeError>
  readonly connectKey: (id: string, secret: Redacted.Redacted<string>) => Effect.Effect<void, OpenCodeError>
  readonly removeConnection: (target: OpenCodeRemovalTarget) => Effect.Effect<void, OpenCodeError>
  readonly activateConnection: (selection: OpenCodeAccountSelection) => Effect.Effect<void, OpenCodeError | InvalidOpenCodeSelection>
  readonly importCredentials: (accounts: readonly ImportableCredential[]) => Effect.Effect<CredentialImportResult, OpenCodeError>
  readonly beginChatGpt: Effect.Effect<ChatGptAuthorization & { readonly mode: "auto" | "code" }, OpenCodeError>
  readonly chatGptStatus: (id: string) => Effect.Effect<typeof ChatGptStatus.Type, OpenCodeError>
  readonly cancelChatGpt: (id: string) => Effect.Effect<void, OpenCodeError>
  readonly openSession: (id: string) => Effect.Effect<OpenCodeSession, OpenCodeError>
  readonly createSession: (request: {
    readonly title: string
    readonly model?: OpenCodeModel | undefined
    readonly projectDirectory?: string
  }) => Effect.Effect<OpenCodeSession, OpenCodeError>
  readonly chatSession: (request: {
    readonly id: string
    readonly title: string
    readonly create: boolean
    readonly model: OpenCodeModel
    readonly readOnly?: boolean
  }) => Effect.Effect<OpenCodeChatSession, OpenCodeError>
}

export class OpenCodeHost extends Context.Service<OpenCodeHost, {
  readonly open: (root: string) => Effect.Effect<OpenCodeLocation, OpenCodeError, Scope.Scope>
  readonly shared: (root: string) => Effect.Effect<OpenCodeLocation, OpenCodeError>
}>()("svipper/OpenCodeHost") {}

const integrationID = openAiProviderId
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

const connectionStatus = (
  connections: SdkIntegration["connections"], active: SdkIntegration["connections"][number] | undefined,
): OpenCodeProvider["connection"] => ({
  connected: connections.some((connection) => connection.status === undefined),
  needsAuth: connections.some((connection) => connection.status !== undefined),
  removable: connections.some((connection) => connection.type === "credential"),
  active: active !== undefined && connections.includes(active),
  ...(active === undefined || !connections.includes(active) ? {} : { activeMethod: active.type === "env" ? "env" as const : active.method }),
  accounts: connections.flatMap((connection) => connection.type === "credential" ? [{
    id: connection.id, label: connection.label, active: connection === active, needsAuth: connection.status !== undefined, method: connection.method,
  }] : []),
})

const connectionGroup = (data: readonly SdkIntegration[], target: OpenCodeRemovalTarget) => {
  const integration = data.find((entry) => entry.id === (target.kind === "subscription" ? integrationID : target.id))
  if (!integration) return []
  if (target.kind === "all") return integration.connections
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

const usageConnections = (integrations: readonly SdkIntegration[]): Readonly<Record<string, UsageConnection>> =>
  Object.fromEntries(integrations.flatMap<[string, UsageConnection]>(({ id, connections }) => {
    const active = connections[0]
    if (active === undefined || active.status !== undefined) return []
    if (id === openCodeGoProviderId || (active.type === "credential" && active.method === "oauth")) {
      return [[id, { kind: "subscription", accountId: active.type === "credential" ? active.id : null }]]
    }
    if (active.type === "env" || active.method === "key") {
      return [[id, { kind: "api", accountId: active.type === "credential" ? active.id : null }]]
    }
    return []
  }))

const readUsageMessages = (client: OpenCode.Interface): ReadUsageMessages => (rootSessionId, from, until) =>
  Stream.unwrap(Effect.acquireRelease(
    Effect.sync(() => new AbortController()), (controller) => Effect.sync(() => controller.abort()),
  ).pipe(Effect.map((controller) =>
    Stream.fromAsyncIterable((async function*() {
      // A child can use a different model or provider from the chat that started it.
      async function* messages(sessionId: string): AsyncGenerator<readonly UsageMessage[]> {
        let cursor: string | undefined
        do {
          const page = await client.message.list({ sessionID: sessionId, order: "desc", limit: 50, cursor }, { signal: controller.signal })
          const rows = page.data.flatMap((message) => {
            if (message.time.created < from || message.time.created >= until
              || (message.type !== "assistant" && (message.type !== "compaction" || message.status !== "completed"))
              || message.model === undefined || message.tokens === undefined) return []
            const { input, output, reasoning, cache } = message.tokens
            if (input + output + reasoning + cache.read + cache.write === 0) return []
            return [{
              sessionId, messageId: message.id, recordedAt: message.time.created,
              providerId: message.model.providerID, modelId: message.model.id,
              input, output, reasoning, cacheRead: cache.read, cacheWrite: cache.write,
            }]
          })
          if (rows.length > 0) yield rows
          if (page.data.some((message) => message.time.created < from)) break
          cursor = page.cursor.next ?? undefined
        } while (cursor !== undefined)
        cursor = undefined
        do {
          const page = await client.sessions.list({ parentID: sessionId, limit: 50, cursor }, { signal: controller.signal })
          for (const child of page.data) {
            if (child.time.created < until && child.time.updated >= from && child.fork === undefined) yield* messages(child.id)
          }
          cursor = page.cursor.next ?? undefined
        } while (cursor !== undefined)
      }
      yield* messages(rootSessionId)
    })(), (cause) => new OpenCodeError({ cause })),
  )))

const goWindow = Schema.Struct({
  percent: Schema.Finite, status: Schema.Literals(["ok", "rate-limited"]), resetsAt: Schema.DateFromString,
})
const decodeGoUsage = Schema.decodeUnknownSync(Schema.Struct({ usage: Schema.Struct({
  rolling: goWindow, weekly: goWindow, monthly: goWindow,
}) }))

export const directGoUsage = (key: string, request: (url: string, init: RequestInit) => Promise<Response> = fetch) => sdk(async (signal): Promise<OpenCodeGoUsage> => {
  // Use the documented Go usage endpoint for the active Go key. Keep credentials on the server.
  const response = await request("https://opencode.ai/inference/go/v1/usage", {
    signal, redirect: "error", headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
  })
  if (!response.ok) throw new Error(`OpenCode Go usage returned HTTP ${response.status}`)
  const { usage } = decodeGoUsage(await response.json())
  const window = (entry: typeof goWindow.Type) => ({
    percent: entry.percent, limited: entry.status === "rate-limited", resetsAt: entry.resetsAt.getTime(),
  })
  return { rolling: window(usage.rolling), weekly: window(usage.weekly), monthly: window(usage.monthly) }
})

const sdkModel = ({ id, providerID, variant }: OpenCodeModel) => ({ id, providerID, variant: variant ?? undefined })

const positiveLimit = (value: number | undefined) => value !== undefined && value > 0 ? value : null

const lastContextInput = (client: OpenCode.Interface, sessionID: string) => sdk(async (signal) => {
  let cursor: string | undefined
  do {
    const page = await client.message.list({ sessionID, order: "desc", limit: 20, cursor }, { signal })
    for (const message of page.data) {
      // Compaction usage describes the compaction request, not the resulting context.
      if (message.type === "compaction" && message.status === "completed") return null
      if (message.type !== "assistant" || message.error !== undefined || message.tokens === undefined) continue
      const { input, cache } = message.tokens
      const lastInput = input + cache.read + cache.write
      if (lastInput > 0) return { lastInput, model: message.model }
    }
    cursor = page.cursor.next ?? undefined
  } while (cursor !== undefined)
  return null
})

export const hasOpenCodeModel = (
  models: readonly Pick<OpenCodeModelInfo, "id" | "providerID" | "enabled" | "variants">[],
  selection: OpenCodeModel,
) =>
  models.some((model) => model.enabled && model.id === selection.id && model.providerID === selection.providerID
    && (selection.variant === null || model.variants.includes(selection.variant)))

type TrackUsage = (sessionId: string) => Effect.Effect<void>

const session = (client: OpenCode.Interface, sessionID: string, trackUsage: TrackUsage): OpenCodeSession => {
  let tracked = false
  return {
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
    prompt: (text, id, delivery) => Effect.gen(function*() {
      if (!tracked) {
        yield* trackUsage(sessionID)
        tracked = true
      }
      yield* sdk((signal) => client.sessions.prompt({ sessionID, text, id, delivery }, { signal }))
    }),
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
  }
}

const chatSession = (client: OpenCode.Interface, sessionID: string, trackUsage: TrackUsage): OpenCodeChatSession => ({
  ...session(client, sessionID, trackUsage),
  setContext: (text) => sdk((signal) => client.experimental.session.instructions.entry.put({
    sessionID, key: "svipper-task-context", value: text,
  }, { signal })),
  setHandoffs: (text) => sdk((signal) => client.experimental.session.instructions.entry.put({
    sessionID, key: "svipper-task-handoffs", value: text,
  }, { signal })),
  cancelPending: (messageIds) => messageIds.length === 0 ? Effect.void : sdk(async (signal) => {
    const abandoned = new Set(messageIds)
    const pending = await client.sessions.inbox.list({ sessionID }, { signal })
    for (const { id } of pending) {
      if (abandoned.has(id)) await client.sessions.inbox.cancel({ sessionID, inboxID: id }, { signal })
    }
  }),
  replyTo: (messageId) => sdk(async (signal) => {
    const reply: string[] = []
    let cursor: string | undefined
    // Follow the durable transcript so compaction or an older reply cannot satisfy this turn.
    do {
      const page = await client.message.list({ sessionID, order: "desc", limit: 50, cursor }, { signal })
      for (const message of page.data) {
        if (message.id === messageId) return reply.reverse().join("\n\n").trim()
        if (message.type === "user") reply.length = 0
        if (message.type === "assistant") {
          const text = message.content.flatMap((part) => part.type === "text" ? [part.text] : []).join("\n\n").trim()
          if (text !== "") reply.push(text)
        }
      }
      cursor = page.cursor.next ?? undefined
    } while (cursor !== undefined)
    return ""
  }),
})

const locationClient = (client: OpenCode.Interface, directory: string, trackUsage: TrackUsage): OpenCodeLocation => {
  const location = { directory }
  const integrations = sdk((signal) => client.integration.list({ location }, { signal }))
  const ready = Effect.gen(function*() {
    // The SDK starts location plugins asynchronously on the first request.
    for (;;) {
      const { data } = yield* sdk((signal) => client.plugin.list({ location }, { signal }))
      if (data.length > 0) return
      yield* Effect.sleep("100 millis")
    }
  }).pipe(Effect.timeout("5 seconds"), Effect.mapError((cause) =>
    cause instanceof OpenCodeError ? cause : new OpenCodeError({ cause })))
  const models = sdk((signal) => client.model.list({ location, types: ["chat"] }, { signal })).pipe(
    Effect.map(({ data }) => data.map((model): OpenCodeModelInfo => ({
      id: model.id, providerID: model.providerID, name: model.name, enabled: model.enabled,
      variants: model.variants.map((variant) => variant.id),
      ...("limit" in model ? { contextLimits: {
        contextWindow: positiveLimit(model.limit.context), inputLimit: positiveLimit(model.limit.input),
      } } : {}),
    }))),
  )
  const createSession = ({ title, model, id, projectDirectory, readOnly }: {
    title: string; model?: OpenCodeModel | undefined; id?: string; projectDirectory?: string; readOnly?: boolean
  }) => {
    const resource = projectDirectory === undefined ? null : projectPermissionResource(projectDirectory)
    return sdk((signal) => client.sessions.create({
      id, title, location, agent: "build",
      model: model === undefined ? undefined : sdkModel(model),
      permissions: readOnly ? [
        { action: "*", resource: "*", effect: "deny" },
        ...["read", "glob", "grep", "list"].map((action) => ({ action, resource: "*", effect: "allow" as const })),
      ] : [
        { action: "external_directory", resource: "*", effect: "deny" },
        ...(resource === null ? [] : [{ action: "external_directory", resource, effect: "allow" as const }]),
        { action: "shell", resource: "git push *", effect: "deny" },
        { action: "question", resource: "*", effect: "deny" },
      ],
    }, { signal }))
  }
  return {
    ready,
    models,
    chatUsage: (sessionID) => Effect.gen(function*() {
      const info = yield* sdk((signal) => client.sessions.get({ sessionID }, { signal }))
      const [latest, catalog] = yield* Effect.all([
        lastContextInput(client, sessionID).pipe(Effect.timeout("3 seconds"), Effect.orElseSucceed(() => null)),
        ready.pipe(Effect.andThen(models), Effect.timeout("3 seconds"), Effect.orElseSucceed(() => [])),
      ], { concurrency: 2 })
      const reference = latest?.model ?? info.model
      const model = reference === undefined ? null : { id: reference.id, providerID: reference.providerID, variant: reference.variant ?? null }
      const limits = catalog.find(({ id, providerID }) => id === model?.id && providerID === model.providerID)?.contextLimits ?? null
      const { input, output, reasoning, cache } = info.tokens
      return { model, limits, lastInput: latest?.lastInput ?? null, tokens: {
        input, output, reasoning, cacheRead: cache.read, cacheWrite: cache.write,
      } }
    }),
    goUsage: Effect.gen(function*() {
      const { data } = yield* integrations
      const direct = data.find(({ id }) => id === openCodeGoProviderId)?.connections[0]
      if (direct !== undefined && direct.status === undefined) {
        if (direct.type !== "credential" || direct.method !== "key") return null
        const { data: providers } = yield* sdk((signal) => client.provider.list({ location }, { signal }))
        const provider = providers.find(({ id }) => id === openCodeGoProviderId)
        const baseURL = provider?.settings?.baseURL
        if (provider === undefined || (baseURL !== undefined && (typeof baseURL !== "string"
          || !URL.canParse(baseURL) || new URL(baseURL).origin !== "https://opencode.ai"))) return null
        const saved = yield* sdk((signal) => client.credential.list({ signal }))
        const credential = saved.find(({ id, integrationID }) => id === direct.id && integrationID === openCodeGoProviderId)
        return credential?.value.type === "key" ? yield* directGoUsage(credential.value.key) : null
      }
      const consoleAccount = data.find(({ id }) => id === builtInOpenCodeProviderId)?.connections[0]
      if (consoleAccount?.type !== "credential" || consoleAccount.status !== undefined) return null
      const limits = yield* sdk((signal) => client.experimental.usage.limits({ location }, { signal }))
      return limits.data?.go ?? null
    }),
    defaultModel: sdk((signal) => client.model.default({ location }, { signal })).pipe(
      Effect.map(({ data }) => data === null ? null : { id: data.id, providerID: data.providerID, variant: null }),
    ),
    generateText: (prompt, model) => sdk((signal) =>
      client.experimental.generate.text({ prompt, model: sdkModel(model) }, { signal }))
      .pipe(Effect.map(({ text }) => text)),
    providers: sdk((signal) => client.provider.list({ location }, { signal })).pipe(
      Effect.map(({ data }) => data.map(({ id, name }) => ({ id, name }))),
    ),
    integrations: integrations.pipe(
      Effect.map(({ data }) => data.map((integration) => {
        const { id, name, methods } = integration
        const { subscriptions, provider } = splitConnections(integration)
        // The SDK orders connections the same way its provider resolver selects them.
        const active = integration.connections[0]
        const subscriptionAvailable = id === integrationID && methods.some((method) => method.type === "oauth" && method.id === methodID)
        return {
          id, name,
          acceptsKey: methods.some((method) => method.type === "key" && Object.keys(method.form ?? {}).length === 0),
          connection: connectionStatus(provider, active),
          subscription: subscriptionAvailable || subscriptions.length > 0
            ? { available: subscriptionAvailable, ...connectionStatus(subscriptions, active) } : null,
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
      Effect.map(({ id }) => session(client, id, trackUsage)),
    ),
    createSession: (request) => createSession(request).pipe(Effect.map(({ id }) => session(client, id, trackUsage))),
    chatSession: ({ id, title, create, model, readOnly }) => sdk((signal) => client.sessions.get({ sessionID: id }, { signal })).pipe(
      Effect.catch((error) => {
        const { cause } = error
        return create && typeof cause === "object" && cause !== null && "_tag" in cause && cause._tag === "SessionNotFoundError"
          ? createSession({ id, title, model, ...(readOnly === undefined ? {} : { readOnly }) }) : Effect.fail(error)
      }),
      Effect.tap((info) => info.model?.id === model.id && info.model.providerID === model.providerID
        && (info.model.variant ?? null) === model.variant ? Effect.void
        : sdk((signal) => client.sessions.switchModel({ sessionID: info.id, model: sdkModel(model) }, { signal }))),
      Effect.map((info) => chatSession(client, info.id, trackUsage)),
    ),
  }
}

export const openCodeHostLayer = (stateDir: string, recoverUsage = false) => Layer.effect(
  OpenCodeHost,
  Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const scope = yield* Scope.Scope
    const usage = yield* TokenUsageStore
    const database = { path: path.join(stateDir, "opencode.sqlite") }
    const create = fs.makeDirectory(stateDir, { recursive: true, mode: 0o700 }).pipe(
      Effect.mapError((cause) => new OpenCodeError({ cause })),
      // Use promises at the boundary so the SDK keeps its own pinned Effect runtime.
      Effect.andThen(sdk(async () => (await import("@opencode/sdk")).OpenCode.create({ database }))),
    )

    const acquire = Effect.acquireRelease(create, (client) => sdk(() => client.close()).pipe(Effect.orDie))
    const reader = yield* Ref.make<OpenCode.Interface | undefined>(undefined)
    const lock = yield* Semaphore.make(1)
    // Usage polling shares a host so location plugins can stay active between reads.
    const shared = lock.withPermit(Effect.gen(function*() {
      const existing = yield* Ref.get(reader)
      if (existing !== undefined) return existing
      const client = yield* acquire.pipe(Effect.provideService(Scope.Scope, scope))
      yield* Ref.set(reader, client)
      return client
    }))
    if (recoverUsage) {
      const recover = usage.recover((...args) => Stream.unwrap(shared.pipe(
        Effect.map((client) => readUsageMessages(client)(...args)),
      )))
      yield* Effect.forkScoped(recover.pipe(
        Effect.catch(() => Effect.logWarning("Could not check for uncollected OpenCode usage")),
        Effect.andThen(Effect.sleep("1 minute")), Effect.forever,
      ))
    }
    return OpenCodeHost.of({
      open: (directory) => Effect.gen(function*() {
        const client = yield* acquire
        const runScope = yield* Scope.Scope
        const trackUsage: TrackUsage = (sessionId) => Effect.gen(function*() {
          const { data } = yield* sdk((signal) => client.integration.list({ location: { directory } }, { signal }))
            .pipe(Effect.timeout("2 seconds"), Effect.catch(() =>
              Effect.logWarning("Could not identify the OpenCode connection for token usage").pipe(Effect.as({ data: [] })),
            ))
          yield* Effect.acquireRelease(usage.begin(sessionId, usageConnections(data)), (id) =>
            usage.collect(id, readUsageMessages(client)).pipe(
              Effect.interruptible, Effect.timeout("10 seconds"),
              Effect.catch(() => Effect.logWarning("OpenCode token usage will be reconciled later")),
            ),
          ).pipe(Effect.provideService(Scope.Scope, runScope))
        }).pipe(Effect.catch(() => Effect.logWarning("Could not start recording OpenCode token usage")))
        return locationClient(client, directory, trackUsage)
      }),
      shared: (directory) => shared.pipe(Effect.map((client) => locationClient(client, directory, () => Effect.void))),
    })
  }),
)
