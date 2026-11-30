import { Effect, Schema, Stream } from "effect"
import { Command, Subscription, type Update } from "foldkit"

import { CredentialImportSelection, OpenCodeAccountSelection, ModelSettingsPatch, OpenCodeRemovalTarget, openAiProviderId } from "../api"
import { Message, type Model } from "./model"
import { ApiKeyInput, BrowserApi } from "./services"
import {
  canSaveModelSettings, changeSettingModel, connectionTargetId, defaultSelection, pipelineSelection, sameModel, sameImportSelection, sameRemoval,
  SettingsMessage, type SettingsModel,
} from "./settings-model"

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

const SaveModelSettings = Command.define("SaveModelSettings", {
  args: ModelSettingsPatch.fields,
  messages: [Message.SettingsEvent],
  execute: (payload) => request(Effect.gen(function*() {
    const client = yield* BrowserApi
    const settings = yield* client.settings.saveModelSettings({ payload, headers: intent })
    return emit(SettingsMessage.SavedModelSettings({ settings }))
  }).pipe(Effect.catchTag("InvalidOpenCodeSelection", () =>
    Effect.succeed(failed("A model or reasoning level is unavailable. Refresh and choose an enabled model.")),
  )), "Could not save model settings. Try again."),
})

export const ConnectKey = Command.define("ConnectOpenCodeKey", {
  args: { integrationID: Schema.String },
  messages: [Message.SettingsEvent],
  execute: ({ integrationID }) => request(Effect.gen(function*() {
    const key = yield* ApiKeyInput.use((input) => input.take(integrationID))
    if (key === null) return connectionFailed(integrationID, "Enter an API key.")
    const client = yield* BrowserApi
    yield* client.settings.connectKey({ payload: { integrationID, key }, headers: intent })
    return emit(SettingsMessage.ConnectedKey({ id: integrationID }))
  }), "OpenCode could not save the API key.", integrationID),
})

const AddProvider = Command.define("AddOpenCodeProvider", {
  args: { id: Schema.String },
  messages: [Message.SettingsEvent],
  execute: ({ id }) => request(Effect.gen(function*() {
    const client = yield* BrowserApi
    yield* client.settings.addProvider({ params: { id }, headers: intent })
    return emit(SettingsMessage.AddedProvider({ id }))
  }), "Could not add the provider. Refresh Settings and try again."),
})

const SaveProviderVisibility = Command.define("SaveProviderVisibility", {
  args: { id: Schema.String, enabled: Schema.Boolean },
  messages: [Message.SettingsEvent],
  execute: ({ id, enabled }) => request(Effect.gen(function*() {
    const client = yield* BrowserApi
    yield* client.settings.setProviderVisibility({ params: { id }, payload: { enabled }, headers: intent })
    return emit(SettingsMessage.ProviderVisibilitySaved({ id, enabled }))
  }), "Could not change model visibility. Try again.", id),
})

const RemoveConnection = Command.define("RemoveOpenCodeConnection", {
  args: { target: OpenCodeRemovalTarget },
  messages: [Message.SettingsEvent],
  execute: ({ target }) => Effect.gen(function*() {
    const client = yield* BrowserApi
    yield* client.settings.removeConnection({ payload: target, headers: intent })
    return emit(SettingsMessage.RemovedConnection({ target }))
  }).pipe(
    Effect.timeout("10 seconds"),
    Effect.catch(() => Effect.succeed(emit(SettingsMessage.FailedToRemoveConnection({ key: connectionTargetId(target) })))),
  ),
})

const ActivateConnection = Command.define("ActivateOpenCodeConnection", {
  args: { selection: OpenCodeAccountSelection },
  messages: [Message.SettingsEvent],
  execute: ({ selection }) => request(Effect.gen(function*() {
    const client = yield* BrowserApi
    yield* client.settings.activateConnection({ payload: selection, headers: intent })
    return emit(SettingsMessage.ActivatedConnection({ key: connectionTargetId(selection.target) }))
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
  }), "Could not start ChatGPT sign-in. Try again.", openAiProviderId),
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
  }), "Could not cancel ChatGPT sign-in. Try again.", openAiProviderId),
})

export const refreshSettings = (model: SettingsModel) => model.busy
  ? { model }
  : { model: { ...model, busy: true, error: null }, commands: [ReadSettings()] }

const clearConnectionError = (model: SettingsModel, key: string) => {
  const { [key]: _error, ...remaining } = model.connectionErrors
  return remaining
}

const connectionSaved = (model: SettingsModel, key: string, notice: string) => refreshSettings({
  ...model, notice, connectionErrors: clearConnectionError(model, key),
})

export const updateSettings = (model: SettingsModel, event: SettingsMessage) =>
  SettingsMessage.match<Update.Return<SettingsModel, Message, BrowserApi | ApiKeyInput>>(event, {
    Refresh: () => refreshSettings(model),
    Received: ({ data }) => ({
      model: {
        ...model,
        data,
        authorization: data.catalog.authorization,
        busy: false,
        error: null,
      },
    }),
    ChangedDefaultSelection: ({ scope, field, value }) => {
      if (model.busy || model.data === null) return { model }
      const selection = changeSettingModel(model, defaultSelection(model, scope), field, value)
      if (selection === undefined) return { model }
      const draft = { ...model.draft }
      if (sameModel(selection, model.data.defaults[scope] ?? null)) delete draft[scope]
      else draft[scope] = selection
      return { model: { ...model, draft, notice: null, error: null } }
    },
    ChangedPipelineSelection: ({ job, field, value }) => {
      if (model.busy || model.data === null) return { model }
      const selection = changeSettingModel(model, pipelineSelection(model, job), field, value)
      if (selection === undefined) return { model }
      const saved = model.data.pipelineModels.find((entry) => entry.job === job)?.model ?? null
      const pipelineDraft = model.pipelineDraft.filter((entry) => entry.job !== job)
      if (!sameModel(selection, saved)) pipelineDraft.push({ job, model: selection })
      return { model: { ...model, pipelineDraft, notice: null, error: null } }
    },
    SubmitModelSettings: () => canSaveModelSettings(model) ? {
      model: { ...model, busy: true, notice: null, error: null },
      commands: [SaveModelSettings({ defaults: model.draft, pipelineModels: model.pipelineDraft })],
    } : { model },
    SavedModelSettings: ({ settings }) => ({
      model: {
        ...model, data: model.data === null ? null : { ...model.data, ...settings },
        draft: {}, pipelineDraft: [], busy: false, notice: "Model settings saved.", error: null,
      },
    }),
    MountedConnections: () => ({ model }),
    OpenedConnectionPicker: () => model.data === null || model.busy ? { model } : {
      model: { ...model, connectionPickerOpen: true, expandedConnection: null, confirmingConnectionRemoval: null, connectionFilters: { ...model.connectionFilters, available: "" } },
    },
    ClosedConnectionPicker: () => ({ model: { ...model, connectionPickerOpen: false, expandedConnection: null } }),
    ChangedConnectionFilter: ({ group, text }) => ({
      model: { ...model, connectionFilters: { ...model.connectionFilters, [group]: text } },
    }),
    ToggledConnection: ({ key }) => ({
      model: { ...model, expandedConnection: model.expandedConnection === key ? null : key, confirmingConnectionRemoval: null },
    }),
    RequestedProviderAddition: ({ id }) => model.busy || !model.connectionPickerOpen ? { model } : {
      model: { ...model, busy: true, notice: null, error: null, connectionErrors: clearConnectionError(model, id) },
      commands: [AddProvider({ id })],
    },
    AddedProvider: ({ id }) => ({
      model: {
        ...model, busy: false, connectionPickerOpen: false, expandedConnection: id,
        connectionFilters: { ...model.connectionFilters, added: "" },
        data: model.data === null ? null : { ...model.data, addedProviders: [...new Set([...model.data.addedProviders, id])] },
      },
    }),
    SetProviderVisibility: ({ id, enabled }) => model.busy || model.expandedConnection !== id ? { model } : {
      model: { ...model, busy: true, notice: null, error: null, connectionErrors: clearConnectionError(model, id) },
      commands: [SaveProviderVisibility({ id, enabled })],
    },
    ProviderVisibilitySaved: ({ id, enabled }) => ({
      model: {
        ...model, busy: false,
        notice: enabled ? "Provider models shown." : "Provider models hidden.",
        data: model.data === null ? null : {
          ...model.data,
          disabledProviders: enabled ? model.data.disabledProviders.filter((entry) => entry !== id)
            : [...new Set([...model.data.disabledProviders, id])],
        },
      },
    }),
    SelectedConnectionAccount: ({ selection }) => model.busy || model.expandedConnection !== connectionTargetId(selection.target) ? { model } : {
      model: { ...model, busy: true, notice: null, error: null }, commands: [ActivateConnection({ selection })],
    },
    ActivatedConnection: ({ key }) => refreshSettings({
      ...model, busy: false, connectionErrors: clearConnectionError(model, key), notice: "Active connection updated.",
    }),
    CollapsedConnection: () => ({ model: { ...model, expandedConnection: null, confirmingConnectionRemoval: null } }),
    RequestedConnectionRemoval: ({ target }) => model.busy || model.expandedConnection !== connectionTargetId(target) ? { model } : {
      model: { ...model, confirmingConnectionRemoval: target },
    },
    CancelledConnectionRemoval: () => ({ model: { ...model, confirmingConnectionRemoval: null } }),
    ConfirmedConnectionRemoval: ({ target }) => {
      const key = connectionTargetId(target)
      if (model.busy || !sameRemoval(model.confirmingConnectionRemoval, target)
          || target.kind !== "provider" && key === openAiProviderId && model.authorization !== null) {
        return { model }
      }
      return {
        model: { ...model, busy: true, notice: null, connectionErrors: clearConnectionError(model, key) },
        commands: [RemoveConnection({ target })],
      }
    },
    RemovedConnection: ({ target }) => {
      const key = connectionTargetId(target)
      return refreshSettings({
        ...model, busy: false, notice: target.kind === "all" ? "Provider removed." : "Saved credentials removed.",
        confirmingConnectionRemoval: null,
        expandedConnection: target.kind === "all" && model.expandedConnection === key ? null : model.expandedConnection,
        connectionErrors: clearConnectionError(model, key),
      })
    },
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
      if (model.busy || model.expandedConnection !== id || !model.data?.catalog.providers.some((provider) => provider.id === id && provider.acceptsKey)) {
        return { model }
      }
      return {
        model: { ...model, busy: true, notice: null, error: null, connectionErrors: clearConnectionError(model, id) },
        commands: [ConnectKey({ integrationID: id })],
      }
    },
    ConnectedKey: ({ id }) => connectionSaved({ ...model, busy: false }, id, "API key saved in OpenCode."),
    ConnectionFailed: ({ key, error }) => ({
      model: { ...model, busy: false, notice: null, connectionErrors: { ...model.connectionErrors, [key]: error } },
    }),
    ConnectChatGpt: () => model.busy || model.authorization !== null || !model.data?.catalog.providers.find(({ id }) => id === openAiProviderId)?.subscription?.available ? { model } : {
      model: { ...model, busy: true, notice: null, error: null, connectionErrors: clearConnectionError(model, openAiProviderId) },
      commands: [BeginChatGpt()],
    },
    Authorized: ({ authorization }) => ({ model: { ...model, authorization, busy: false } }),
    PollAuthorization: () => model.polling || model.busy || model.authorization === null ? { model } : {
      model: { ...model, polling: true }, commands: [PollChatGpt({ id: model.authorization.id })],
    },
    AuthorizationStatus: ({ id, status }) => {
      const next = { ...model, polling: false }
      if (model.authorization?.id !== id) return { model: next }
      if (status === "pending") return { model: { ...next, connectionErrors: clearConnectionError(model, openAiProviderId) } }
      if (status === "complete") {
        return connectionSaved({ ...next, authorization: null }, openAiProviderId, "ChatGPT connected.")
      }
      return { model: {
        ...next, authorization: null,
        connectionErrors: { ...model.connectionErrors, [openAiProviderId]: "ChatGPT sign-in failed or expired. Start a new sign-in." },
      } }
    },
    PollFailed: ({ id }) => ({
      model: {
        ...model, polling: false,
        connectionErrors: model.authorization?.id === id
          ? { ...model.connectionErrors, [openAiProviderId]: "Could not check sign-in status. Retrying…" }
          : model.connectionErrors,
      },
    }),
    CancelAuthorization: () => model.busy || model.authorization === null ? { model } : {
      model: { ...model, busy: true, error: null }, commands: [CancelChatGpt({ id: model.authorization.id })],
    },
    Cancelled: () => refreshSettings({
      ...model, authorization: null, busy: false, connectionErrors: clearConnectionError(model, openAiProviderId),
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
