import { Effect, Schema, Stream } from "effect"
import { Command, Subscription, type Update } from "foldkit"

import { CredentialImportSelection, InvalidOpenCodeSelection, OpenCodeAccountSelection, OpenCodeConnectionTarget, OpenCodeDefaults } from "../api"
import { Message, type Model } from "./model"
import { ApiKeyInput, BrowserApi } from "./services"
import { chatGptConnectionKey, connectionTargetKey, modelKey, providerConnectionKey, sameDefaults, sameImportSelection, SettingsMessage, type SettingsModel } from "./settings-model"

const emit = (event: SettingsMessage) => Message.SettingsEvent({ event })
const intent = { "x-svipper-intent": "settings" } as const
const failed = (error: string) => emit(SettingsMessage.Failed({ error }))
const connectionFailed = (key: string, error: string) => emit(SettingsMessage.ConnectionFailed({ key, error }))

const request = <A, E, R>(operation: Effect.Effect<A, E, R>, error: string, connectionKey?: string) => operation.pipe(
  Effect.timeout("10 seconds"),
  Effect.catch(() => Effect.succeed(connectionKey === undefined ? failed(error) : connectionFailed(connectionKey, error))),
)

const ReadSettings = Command.define("ReadOpenCodeSettings", {
  messages: [Message.SettingsEvent],
  execute: request(Effect.gen(function*() {
    const client = yield* BrowserApi
    return emit(SettingsMessage.Received({ data: yield* client.settings.read() }))
  }), "Could not load OpenCode settings. Use Refresh to try again."),
})

const SaveDefaults = Command.define("SaveOpenCodeDefaults", {
  args: { defaults: OpenCodeDefaults },
  messages: [Message.SettingsEvent],
  execute: ({ defaults }) => request(Effect.gen(function*() {
    const client = yield* BrowserApi
    const saved = yield* client.settings.save({ payload: defaults, headers: intent })
    return emit(SettingsMessage.Saved({ defaults: saved }))
  }).pipe(Effect.catch((error) => error instanceof InvalidOpenCodeSelection
    ? Effect.succeed(failed("That model or reasoning level is no longer available. Refresh the catalog."))
    : Effect.fail(error))), "Could not save the default model."),
})

export const ConnectKey = Command.define("ConnectOpenCodeKey", {
  args: { integrationID: Schema.String },
  messages: [Message.SettingsEvent],
  execute: ({ integrationID }) => request(Effect.gen(function*() {
    const key = yield* ApiKeyInput.use((input) => input.take(integrationID))
    if (key === null) return connectionFailed(providerConnectionKey(integrationID), "Enter an API key.")
    const client = yield* BrowserApi
    yield* client.settings.connectKey({ payload: { integrationID, key }, headers: intent })
    return emit(SettingsMessage.ConnectedKey({ id: integrationID }))
  }), "OpenCode could not save the API key.", providerConnectionKey(integrationID)),
})

const RemoveConnection = Command.define("RemoveOpenCodeConnection", {
  args: { target: OpenCodeConnectionTarget },
  messages: [Message.SettingsEvent],
  execute: ({ target }) => Effect.gen(function*() {
    const client = yield* BrowserApi
    yield* client.settings.removeConnection({ payload: target, headers: intent })
    return emit(SettingsMessage.RemovedConnection({ key: connectionTargetKey(target) }))
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.catch(() => Effect.succeed(emit(SettingsMessage.FailedToRemoveConnection({ key: connectionTargetKey(target) })))),
  ),
})

const ActivateConnection = Command.define("ActivateOpenCodeConnection", {
  args: { selection: OpenCodeAccountSelection },
  messages: [Message.SettingsEvent],
  execute: ({ selection }) => request(Effect.gen(function*() {
    const client = yield* BrowserApi
    yield* client.settings.activateConnection({ payload: selection, headers: intent })
    return emit(SettingsMessage.ActivatedConnection({ key: connectionTargetKey(selection.target) }))
  }), "Could not switch the active connection. Refresh Settings and try again."),
})

const PreviewCredentialImport = Command.define("PreviewCredentialImport", {
  messages: [Message.SettingsEvent],
  execute: Effect.gen(function*() {
    const client = yield* BrowserApi
    return emit(SettingsMessage.ReceivedCredentialImport({ sources: yield* client.settings.previewCredentialImport() }))
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.catch(() => Effect.succeed(emit(SettingsMessage.FailedCredentialImport({ error: "Could not read the local OpenCode accounts." })))),
  ),
})

const ImportCredentials = Command.define("ImportCredentials", {
  args: { selections: Schema.Array(CredentialImportSelection) },
  messages: [Message.SettingsEvent],
  execute: ({ selections }) => Effect.gen(function*() {
    const client = yield* BrowserApi
    const result = yield* client.settings.importCredentials({ payload: { selections }, headers: intent })
    return emit(SettingsMessage.CompletedCredentialImport({ result }))
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.catch(() => Effect.succeed(emit(SettingsMessage.FailedCredentialImport({ error: "Could not complete the import. You can retry the selected accounts." })))),
  ),
})

const BeginChatGpt = Command.define("BeginChatGpt", {
  messages: [Message.SettingsEvent],
  execute: request(Effect.gen(function*() {
    const client = yield* BrowserApi
    const authorization = yield* client.settings.startChatGpt({ headers: intent })
    return emit(SettingsMessage.Authorized({ authorization }))
  }), "Could not start ChatGPT sign-in. Try again.", chatGptConnectionKey),
})

const PollChatGpt = Command.define("PollChatGpt", {
  args: { id: Schema.String },
  messages: [Message.SettingsEvent],
  execute: ({ id }) => Effect.gen(function*() {
    const client = yield* BrowserApi
    const { status } = yield* client.settings.chatGptStatus({ params: { id } })
    return emit(SettingsMessage.AuthorizationStatus({ id, status }))
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.catch(() => Effect.succeed(emit(SettingsMessage.PollFailed({ id })))),
  ),
})

const CancelChatGpt = Command.define("CancelChatGpt", {
  args: { id: Schema.String },
  messages: [Message.SettingsEvent],
  execute: ({ id }) => request(Effect.gen(function*() {
    const client = yield* BrowserApi
    yield* client.settings.cancelChatGpt({ params: { id }, headers: intent })
    return emit(SettingsMessage.Cancelled())
  }), "Could not cancel ChatGPT sign-in. Try again.", chatGptConnectionKey),
})

export const refreshSettings = (model: SettingsModel) => model.busy
  ? { model }
  : { model: { ...model, busy: true, error: null }, commands: [ReadSettings()] }

const clearConnectionError = (model: SettingsModel, key: string) => {
  const { [key]: _error, ...remaining } = model.connectionErrors
  return remaining
}

const connectionSaved = (model: SettingsModel, key: string, notice: string) => {
  const added = model.connectionPickerOpen && model.expandedConnection === key
  return refreshSettings({
    ...model, notice, connectionErrors: clearConnectionError(model, key),
    connectionPickerOpen: model.connectionPickerOpen && !added,
    connectionFilters: added ? { ...model.connectionFilters, configured: "" } : model.connectionFilters,
  })
}

export const updateSettings = (model: SettingsModel, event: SettingsMessage) =>
  SettingsMessage.match<Update.Return<SettingsModel, Message, BrowserApi | ApiKeyInput>>(event, {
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
    MountedConnections: () => ({ model }),
    OpenedConnectionPicker: () => model.data === null ? { model } : {
      model: { ...model, connectionPickerOpen: true, connectionFilters: { ...model.connectionFilters, available: "" } },
    },
    ClosedConnectionPicker: () => ({ model: { ...model, connectionPickerOpen: false } }),
    ChangedConnectionFilter: ({ group, text }) => ({
      model: { ...model, connectionFilters: { ...model.connectionFilters, [group]: text } },
    }),
    ToggledConnection: ({ key }) => ({
      model: { ...model, expandedConnection: model.expandedConnection === key ? null : key, confirmingConnectionRemoval: null },
    }),
    SelectedConnectionAccount: ({ selection }) => model.busy || model.expandedConnection !== connectionTargetKey(selection.target) ? { model } : {
      model: { ...model, busy: true, notice: null, error: null }, commands: [ActivateConnection({ selection })],
    },
    ActivatedConnection: ({ key }) => refreshSettings({
      ...model, busy: false, connectionErrors: clearConnectionError(model, key), notice: "Active connection updated.",
    }),
    CollapsedConnection: () => ({ model: { ...model, expandedConnection: null, confirmingConnectionRemoval: null } }),
    RequestedConnectionRemoval: ({ key }) => model.busy || model.expandedConnection !== key ? { model } : {
      model: { ...model, confirmingConnectionRemoval: key },
    },
    CancelledConnectionRemoval: () => ({ model: { ...model, confirmingConnectionRemoval: null } }),
    ConfirmedConnectionRemoval: ({ target }) => {
      const key = connectionTargetKey(target)
      if (model.busy || model.confirmingConnectionRemoval !== key || target.kind === "subscription" && model.authorization !== null) {
        return { model }
      }
      return {
        model: { ...model, busy: true, notice: null, connectionErrors: clearConnectionError(model, key) },
        commands: [RemoveConnection({ target })],
      }
    },
    RemovedConnection: ({ key }) => refreshSettings({
      ...model, busy: false, notice: "Saved credentials removed.", confirmingConnectionRemoval: null,
      expandedConnection: model.expandedConnection === key ? null : model.expandedConnection,
      connectionErrors: clearConnectionError(model, key),
    }),
    FailedToRemoveConnection: ({ key }) => refreshSettings({
      ...model, busy: false, notice: null,
      connectionErrors: { ...model.connectionErrors, [key]: "Could not complete removal. Check the connection and try again." },
    }),
    OpenedCredentialImport: () => model.busy ? { model } : {
      model: { ...model, busy: true, credentialImport: { sources: null, selections: [], error: null } },
      commands: [PreviewCredentialImport()],
    },
    ClosedCredentialImport: () => ({ model: { ...model, credentialImport: null } }),
    ReceivedCredentialImport: ({ sources }) => ({
      model: {
        ...model, busy: false,
        credentialImport: model.credentialImport === null ? null : { ...model.credentialImport, sources },
      },
    }),
    ToggledCredentialImportSelection: ({ selection }) => {
      const state = model.credentialImport
      if (state === null || model.busy) return { model }
      const selected = state.selections.some((item) => sameImportSelection(item, selection))
      const selections = selected ? state.selections.filter((item) => !sameImportSelection(item, selection)) : [...state.selections, selection]
      return { model: { ...model, credentialImport: { ...state, selections } } }
    },
    SubmittedCredentialImport: () => {
      const state = model.credentialImport
      if (model.busy || state === null || state.selections.length === 0) return { model }
      return {
        model: { ...model, busy: true, credentialImport: { ...state, error: null }, notice: null, error: null },
        commands: [ImportCredentials({ selections: state.selections })],
      }
    },
    CompletedCredentialImport: ({ result }) => {
      const summary = `${result.imported} imported, ${result.skipped} skipped, ${result.failed} failed.`
      const state = model.credentialImport
      return refreshSettings({
        ...model, busy: false,
        notice: result.failed > 0 && state !== null ? null : summary,
        credentialImport: result.failed > 0 && state !== null ? { ...state, error: summary } : null,
      })
    },
    FailedCredentialImport: ({ error }) => ({
      model: {
        ...model, busy: false,
        error: model.credentialImport === null ? error : model.error,
        credentialImport: model.credentialImport === null ? null : { ...model.credentialImport, error },
      },
    }),
    SubmitKey: ({ id }) => {
      const key = providerConnectionKey(id)
      if (model.busy || model.expandedConnection !== key || !model.data?.catalog.providers.some((provider) => provider.id === id && provider.acceptsKey)) {
        return { model }
      }
      return {
        model: { ...model, busy: true, notice: null, error: null, connectionErrors: clearConnectionError(model, key) },
        commands: [ConnectKey({ integrationID: id })],
      }
    },
    ConnectedKey: ({ id }) => connectionSaved({ ...model, busy: false }, providerConnectionKey(id), "API key saved in OpenCode."),
    ConnectionFailed: ({ key, error }) => ({
      model: { ...model, busy: false, notice: null, connectionErrors: { ...model.connectionErrors, [key]: error } },
    }),
    ConnectChatGpt: () => model.busy || model.authorization !== null || !model.data?.catalog.chatGptAvailable ? { model } : {
      model: { ...model, busy: true, notice: null, error: null, connectionErrors: clearConnectionError(model, chatGptConnectionKey) },
      commands: [BeginChatGpt()],
    },
    Authorized: ({ authorization }) => ({ model: { ...model, authorization, busy: false } }),
    PollAuthorization: () => model.polling || model.busy || model.authorization === null ? { model } : {
      model: { ...model, polling: true }, commands: [PollChatGpt({ id: model.authorization.id })],
    },
    AuthorizationStatus: ({ id, status }) => {
      const next = { ...model, polling: false }
      if (model.authorization?.id !== id) return { model: next }
      if (status === "pending") return { model: { ...next, connectionErrors: clearConnectionError(model, chatGptConnectionKey) } }
      if (status === "complete") {
        return connectionSaved({ ...next, authorization: null }, chatGptConnectionKey, "ChatGPT connected.")
      }
      return { model: {
        ...next, authorization: null,
        connectionErrors: { ...model.connectionErrors, [chatGptConnectionKey]: "ChatGPT sign-in failed or expired. Start a new sign-in." },
      } }
    },
    PollFailed: ({ id }) => ({
      model: {
        ...model, polling: false,
        connectionErrors: model.authorization?.id === id
          ? { ...model.connectionErrors, [chatGptConnectionKey]: "Could not check sign-in status. Retrying…" }
          : model.connectionErrors,
      },
    }),
    CancelAuthorization: () => model.busy || model.authorization === null ? { model } : {
      model: { ...model, busy: true, error: null }, commands: [CancelChatGpt({ id: model.authorization.id })],
    },
    Cancelled: () => refreshSettings({
      ...model, authorization: null, busy: false, connectionErrors: clearConnectionError(model, chatGptConnectionKey),
    }),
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
