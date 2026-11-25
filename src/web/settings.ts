import { Effect, Redacted, Schema, Stream } from "effect"
import { HttpApiClient } from "effect/http-api"
import { Command, Http, Subscription, type Update } from "foldkit"

import { Api, InvalidOpenCodeSelection, OpenCodeDefaults } from "../api"
import { Message, type Model } from "./model"
import { modelKey, sameDefaults, SettingsMessage, type SettingsModel } from "./settings-model"

const emit = (event: SettingsMessage) => Message.SettingsEvent({ event })
const intent = { "x-svipper-intent": "settings" } as const
const failed = (error: string) => emit(SettingsMessage.Failed({ error }))

const request = <A, E, R>(operation: Effect.Effect<A, E, R>, error: string) => operation.pipe(
  Effect.timeout("10 seconds"),
  Effect.catch(() => Effect.succeed(failed(error))),
  Effect.provide(Http.layer),
)

const ReadSettings = Command.define("ReadOpenCodeSettings", {
  messages: [Message.SettingsEvent],
  execute: request(Effect.gen(function*() {
    const client = yield* HttpApiClient.make(Api)
    return emit(SettingsMessage.Received({ data: yield* client.settings.read() }))
  }), "Could not load OpenCode settings. Use Refresh to try again."),
})

const SaveDefaults = Command.define("SaveOpenCodeDefaults", {
  args: { defaults: OpenCodeDefaults },
  messages: [Message.SettingsEvent],
  execute: ({ defaults }) => request(Effect.gen(function*() {
    const client = yield* HttpApiClient.make(Api)
    const saved = yield* client.settings.save({ payload: defaults, headers: intent })
    return emit(SettingsMessage.Saved({ defaults: saved }))
  }).pipe(Effect.catch((error) => error instanceof InvalidOpenCodeSelection
    ? Effect.succeed(failed("That model or reasoning level is no longer available. Refresh the catalog."))
    : Effect.fail(error))), "Could not save the default model."),
})

const ConnectKey = Command.define("ConnectOpenCodeKey", {
  args: { integrationID: Schema.String },
  messages: [Message.SettingsEvent],
  execute: ({ integrationID }) => request(Effect.gen(function*() {
    // Keep the key out of the Foldkit model, command arguments, and DevTools.
    const key = yield* Effect.sync(() => {
      const input = document.querySelector<HTMLInputElement>("#opencode-api-key")
      const value = input?.value.trim() ?? ""
      if (input !== null) input.value = ""
      return value
    })
    if (key.length === 0) return failed("Enter an API key.")
    const client = yield* HttpApiClient.make(Api)
    yield* client.settings.connectKey({ payload: { integrationID, key: Redacted.make(key) }, headers: intent })
    return emit(SettingsMessage.ConnectedKey())
  }), "OpenCode could not save the API key."),
})

const BeginChatGpt = Command.define("BeginChatGpt", {
  messages: [Message.SettingsEvent],
  execute: request(Effect.gen(function*() {
    const client = yield* HttpApiClient.make(Api)
    const authorization = yield* client.settings.startChatGpt({ headers: intent })
    return emit(SettingsMessage.Authorized({ authorization }))
  }), "Could not start ChatGPT sign-in. Try again."),
})

const PollChatGpt = Command.define("PollChatGpt", {
  args: { id: Schema.String },
  messages: [Message.SettingsEvent],
  execute: ({ id }) => Effect.gen(function*() {
    const client = yield* HttpApiClient.make(Api)
    const { status } = yield* client.settings.chatGptStatus({ params: { id } })
    return emit(SettingsMessage.AuthorizationStatus({ id, status }))
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.catch(() => Effect.succeed(emit(SettingsMessage.PollFailed({ id })))),
    Effect.provide(Http.layer),
  ),
})

const CancelChatGpt = Command.define("CancelChatGpt", {
  args: { id: Schema.String },
  messages: [Message.SettingsEvent],
  execute: ({ id }) => request(Effect.gen(function*() {
    const client = yield* HttpApiClient.make(Api)
    yield* client.settings.cancelChatGpt({ params: { id }, headers: intent })
    return emit(SettingsMessage.Cancelled())
  }), "Could not cancel ChatGPT sign-in. Try again."),
})

export const refreshSettings = (model: SettingsModel) => model.busy
  ? { model }
  : { model: { ...model, busy: true, error: null }, commands: [ReadSettings()] }

export const updateSettings = (model: SettingsModel, event: SettingsMessage) =>
  SettingsMessage.match<Update.Return<SettingsModel, Message>>(event, {
    Refresh: () => refreshSettings(model),
    Received: ({ data }) => ({
      model: {
        ...model,
        data,
        draft: model.data === null || sameDefaults(model.draft, model.data.defaults) ? data.defaults : model.draft,
        authorization: data.catalog.authorization,
        busy: false,
        error: null,
      },
    }),
    SelectedModel: ({ key }) => {
      const selected = model.data?.catalog.models.find((entry) => modelKey(entry.providerID, entry.id) === key)
      const draft = { model: selected ? { providerID: selected.providerID, id: selected.id, variant: null } : null }
      return { model: { ...model, draft, notice: null, error: null } }
    },
    SelectedVariant: ({ variant }) => model.draft.model === null ? { model } : {
      model: { ...model, draft: { model: { ...model.draft.model, variant: variant || null } }, notice: null, error: null },
    },
    SubmitDefaults: () => model.busy || model.data === null || sameDefaults(model.draft, model.data.defaults)
      ? { model }
      : { model: { ...model, busy: true, error: null }, commands: [SaveDefaults({ defaults: model.draft })] },
    Saved: ({ defaults }) => ({
      model: {
        ...model, data: model.data === null ? null : { ...model.data, defaults },
        draft: defaults, busy: false, notice: "Defaults saved.", error: null,
      },
    }),
    SelectedIntegration: ({ id }) => ({ model: { ...model, integrationID: id } }),
    SubmitKey: () => model.busy || model.integrationID === "" ? { model } : {
      model: { ...model, busy: true, notice: null, error: null }, commands: [ConnectKey({ integrationID: model.integrationID })],
    },
    ConnectedKey: () => refreshSettings({ ...model, busy: false, notice: "API key saved in OpenCode." }),
    ConnectChatGpt: () => model.busy || model.authorization !== null ? { model } : {
      model: { ...model, busy: true, notice: null, error: null }, commands: [BeginChatGpt()],
    },
    Authorized: ({ authorization }) => ({ model: { ...model, authorization, busy: false } }),
    PollAuthorization: () => model.polling || model.busy || model.authorization === null ? { model } : {
      model: { ...model, polling: true }, commands: [PollChatGpt({ id: model.authorization.id })],
    },
    AuthorizationStatus: ({ id, status }) => {
      const next = { ...model, polling: false }
      if (model.authorization?.id !== id || status === "pending") return { model: next }
      if (status === "complete") {
        return refreshSettings({ ...next, authorization: null, notice: "ChatGPT connected." })
      }
      return { model: { ...next, authorization: null, error: "ChatGPT sign-in failed or expired. Start a new sign-in." } }
    },
    PollFailed: ({ id }) => ({
      model: { ...model, polling: false, error: model.authorization?.id === id ? "Could not check sign-in status. Retrying…" : model.error },
    }),
    CancelAuthorization: () => model.busy || model.authorization === null ? { model } : {
      model: { ...model, busy: true, error: null }, commands: [CancelChatGpt({ id: model.authorization.id })],
    },
    Cancelled: () => refreshSettings({ ...model, authorization: null, busy: false }),
    Failed: ({ error }) => ({ model: { ...model, busy: false, notice: null, error } }),
  })

export const settingsSubscriptions = Subscription.make<Model, Message>()((entry) => ({
  chatGptAuthorization: entry({ active: Schema.Boolean }, {
    modelToDependencies: (model) => ({ active: model.page === "settings" && model.settings.authorization !== null }),
    dependenciesToStream: ({ active }) => active
      ? Stream.tick("2 seconds").pipe(Stream.drop(1), Stream.map(() => emit(SettingsMessage.PollAuthorization())))
      : Stream.empty,
  }),
}))
