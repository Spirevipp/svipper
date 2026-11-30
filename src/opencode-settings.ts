import { Clock, Effect, Layer, Redacted, Ref, Scope, Semaphore } from "effect"

import { builtInOpenCodeProviderId, InvalidOpenCodeSelection, openAiProviderId, type ChatGptAuthorization, type OpenCodeCatalog, type OpenCodeProvider } from "./api"
import { previewCredentialImport, readCredentialImport } from "./opencode-credential-import"
import { hasOpenCodeModel, OpenCodeHost, type OpenCodeLocation } from "./opencode-host"
import { OpenCodeSettingsService } from "./services"

const canConfigure = (provider: Pick<OpenCodeProvider, "acceptsKey" | "subscription">) =>
  provider.acceptsKey || provider.subscription?.available === true

export const openCodeSettingsLayer = (root: string) => Layer.effect(
  OpenCodeSettingsService,
  Effect.gen(function*() {
    const openCode = yield* OpenCodeHost
    const scope = yield* Scope.Scope
    const connected = yield* Ref.make<OpenCodeLocation | undefined>(undefined)
    const authorization = yield* Ref.make<ChatGptAuthorization | null>(null)
    const hostLock = yield* Semaphore.make(1)
    const authLock = yield* Semaphore.make(1)

    const host = hostLock.withPermit(Effect.gen(function*() {
      const existing = yield* Ref.get(connected)
      if (existing !== undefined) return existing
      const client = yield* openCode.open(root).pipe(Effect.provideService(Scope.Scope, scope))
      yield* Ref.set(connected, client)
      return client
    })).pipe(Effect.tap((client) => client.ready))

    const status = Effect.fn("OpenCodeSettings.status")(function*(id: string) {
      const active = yield* Ref.get(authorization)
      if (active?.id !== id || active.expiresAt <= (yield* Clock.currentTimeMillis)) return "expired" as const
      const client = yield* host
      return yield* client.chatGptStatus(id)
    })

    const catalog = Effect.gen(function*() {
      const client = yield* host
      const [integrations, providerList, modelList, defaultModel] = yield* Effect.all(
        [client.integrations, client.providers, client.models, client.defaultModel],
        { concurrency: "unbounded" },
      )
      const providerNames = new Map(providerList.map((provider) => [provider.id, provider.name]))
      const models = modelList.filter((model) => model.enabled).map(({ providerID, id, name, variants, contextLimits }) => ({
        providerID, id, name, variants, ...(contextLimits === undefined ? {} : { contextLimits }),
        providerName: providerNames.get(providerID) ?? providerID,
      })).sort((a, b) => a.providerName.localeCompare(b.providerName) || a.name.localeCompare(b.name))
      const modelProviders = new Map(models.map(({ providerID, providerName }) => [providerID, providerName]))
      const providers = new Map(integrations.filter((provider) => canConfigure(provider) || provider.connection.active
        || provider.subscription?.active || modelProviders.has(provider.id) || provider.id === builtInOpenCodeProviderId)
        .map((provider) => [provider.id, provider]))
      // Some models, including locally discovered ones, have no credential integration.
      for (const [id, name] of modelProviders) {
        if (providers.has(id)) continue
        providers.set(id, {
          id, name, acceptsKey: false, subscription: null,
          connection: { active: false, connected: false, needsAuth: false, removable: false, accounts: [] },
        })
      }
      const active = yield* Ref.get(authorization)
      const pending = active !== null && (yield* status(active.id)) === "pending" ? active : null
      return {
        models,
        defaultModel,
        providers: [...providers.values()].sort((a, b) => a.name.localeCompare(b.name)),
        authorization: pending,
      } satisfies OpenCodeCatalog
    })

    return OpenCodeSettingsService.of({
      status,
      catalog,
      goUsage: host.pipe(Effect.flatMap((client) => client.goUsage)),
      validate: Effect.fn("OpenCodeSettings.validate")(function*(defaults) {
        if (defaults.model === null) return
        const client = yield* host
        if (!hasOpenCodeModel(yield* client.models, defaults.model)) {
          return yield* new InvalidOpenCodeSelection({})
        }
      }),
      connectKey: Effect.fn("OpenCodeSettings.connectKey")(function*(id, secret) {
        const client = yield* host
        const integrations = yield* client.integrations
        if (!integrations.some((entry) => entry.id === id && entry.acceptsKey)
            || Redacted.value(secret).trim().length === 0) {
          return yield* new InvalidOpenCodeSelection({})
        }
        yield* client.connectKey(id, secret)
      }),
      checkProvider: Effect.fn("OpenCodeSettings.checkProvider")(function*(id) {
        const client = yield* host
        if (!(yield* client.integrations).some((entry) => entry.id === id && canConfigure(entry))) {
          return yield* new InvalidOpenCodeSelection({})
        }
      }),
      removeConnection: (target) => authLock.withPermit(Effect.gen(function*() {
        if (target.kind === "subscription" || target.kind === "all" && target.id === openAiProviderId) {
          const active = yield* Ref.get(authorization)
          if (active !== null && (yield* status(active.id)) === "pending") return yield* new InvalidOpenCodeSelection({})
        }
        const client = yield* host
        yield* client.removeConnection(target)
      })),
      activateConnection: (selection) => authLock.withPermit(host.pipe(Effect.flatMap((client) => client.activateConnection(selection)))),
      previewCredentialImport: Effect.promise(previewCredentialImport),
      importCredentials: (selections) => authLock.withPermit(Effect.gen(function*() {
        const grouped = Map.groupBy(selections, ({ source }) => source)
        const sources = yield* Effect.forEach([...grouped], ([source, items]) => Effect.promise(async () => {
          const ids = new Set(items.map(({ id }) => id))
          const { accounts } = await readCredentialImport(source)
          return accounts.filter(({ id }) => ids.has(id))
        }))
        const accounts = sources.flat()
        const client = yield* host
        const result = yield* client.importCredentials(accounts)
        return { ...result, skipped: result.skipped + selections.length - accounts.length }
      })),
      begin: authLock.withPermit(Effect.gen(function*() {
        const previous = yield* Ref.get(authorization)
        if (previous !== null && (yield* status(previous.id)) === "pending") return previous
        const client = yield* host
        if (!(yield* client.integrations).some((entry) => entry.subscription?.available)) {
          return yield* new InvalidOpenCodeSelection({})
        }
        const { id, url, expiresAt, mode } = yield* client.beginChatGpt
        if (mode !== "auto" || !url.startsWith("https://auth.openai.com/")) {
          yield* client.cancelChatGpt(id)
          return yield* new InvalidOpenCodeSelection({})
        }
        const next = { id, url, expiresAt }
        yield* Ref.set(authorization, next)
        return next
      })),
      cancel: (id) => authLock.withPermit(Effect.gen(function*() {
        const active = yield* Ref.get(authorization)
        if (active?.id !== id) return
        if ((yield* status(id)) === "pending") {
          const client = yield* host
          yield* client.cancelChatGpt(id)
        }
        yield* Ref.set(authorization, null)
      })),
    })
  }),
)
