import { Option } from "effect"
import type { Html, HtmlBuilder } from "foldkit/html"

import { builtInOpenCodeProviderId, openAiProviderId, type OpenCodeCatalog, type OpenCodeConnectionTarget, type OpenCodeProvider, type OpenCodeRemovalTarget } from "../api"
import { AnimateConnectionCards, ShowConnectionPicker } from "./connection-motion"
import { credentialImportView } from "./credential-import-view"
import { Message, type Model } from "./model"
import { connectionUsageView } from "./provider-usage-view"
import { apiKeyInputId } from "./services"
import { providerModelsVisible, sameRemoval, SettingsMessage, type SettingsModel } from "./settings-model"
import { toggleSwitch } from "./toggle-switch"

type Connection = OpenCodeProvider["connection"]
type ConnectionMethod = {
  readonly target: OpenCodeConnectionTarget
  readonly label: string
  readonly status: Connection
}

const emit = (event: SettingsMessage) => Message.SettingsEvent({ event })

const curatedProviders = new Map<string, { description: string; models?: string }>([
  ["openai", { description: "General-purpose and coding models from OpenAI.", models: "GPT, Codex" }],
  ["anthropic", { description: "Models for coding, reasoning, and analysis.", models: "Claude Opus, Claude Sonnet, Claude Haiku" }],
  ["google", { description: "Models for text, images, and long documents.", models: "Gemini Pro, Gemini Flash" }],
  ["openrouter", { description: "Access models from multiple providers through one API." }],
  ["mistral", { description: "Models for general work and coding.", models: "Mistral Large, Codestral" }],
  ["deepseek", { description: "Models for reasoning and coding.", models: "DeepSeek" }],
  ["xai", { description: "Models for general work and reasoning.", models: "Grok" }],
  ["amazon-bedrock", { description: "AWS-managed access to models from multiple providers." }],
  ["groq", { description: "Hosted inference for open-weight models." }],
  ["perplexity", { description: "Models for web-grounded answers.", models: "Sonar" }],
  ["lm-studio", { description: "Run models locally through LM Studio." }],
])
const curatedOrder = [...curatedProviders.keys()]
const curatedRank = (id: string) => curatedProviders.has(id) ? curatedOrder.indexOf(id) : curatedOrder.length

const connectionMethods = (provider: OpenCodeProvider): ConnectionMethod[] => [
  ...(provider.subscription === null ? [] : [{
    target: { kind: "subscription" as const }, label: "Subscription", status: provider.subscription,
  }]),
  ...(provider.subscription !== null && !provider.acceptsKey && !provider.connection.active && !provider.connection.removable ? [] : [{
    target: { kind: "provider" as const, id: provider.id }, label: provider.acceptsKey ? "API key" : "OpenCode", status: provider.connection,
  }]),
]

const isConnected = (provider: OpenCodeProvider) => provider.connection.active || provider.subscription?.active === true
const needsAuth = (status: Connection) =>
  status.accounts.find((account) => account.active)?.needsAuth ?? (!status.connected && status.needsAuth)

export const activeConnectionName = (catalog: OpenCodeCatalog, providerId: string) => {
  const provider = catalog.providers.find(({ id }) => id === providerId)
  if (!provider || !isConnected(provider)) return undefined
  const methods = connectionMethods(provider)
  const active = methods.find(({ status }) => status.active)
  return methods.length > 1 && active ? `${provider.name} ${active.label}` : provider.name
}

const chooseAccount = (target: OpenCodeConnectionTarget, accountId: string) =>
  emit(SettingsMessage.SelectedConnectionAccount({ selection: { target, accountId } }))

const methodSwitch = (methods: readonly ConnectionMethod[], model: SettingsModel, h: HtmlBuilder<Message>): Html => h.div([
  h.Class("connection-card__switch"), h.Role("group"), h.AriaLabel("Use for new runs"),
], [
  h.span([h.Class("connection-card__switch-label")], ["Use for new runs"]),
  h.div([h.Class("connection-card__segments")], methods.map(({ target, label, status }) => {
    const account = status.accounts.find((entry) => !entry.needsAuth)
    return h.button([
      h.Key(target.kind), h.Class("connection-card__segment"), h.Type("button"), h.AriaPressed(String(status.active)),
      h.Disabled(model.busy || !status.active && account === undefined),
      ...(status.active || account === undefined ? [] : [h.OnClick(chooseAccount(target, account.id))]),
    ], [label])
  })),
])

const accountChoice = ({ target, status }: ConnectionMethod, model: SettingsModel, h: HtmlBuilder<Message>): Html[] => {
  const { accounts } = status
  if (accounts.length < 2) {
    const account = accounts[0]
    if (target.kind !== "subscription" || !account) return []
    return [h.p([h.Class("connection-card__hint connection-card__identity")], [
      account.email ? `ChatGPT account · ${account.email}` : "Account email unavailable",
    ])]
  }
  const active = accounts.find((account) => account.active)?.id ?? ""
  return [h.label([h.Class("task-field")], [
    h.span([], [target.kind === "subscription" ? "Subscription account" : "Account to use"]),
    h.select([
      h.Class("task-field__control dropdown"), h.Value(active), h.OnChange((id) => chooseAccount(target, id)),
      h.Disabled(model.busy || accounts.every((account) => account.needsAuth)),
    ], [
      ...(active === "" ? [h.option([h.Value(""), h.Disabled(true), h.Selected(true)], ["Choose an account"])] : []),
      ...accounts.map((account) => h.option([
        h.Key(account.id), h.Value(account.id), h.Selected(account.active), h.Disabled(account.needsAuth),
      ], [`${account.email ?? account.label}${account.needsAuth ? " (needs authentication)" : ""}`])),
    ]),
  ])]
}

const subscriptionDetails = (
  model: SettingsModel, status: NonNullable<OpenCodeProvider["subscription"]>, h: HtmlBuilder<Message>,
): Html[] => {
  const auth = model.authorization
  return auth === null ? [h.button([
    h.Class("button button--compact connection-card__action"), h.Type("button"),
    h.Disabled(model.busy || !status.available), h.OnClick(emit(SettingsMessage.ConnectChatGpt())),
  ], [status.removable ? "Sign in again" : "Sign in with ChatGPT"])] : [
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

const apiKeyDetails = (model: SettingsModel, provider: OpenCodeProvider, h: HtmlBuilder<Message>): Html => {
  if (!provider.acceptsKey) return h.p([h.Class("connection-card__hint")], ["Managed by OpenCode."])
  const form = h.form([
    h.Class("connection-card__form"), h.OnSubmit(emit(SettingsMessage.SubmitKey({ id: provider.id }))),
  ], [
    h.label([h.Class("task-field")], [
      h.span([], [provider.connection.removable ? "New API key" : "API key"]),
      h.input([
        h.Id(apiKeyInputId(provider.id)), h.Class("task-field__control"), h.Type("password"),
        h.Autocomplete("off"), h.Required(true), h.Maxlength(4096), h.Disabled(model.busy),
      ]),
    ]),
    h.button([h.Class("button button--compact"), h.Type("submit"), h.Disabled(model.busy)], ["Save API key"]),
  ])
  if (provider.id === builtInOpenCodeProviderId) return h.details([h.Class("connection-card__key-details")], [
    h.summary([], [provider.connection.removable ? "Update Console API key" : "Connect OpenCode Console"]),
    form,
  ])
  return provider.connection.connected ? h.details([h.Class("connection-card__key-details")], [
    h.summary([], [provider.connection.removable ? "Update API key" : "Use a saved API key"]),
    form,
  ]) : form
}

const removeAction = (
  model: SettingsModel, target: OpenCodeRemovalTarget, label: string, prompt: string, h: HtmlBuilder<Message>,
): Html => {
  const confirming = sameRemoval(model.confirmingConnectionRemoval, target)
  const disabled = model.busy || model.authorization !== null
    && (target.kind === "subscription" || target.kind === "all" && target.id === openAiProviderId)
  return h.div([h.Class("connection-card__removal")], [
    ...(confirming ? [h.p([h.Class("connection-card__error"), h.Role("alert")], [prompt])] : []),
    h.div([h.Class("connection-card__actions")], [
      ...(confirming ? [h.button([
        h.Class("button button--compact"), h.Type("button"), h.Disabled(model.busy),
        h.OnClick(emit(SettingsMessage.CancelledConnectionRemoval())),
      ], ["Cancel"])] : []),
      h.button([
        h.Class("button button--compact button--danger"), h.Type("button"), h.Disabled(disabled),
        h.OnClick(emit(confirming
          ? SettingsMessage.ConfirmedConnectionRemoval({ target }) : SettingsMessage.RequestedConnectionRemoval({ target }))),
      ], [confirming && model.busy ? "Removing…" : label]),
    ]),
  ])
}

const providerDetails = (
  provider: OpenCodeProvider, hasModels: boolean, model: SettingsModel, usage: Model["providerUsage"], h: HtmlBuilder<Message>,
): Html[] => {
  const methods = connectionMethods(provider)
  const dual = methods.length > 1
  const builtIn = provider.id === builtInOpenCodeProviderId
  const enabled = providerModelsVisible(model, provider.id)
  const error = model.connectionErrors[provider.id]
  const removable = methods.some(({ status }) => status.removable)
  return [
    ...(error === undefined ? [] : [h.p([h.Class("connection-card__error"), h.Role("alert")], [error])]),
    toggleSwitch({
      label: "Show models in selector", checked: enabled, disabled: model.busy,
      onClick: emit(SettingsMessage.SetProviderVisibility({ id: provider.id, enabled: !enabled })),
    }, h),
    ...(builtIn ? [h.p([h.Class("connection-card__hint")], ["Built-in models are available as OpenCode offers them. Connect OpenCode Console to access paid models."])] : []),
    ...(dual && isConnected(provider) ? [methodSwitch(methods, model, h)] : []),
    h.div([h.Class(`connection-card__methods${dual ? " connection-card__methods--dual" : ""}`)], methods.map((method) => {
      const { label, status, target } = method
      const subscription = target.kind === "subscription" ? provider.subscription : null
      const methodStatus = needsAuth(status) ? "Needs authentication" : !status.connected ? "Not set up"
        : status.accounts.length === 0 ? "From environment" : "Connected"
      return h.div([h.Key(target.kind), h.Class("connection-card__method")], [
        ...(dual ? [h.div([h.Class("connection-card__method-heading")], [
          h.h3([], [label]), h.span([h.Class(needsAuth(status) ? "connection-card__error" : "connection-card__hint")], [methodStatus]),
        ])] : needsAuth(status) ? [h.p([h.Class("connection-card__error")], ["OpenCode needs fresh credentials for this connection."])] : []),
        ...accountChoice(method, model, h),
        ...(subscription === null ? [apiKeyDetails(model, provider, h)] : subscriptionDetails(model, subscription, h)),
        ...(dual && status.removable ? [removeAction(model, target, "Disconnect", `Remove the saved ${label.toLowerCase()} credentials from OpenCode?`, h)] : []),
      ])
    })),
    connectionUsageView(provider, hasModels, usage, h),
    ...(builtIn && removable ? [removeAction(model, { kind: "provider", id: provider.id }, "Disconnect Console",
      "Remove the saved OpenCode Console API keys?", h)] : []),
    ...(!builtIn && (removable || !isConnected(provider) && !hasModels) ? [
      removeAction(model, { kind: "all", id: provider.id }, "Remove provider",
        removable ? `Remove ${provider.name} and its saved credentials from Svipper?` : `Remove ${provider.name} from Connections?`, h),
    ] : []),
  ]
}

const availableDetails = (provider: OpenCodeProvider, model: SettingsModel, h: HtmlBuilder<Message>): Html[] => {
  const overview = curatedProviders.get(provider.id)
  return [
    h.p([h.Class("connection-card__description")], [overview?.description ?? `Connect ${provider.name} to use its models in Svipper.`]),
    ...(overview?.models === undefined ? [] : [h.p([h.Class("connection-card__hint")], ["Model families include ", overview.models, "."])]),
    ...(model.error === null ? [] : [h.p([h.Class("connection-card__error"), h.Role("alert")], [model.error])]),
    h.button([
      h.Class("button button--compact button--primary connection-card__action"), h.Type("button"), h.Disabled(model.busy),
      h.OnClick(emit(SettingsMessage.RequestedProviderAddition({ id: provider.id }))),
    ], ["Add provider"]),
  ]
}

type ConnectionGroup = "added" | "available"

const connectionCard = (
  provider: OpenCodeProvider, group: ConnectionGroup, hasModels: boolean, model: SettingsModel, usage: Model["providerUsage"], h: HtmlBuilder<Message>,
): Html => {
  const expanded = model.expandedConnection === provider.id
  const methods = connectionMethods(provider)
  const active = methods.find(({ status }) => status.active)
  const pending = provider.id === openAiProviderId && model.authorization !== null
  const error = model.connectionErrors[provider.id] !== undefined
  const authError = active !== undefined && needsAuth(active.status)
  const state = error || authError ? "error" : pending ? "pending" : active ? "connected" : "available"
  const label = error ? "Error" : pending ? "Signing in" : authError ? "Needs authentication"
    : provider.id === builtInOpenCodeProviderId ? "Built-in" : !active && hasModels ? "Models available" : !active ? "Unconfigured" : ""
  const detailsId = `connection-details-${encodeURIComponent(provider.id)}`
  return h.li([h.Key(provider.id), h.Class(`connection-card connection-card--${group === "available" ? "available" : state}${expanded ? " connection-card--expanded" : ""}`)], [
    h.span([h.Class("connection-card__surface"), h.AriaHidden(true)], []),
    h.button([
      h.Class("connection-card__toggle"), h.Type("button"), h.AriaExpanded(expanded),
      ...(expanded ? [h.AriaControls(detailsId)] : []),
      h.OnClick(emit(SettingsMessage.ToggledConnection({ key: provider.id }))),
    ], [
      h.span([h.Class("connection-card__name")], [provider.name]),
      h.span([h.Class("connection-card__chevron"), h.AriaHidden(true)], []),
      h.span([h.Class("connection-card__status")], group === "available" ? [
        methods.map((method) => method.label).join(" · "),
      ] : [
        ...(active ? [h.span([h.Class("status-tag status-tag--active")], [
          methods.length > 1 ? `${active.label} in use` : "In use",
        ])] : []),
        label,
        ...(!providerModelsVisible(model, provider.id) ? [h.span([h.Class("connection-card__hidden-models")], ["Models hidden"])] : []),
      ]),
    ]),
    ...(expanded ? [h.div([h.Id(detailsId), h.Class("connection-card__details")],
      group === "available" ? availableDetails(provider, model, h) : providerDetails(provider, hasModels, model, usage, h))] : []),
  ])
}

const search = (group: ConnectionGroup, model: SettingsModel, h: HtmlBuilder<Message>): Html => {
  const label = group === "added" ? "Search connections" : "Search available connections"
  return h.input([
    h.Class("task-field__control connections__search"), h.Type("search"), h.AriaLabel(label),
    h.Placeholder(`${label}…`), h.Value(model.connectionFilters[group]), h.Autofocus(group === "available"),
    h.OnInput((text) => emit(SettingsMessage.ChangedConnectionFilter({ group, text }))),
  ])
}

const canvas = (
  group: ConnectionGroup, app: Model, connections: readonly OpenCodeProvider[], modelProviders: ReadonlySet<string>, h: HtmlBuilder<Message>,
): Html => {
  const model = app.settings
  const query = model.connectionFilters[group].trim().toLowerCase()
  const matches = group === "available" && query === ""
    ? connections.toSorted((left, right) => curatedRank(left.id) - curatedRank(right.id))
    : connections.filter((connection) => {
      const terms = [connection.name, connection.id, ...connectionMethods(connection).map((method) => method.label)]
      if (connection.subscription !== null) terms.push("ChatGPT")
      return terms.some((term) => term.toLowerCase().includes(query))
    })
  const empty = model.data === null ? model.busy ? "Loading connections…" : "Connections are unavailable."
    : query !== "" ? "No matching connections."
    : group === "added" ? "No providers added yet." : "No providers available to add."
  return h.div([
    h.Class(`connections__canvas${group === "available" ? " connections__canvas--scroll" : ""}`),
    h.OnMount(AnimateConnectionCards()),
  ], [matches.length === 0
    ? h.p([h.Class("connections__empty"), h.Role("status")], [empty])
    : h.ul([h.Class("connections__cards"), h.Role("list"), h.AriaLabel(`${group === "added" ? "Added" : "Available"} providers`)],
      matches.map((connection) => connectionCard(connection, group, modelProviders.has(connection.id), model, app.providerUsage, h))),
  ])
}

export const connectionsView = (app: Model, h: HtmlBuilder<Message>): Html => {
  const model = app.settings
  const connections = model.data?.catalog.providers ?? []
  const modelProviders = new Set(model.data?.catalog.models.map(({ providerID }) => providerID))
  const isAdded = (provider: OpenCodeProvider) => provider.id === builtInOpenCodeProviderId || modelProviders.has(provider.id) || isConnected(provider)
    || model.data?.addedProviders.includes(provider.id) === true || provider.id === openAiProviderId && model.authorization !== null
  const added = connections.filter(isAdded)
  const closePicker = emit(SettingsMessage.ClosedConnectionPicker())
  return h.section([h.Class("panel connections"), h.AriaLabelledBy("connections-title")], [
    h.div([h.Class("panel__heading connections__toolbar")], [
      h.h2([h.Id("connections-title"), h.Class("panel__title")], ["Connections"]),
      search("added", model, h),
      h.button([
        h.Class("button button--compact"), h.Type("button"), h.AriaHasPopup("dialog"), h.Disabled(model.busy),
        h.OnClick(emit(SettingsMessage.OpenedCredentialImport())),
      ], ["Import"]),
      h.button([
        h.Class("button button--compact"), h.Type("button"), h.AriaHasPopup("dialog"), h.Disabled(model.data === null || model.busy),
        h.OnClick(emit(SettingsMessage.OpenedConnectionPicker())),
      ], ["Add"]),
    ]),
    canvas("added", app, added, modelProviders, h),
    ...credentialImportView(model, h),
    ...(model.connectionPickerOpen ? [h.dialog([
      h.Class("panel connections connections--picker"), h.AriaLabelledBy("add-connection-title"),
      h.OnMount(ShowConnectionPicker()), h.OnCancel(closePicker),
      h.OnKeyDownPreventDefault((key) => key === "Escape" ? Option.some(closePicker) : Option.none()),
    ], [
      h.div([h.Class("panel__heading connections__toolbar")], [
        h.h2([h.Id("add-connection-title"), h.Class("panel__title")], ["Add provider"]),
        search("available", model, h),
        h.button([
          h.Class("button button--compact connections__close"), h.Type("button"), h.AriaLabel("Close provider picker"),
          h.OnClick(closePicker),
        ], ["×"]),
      ]),
      canvas("available", app, connections.filter((provider) => !isAdded(provider)), modelProviders, h),
    ])] : []),
  ])
}
