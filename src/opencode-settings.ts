import { OpenCode } from "@opencode/sdk"
import { Clock, Effect, Redacted, Ref, Scope, Semaphore } from "effect"

import { InvalidOpenCodeSelection, type ChatGptAuthorization, type OpenCodeCatalog, type OpenCodeDefaults } from "./api"
import { hasOpenCodeModel } from "./opencode-defaults"

const integrationID = "openai"
const methodID = "chatgpt-token-sharing"
type Integration = Awaited<ReturnType<OpenCode.Interface["integration"]["get"]>>["data"]

const acceptsKey = (integration: Integration) =>
  integration.methods.some((method) => method.type === "key" && Object.keys(method.form ?? {}).length === 0)

const supportsChatGpt = (integration: Integration | undefined) =>
  integration?.methods.some((method) => method.type === "oauth" && method.id === methodID) === true

export const waitForOpenCodeLocation = (client: OpenCode.Interface, location: { readonly directory: string }) =>
  Effect.gen(function*() {
    // OpenCode starts the location's plugins asynchronously on the first request.
    for (;;) {
      const { data } = yield* Effect.tryPromise((signal) => client.plugin.list({ location }, { signal }))
      if (data.length > 0) return
      yield* Effect.sleep("100 millis")
    }
  }).pipe(Effect.timeout("5 seconds"))

export const makeOpenCodeSettings = Effect.fn("makeOpenCodeSettings")(function*(
  root: string, options?: OpenCode.CreateOptions,
) {
  const scope = yield* Scope.Scope
  const connected = yield* Ref.make<OpenCode.Interface | undefined>(undefined)
  const authorization = yield* Ref.make<ChatGptAuthorization | null>(null)
  const hostLock = yield* Semaphore.make(1)
  const authLock = yield* Semaphore.make(1)
  const location = { directory: root }

  const host = hostLock.withPermit(Effect.gen(function*() {
    const existing = yield* Ref.get(connected)
    if (existing !== undefined) return existing
    const client = yield* Effect.acquireRelease(
      Effect.tryPromise(() => OpenCode.create(options)),
      (client) => Effect.tryPromise(() => client.close()).pipe(Effect.ignore),
    ).pipe(Effect.provideService(Scope.Scope, scope))
    yield* Ref.set(connected, client)
    return client
  })).pipe(Effect.tap((client) => waitForOpenCodeLocation(client, location)))

  const status = (id: string) => Effect.gen(function*() {
    const active = yield* Ref.get(authorization)
    if (active?.id !== id || active.expiresAt <= (yield* Clock.currentTimeMillis)) return "expired" as const
    const client = yield* host
    const { data } = yield* Effect.tryPromise((signal) =>
      client.integration.oauth.status({ location, integrationID, attemptID: id }, { signal }))
    return data.status
  })

  const catalog = Effect.gen(function*() {
    const client = yield* host
    const [integrations, providerList, modelList] = yield* Effect.tryPromise((signal) => Promise.all([
      client.integration.list({ location }, { signal }),
      client.provider.list({ location }, { signal }),
      client.model.list({ location, types: ["chat"] }, { signal }),
    ]))
    const providerNames = new Map(providerList.data.map((provider) => [provider.id, provider.name]))
    const models = modelList.data.filter((model) => model.enabled).map((model) => ({
      providerID: model.providerID,
      providerName: providerNames.get(model.providerID) ?? model.providerID,
      id: model.id,
      name: model.name,
      variants: model.variants.map((variant) => variant.id),
    })).sort((a, b) => a.providerName.localeCompare(b.providerName) || a.name.localeCompare(b.name))
    const openAi = integrations.data.find((integration) => integration.id === integrationID)
    const providers = integrations.data.map((integration) => ({
      id: integration.id,
      name: integration.name,
      acceptsKey: acceptsKey(integration),
      connected: integration.connections.some((connection) => connection.status === undefined),
    })).filter((provider) => provider.acceptsKey || provider.connected).sort((a, b) => a.name.localeCompare(b.name))
    const active = yield* Ref.get(authorization)
    const pending = active !== null && (yield* status(active.id)) === "pending" ? active : null
    return {
      models,
      providers,
      chatGptAvailable: supportsChatGpt(openAi),
      chatGptConnected: openAi?.connections.some((connection) =>
        connection.type === "credential" && connection.method === "oauth" && connection.status === undefined) === true,
      authorization: pending,
    } satisfies OpenCodeCatalog
  })

  const validate = (defaults: OpenCodeDefaults) => Effect.gen(function*() {
    if (defaults.model === null) return
    const client = yield* host
    const { data } = yield* Effect.tryPromise((signal) => client.model.list({ location, types: ["chat"] }, { signal }))
    if (!hasOpenCodeModel(data, defaults.model)) {
      return yield* new InvalidOpenCodeSelection({})
    }
  })

  const connectKey = (id: string, secret: Redacted.Redacted<string>) => Effect.gen(function*() {
    const client = yield* host
    const { data } = yield* Effect.tryPromise((signal) => client.integration.list({ location }, { signal }))
    const integration = data.find((entry) => entry.id === id)
    const key = Redacted.value(secret).trim()
    if (integration === undefined || !acceptsKey(integration) || key.length === 0) {
      return yield* new InvalidOpenCodeSelection({})
    }
    yield* Effect.tryPromise((signal) => client.integration.connect.key({
      location, integrationID: id, key,
    }, { signal }))
  })

  const begin = authLock.withPermit(Effect.gen(function*() {
    const previous = yield* Ref.get(authorization)
    if (previous !== null && (yield* status(previous.id)) === "pending") return previous
    const client = yield* host
    const { data } = yield* Effect.tryPromise((signal) => client.integration.list({ location }, { signal }))
    if (!supportsChatGpt(data.find((entry) => entry.id === integrationID))) {
      return yield* new InvalidOpenCodeSelection({})
    }
    const attempt = yield* Effect.tryPromise((signal) =>
      client.integration.oauth.connect({ location, integrationID, methodID }, { signal }))
    const next = {
      id: attempt.data.attemptID,
      url: attempt.data.url,
      expiresAt: attempt.data.time.expires,
    }
    if (attempt.data.mode !== "auto" || !next.url.startsWith("https://auth.openai.com/")) {
      yield* Effect.tryPromise((signal) => client.integration.oauth.cancel({
        location, integrationID, attemptID: next.id,
      }, { signal }))
      return yield* new InvalidOpenCodeSelection({})
    }
    yield* Ref.set(authorization, next)
    return next
  }))

  const cancel = (id: string) => authLock.withPermit(Effect.gen(function*() {
    const active = yield* Ref.get(authorization)
    if (active?.id !== id) return
    if ((yield* status(id)) === "pending") {
      const client = yield* host
      yield* Effect.tryPromise((signal) => client.integration.oauth.cancel({
        location, integrationID, attemptID: id,
      }, { signal }))
    }
    yield* Ref.set(authorization, null)
  }))

  return { catalog, validate, connectKey, begin, status, cancel }
})
