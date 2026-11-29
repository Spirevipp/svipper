import type { Html, HtmlBuilder } from "foldkit/html"

import type { CredentialImportPreview } from "../api"
import { ShowConnectionPicker } from "./connection-motion"
import { Message } from "./model"
import { sameImportSelection, SettingsMessage, type SettingsModel } from "./settings-model"

const emit = (event: SettingsMessage) => Message.SettingsEvent({ event })

const importSource = (entry: CredentialImportPreview[number], model: SettingsModel, h: HtmlBuilder<Message>): Html => {
  const title = entry.source === "legacy" ? "OpenCode v1 CLI" : "OpenCode v2 Desktop and CLI"
  const selections = model.credentialImport?.selections ?? []
  const names = new Map(model.data?.catalog.providers.map(({ id, name }) => [id, name]))
  return h.fieldset([h.Key(entry.source), h.Class("credential-import__source")], [
    h.legend([h.Class("credential-import__legend")], [title]),
    ...(entry.accounts.length === 0 ? [h.p([h.Class("credential-import__hint")], [entry.status === "unreadable"
      ? "This credential store could not be read." : "No saved API keys or sign-ins found."])] : entry.accounts.map((account) => {
      const selection = { source: entry.source, id: account.id }
      const method = account.method === "key" ? "API key" : "Sign-in"
      return h.label([h.Key(account.id), h.Class("credential-import__account")], [
        h.input([
          h.Type("checkbox"), h.Disabled(model.busy), h.Checked(selections.some((item) => sameImportSelection(item, selection))),
          h.OnChange(() => emit(SettingsMessage.ToggledCredentialImportSelection({ selection }))),
        ]),
        h.span([h.Class("credential-import__label")], [
          h.strong([], [names.get(account.provider) ?? account.provider]),
          h.span([], [account.label === method ? method : `${account.label} · ${method}`]),
        ]),
      ])
    })),
  ])
}

export const credentialImportView = (model: SettingsModel, h: HtmlBuilder<Message>): Html[] => {
  const state = model.credentialImport
  if (state === null) return []
  const close = emit(SettingsMessage.ClosedCredentialImport())
  return [h.dialog([
    h.Key("credential-import"), h.Class("panel connections connections--picker credential-import"),
    h.AriaLabelledBy("credential-import-title"), h.OnMount(ShowConnectionPicker()), h.OnCancel(close),
  ], [
    h.div([h.Class("panel__heading connections__toolbar")], [
      h.h2([h.Id("credential-import-title"), h.Class("panel__title")], ["Import OpenCode credentials"]),
      h.button([
        h.Class("button button--compact connections__close"), h.Type("button"),
        h.AriaLabel("Close credential import"), h.Autofocus(true), h.OnClick(close),
      ], ["×"]),
    ]),
    h.form([h.Class("credential-import__form"), h.OnSubmit(emit(SettingsMessage.SubmittedCredentialImport()))], [
      h.div([h.Class("connections__canvas connections__canvas--scroll credential-import__accounts")], [
        h.p([h.Class("credential-import__hint")], ["Select the saved accounts to copy into Svipper."]),
        ...(state.error === null ? [] : [h.p([h.Class("workspace__error"), h.Role("alert")], [state.error])]),
        ...(state.sources === null && model.busy ? [h.p([h.Role("status")], ["Looking for OpenCode accounts…"])]
          : state.sources?.map((entry) => importSource(entry, model, h)) ?? []),
      ]),
      h.div([h.Class("credential-import__footer")], [
        h.button([
          h.Class("button button--compact button--primary"), h.Type("submit"),
          h.Disabled(model.busy || state.selections.length === 0),
        ], ["Import selected"]),
      ]),
    ]),
  ])]
}
