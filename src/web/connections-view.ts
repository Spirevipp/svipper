import { Option } from "effect"
import type { Html, HtmlBuilder } from "foldkit/html"

import type { OpenCodeCatalog, OpenCodeConnectionAccount, OpenCodeConnectionTarget } from "../api"
import { AnimateConnectionCards, ShowConnectionPicker } from "./connection-motion"
import { credentialImportView } from "./credential-import-view"
import { Message } from "./model"
import { apiKeyInputId } from "./services"
import { chatGptConnectionKey, providerConnectionKey, SettingsMessage, type SettingsModel } from "./settings-model"

type Connection = {
  readonly key: string
  readonly name: string
  readonly connected: boolean
  readonly needsAuth: boolean
  readonly removable: boolean
  readonly active: boolean
  readonly accounts: readonly OpenCodeConnectionAccount[]
} & ({ readonly kind: "chatgpt" } | {
  readonly kind: "provider"
  readonly id: string
  readonly acceptsKey: boolean
})

const emit = (event: SettingsMessage) => Message.SettingsEvent({ event })

const curatedConnectionOrder = new Map([
  chatGptConnectionKey,
  ...[
    "openai", "anthropic", "google", "openrouter", "mistral", "deepseek", "xai",
    "amazon-bedrock", "groq", "perplexity", "lm-studio",
  ].map(providerConnectionKey),
].map((key, index) => [key, index]))

const curatedRank = (connection: Connection) => curatedConnectionOrder.get(connection.key) ?? curatedConnectionOrder.size

const catalogConnections = (catalog: OpenCodeCatalog): Connection[] => [
  ...(catalog.chatGptAvailable || catalog.chatGptConnected || catalog.chatGptNeedsAuth ? [{
    kind: "chatgpt" as const,
    key: chatGptConnectionKey,
    name: "OpenAI Subscription",
    connected: catalog.chatGptConnected,
    needsAuth: catalog.chatGptNeedsAuth,
    removable: catalog.chatGptConnected || catalog.chatGptNeedsAuth,
    active: catalog.chatGptAccounts.some((account) => account.active),
    accounts: catalog.chatGptAccounts,
  }] : []),
  ...catalog.providers.map((provider) => ({
    ...provider,
    kind: "provider" as const,
    key: providerConnectionKey(provider.id),
    name: provider.id === "openai" ? `${provider.name} API Key` : provider.name,
  })),
]

const isConfigured = (connection: Connection) => connection.connected || connection.needsAuth
const targetFor = (connection: Connection): OpenCodeConnectionTarget => connection.kind === "chatgpt"
  ? { kind: "subscription" } : { kind: "provider", id: connection.id }

export const activeConnectionName = (catalog: OpenCodeCatalog, providerId: string) =>
  catalogConnections(catalog).find((connection) => connection.active &&
    (connection.kind === "chatgpt" ? providerId === "openai" : connection.id === providerId))?.name

const connectionChoice = (model: SettingsModel, connection: Connection, h: HtmlBuilder<Message>): Html[] => {
  const { accounts } = connection
  const target = targetFor(connection)
  const choose = (accountId: string) => emit(SettingsMessage.SelectedConnectionAccount({ selection: { target, accountId } }))
  if (accounts.length > 1) {
    const active = accounts.find((account) => account.active)?.id ?? ""
    return [h.label([h.Class("task-field")], [
      h.span([], ["Account to use"]),
      h.select([
        h.Class("task-field__control dropdown"), h.Value(active), h.OnChange(choose),
        h.Disabled(model.busy || accounts.every((account) => account.needsAuth)),
      ], [
        ...(active === "" ? [h.option([h.Value(""), h.Disabled(true), h.Selected(true)], ["Choose an account"])] : []),
        ...accounts.map((account) => h.option([
          h.Key(account.id), h.Value(account.id), h.Selected(account.active), h.Disabled(account.needsAuth),
        ], [account.needsAuth ? `${account.label} (needs authentication)` : account.label])),
      ]),
    ])]
  }
  const account = accounts[0]
  if (account && !account.active && !account.needsAuth) return [h.button([
    h.Class("button button--compact button--primary connection-card__action"), h.Type("button"),
    h.Disabled(model.busy), h.OnClick(choose(account.id)),
  ], ["Use this connection"])]
  if (connection.connected && !connection.active && accounts.length === 0) {
    return [h.p([h.Class("connection-card__hint")], ["OpenCode uses this environment connection when the provider has no saved accounts."])]
  }
  return []
}

const chatGptDetails = (model: SettingsModel, connection: Connection, h: HtmlBuilder<Message>): Html[] => {
  const auth = model.authorization
  return auth === null ? [h.button([
    h.Class("button button--compact connection-card__action"), h.Type("button"),
    h.Disabled(model.busy || model.data?.catalog.chatGptAvailable !== true),
    h.OnClick(emit(SettingsMessage.ConnectChatGpt())),
  ], [isConfigured(connection) ? "Sign in again" : "Sign in with ChatGPT"])] : [
    h.p([h.Class("connection-card__hint"), h.Role("status")], ["Waiting for browser authorization."]),
    h.div([h.Class("connection-card__actions")], [
      h.a([
        h.Class("button button--primary button--compact connection-card__link"), h.Href(auth.url),
        h.Target("_blank"), h.Rel("noopener noreferrer"),
      ], ["Open ChatGPT sign-in"]),
      h.button([
        h.Class("button button--compact"), h.Type("button"), h.Disabled(model.busy),
        h.OnClick(emit(SettingsMessage.CancelAuthorization())),
      ], ["Cancel sign-in"]),
    ]),
  ]
}

const providerDetails = (
  model: SettingsModel, connection: Extract<Connection, { kind: "provider" }>, h: HtmlBuilder<Message>,
): Html => connection.acceptsKey ? h.form([
  h.Class("connection-card__form"), h.OnSubmit(emit(SettingsMessage.SubmitKey({ id: connection.id }))),
], [
  h.label([h.Class("task-field")], [
    h.span([], [isConfigured(connection) ? "New API key" : "API key"]),
    h.input([
      h.Id(apiKeyInputId(connection.id)), h.Class("task-field__control"), h.Type("password"),
      h.Autocomplete("off"), h.Required(true), h.Maxlength(4096), h.Disabled(model.busy),
    ]),
  ]),
  h.button([
    h.Class("button button--compact"), h.Type("submit"), h.Disabled(model.busy),
  ], [isConfigured(connection) ? "Update API key" : "Save API key"]),
]) : h.p([h.Class("connection-card__hint")], ["Managed by OpenCode."])

const removeConnectionAction = (model: SettingsModel, connection: Connection, h: HtmlBuilder<Message>): Html => {
  const confirming = model.confirmingConnectionRemoval === connection.key
  const disabled = model.busy || connection.kind === "chatgpt" && model.authorization !== null
  const target = targetFor(connection)
  return h.div([h.Class("connection-card__removal")], [
    ...(confirming ? [h.p([
      h.Key("confirmation"), h.Id("connection-removal-confirmation"), h.Class("connection-card__error"), h.Role("alert"),
    ], [
      `Remove the saved credentials for ${connection.name} from OpenCode?`,
    ])] : []),
    h.div([h.Key("actions"), h.Class("connection-card__actions")], [
      h.button([
        h.Class(`button button--compact${confirming ? "" : " button--danger"}`), h.Type("button"),
        h.Disabled(confirming ? model.busy : disabled),
        h.OnClick(emit(confirming ? SettingsMessage.CancelledConnectionRemoval() : SettingsMessage.RequestedConnectionRemoval({ key: connection.key }))),
      ], [confirming ? "Cancel" : "Remove"]),
      ...(confirming ? [h.button([
        h.Class("button button--compact button--danger"), h.Type("button"), h.Disabled(disabled),
        h.AriaDescribedBy("connection-removal-confirmation"), h.OnClick(emit(SettingsMessage.ConfirmedConnectionRemoval({ target }))),
      ], [model.busy ? "Removing…" : "Remove connection"])] : []),
    ]),
  ])
}

const connectionCard = (model: SettingsModel, connection: Connection, h: HtmlBuilder<Message>): Html => {
  const expanded = model.expandedConnection === connection.key
  const error = model.connectionErrors[connection.key]
  const pending = connection.kind === "chatgpt" && model.authorization !== null
  const needsAuth = connection.accounts.find((account) => account.active)?.needsAuth ?? connection.needsAuth
  const state = error !== undefined ? "error" : pending ? "pending" : needsAuth ? "error" : connection.connected ? "connected" : "available"
  const label = error !== undefined ? "Error" : pending ? "Signing in" : needsAuth ? "Needs authentication"
    : connection.connected && !connection.active ? "Connected" : ""
  const detailsId = `connection-details-${encodeURIComponent(connection.key)}`
  return h.li([h.Key(connection.key), h.Class(`connection-card connection-card--${state}${expanded ? " connection-card--expanded" : ""}`)], [
    h.span([h.Class("connection-card__surface"), h.AriaHidden(true)], []),
    h.button([
      h.Class("connection-card__toggle"), h.Type("button"), h.AriaExpanded(expanded),
      ...(expanded ? [h.AriaControls(detailsId)] : []),
      h.OnClick(emit(SettingsMessage.ToggledConnection({ key: connection.key }))),
    ], [
      h.span([h.Class("connection-card__name")], [connection.name]),
      h.span([h.Class("connection-card__chevron"), h.AriaHidden(true)], []),
      ...(label === "" && !connection.active ? [] : [h.span([h.Class("connection-card__status")], [
        ...(connection.active ? [h.span([h.Class("status-tag status-tag--active")], ["In use"])] : []),
        label,
      ])]),
    ]),
    ...(expanded ? [h.div([h.Id(detailsId), h.Class("connection-card__details")], [
      ...(error === undefined ? [] : [h.p([h.Class("connection-card__error"), h.Role("alert")], [error])]),
      ...(needsAuth && error === undefined && !pending ? [
        h.p([h.Class("connection-card__hint")], ["OpenCode needs fresh credentials for this connection."]),
      ] : []),
      ...connectionChoice(model, connection, h),
      ...(connection.kind === "chatgpt" ? chatGptDetails(model, connection, h) : [providerDetails(model, connection, h)]),
      ...(connection.removable ? [removeConnectionAction(model, connection, h)] : []),
    ])] : []),
  ])
}

type ConnectionGroup = "configured" | "available"

const search = (group: ConnectionGroup, model: SettingsModel, h: HtmlBuilder<Message>): Html => {
  const label = group === "configured" ? "Search connections" : "Search available connections"
  return h.input([
    h.Class("task-field__control connections__search"), h.Type("search"), h.AriaLabel(label),
    h.Placeholder(`${label}…`), h.Value(model.connectionFilters[group]), h.Autofocus(group === "available"),
    h.OnInput((text) => emit(SettingsMessage.ChangedConnectionFilter({ group, text }))),
  ])
}

const canvas = (group: ConnectionGroup, model: SettingsModel, connections: readonly Connection[], h: HtmlBuilder<Message>): Html => {
  const query = model.connectionFilters[group].trim().toLowerCase()
  const matches = group === "available" && query === ""
    ? connections.toSorted((left, right) => curatedRank(left) - curatedRank(right))
    : connections.filter((connection) => {
      const alias = connection.kind === "chatgpt" ? "chatgpt subscription" : connection.id.toLowerCase()
      return connection.name.toLowerCase().includes(query) || alias.includes(query)
    })
  const empty = model.data === null ? model.busy ? "Loading connections…" : "Connections are unavailable."
    : query !== "" ? "No matching connections."
    : group === "configured" ? "No configured connections yet." : "No connections available to add."
  return h.div([
    h.Class(`connections__canvas${group === "available" ? " connections__canvas--scroll" : ""}`),
    h.OnMount(AnimateConnectionCards()),
  ], [matches.length === 0
    ? h.p([h.Class("connections__empty"), h.Role("status")], [empty])
    : h.ul([h.Class("connections__cards"), h.Role("list"), h.AriaLabel(`${group === "configured" ? "Configured" : "Available"} connections`)],
      matches.map((connection) => connectionCard(model, connection, h))),
  ])
}

export const connectionsView = (model: SettingsModel, h: HtmlBuilder<Message>): Html => {
  const connections = model.data === null ? [] : catalogConnections(model.data.catalog)
  const configured = connections.filter(isConfigured)
  const closePicker = emit(SettingsMessage.ClosedConnectionPicker())
  return h.section([h.Class("panel connections"), h.AriaLabelledBy("connections-title")], [
    h.div([h.Class("panel__heading connections__toolbar")], [
      h.h2([h.Id("connections-title"), h.Class("panel__title")], ["Connections"]),
      search("configured", model, h),
      h.button([
        h.Class("button button--compact"), h.Type("button"), h.AriaHasPopup("dialog"), h.Disabled(model.busy),
        h.OnClick(emit(SettingsMessage.OpenedCredentialImport())),
      ], ["Import"]),
      h.button([
        h.Class("button button--compact"), h.Type("button"), h.AriaHasPopup("dialog"), h.Disabled(model.data === null),
        h.OnClick(emit(SettingsMessage.OpenedConnectionPicker())),
      ], ["Add"]),
    ]),
    canvas("configured", model, configured, h),
    ...credentialImportView(model, h),
    ...(model.connectionPickerOpen ? [h.dialog([
      h.Class("panel connections connections--picker"), h.AriaLabelledBy("add-connection-title"),
      h.OnMount(ShowConnectionPicker()), h.OnCancel(closePicker),
      h.OnKeyDownPreventDefault((key) => key === "Escape" ? Option.some(closePicker) : Option.none()),
    ], [
      h.div([h.Class("panel__heading connections__toolbar")], [
        h.h2([h.Id("add-connection-title"), h.Class("panel__title")], ["Add connection"]),
        search("available", model, h),
        h.button([
          h.Class("button button--compact connections__close"), h.Type("button"), h.AriaLabel("Close add connection"),
          h.OnClick(closePicker),
        ], ["×"]),
      ]),
      canvas("available", model, connections.filter((connection) => !isConfigured(connection)), h),
    ])] : []),
  ])
}
