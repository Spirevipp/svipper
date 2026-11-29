import { BrowserKeyValueStore } from "@effect/platform-browser"
import { Context, Effect, Layer, Redacted } from "effect"
import { SecureRandom } from "effect/crypto"
import { HttpApiClient } from "effect/http-api"
import { Http } from "foldkit"

import { Api } from "../api"

export class BrowserApi extends Context.Service<BrowserApi, HttpApiClient.ForApi<typeof Api>>()("svipper/web/BrowserApi") {
  static readonly layer = Layer.effect(BrowserApi, HttpApiClient.make(Api))
}

export const apiKeyInputId = (integrationID: string) => `opencode-api-key-${encodeURIComponent(integrationID)}`

export class ApiKeyInput extends Context.Service<ApiKeyInput, {
  readonly take: (integrationID: string) => Effect.Effect<Redacted.Redacted<string> | null>
}>()("svipper/web/ApiKeyInput") {
  static readonly layer = Layer.succeed(ApiKeyInput, ApiKeyInput.of({
    // Clear the input without putting credentials in the Foldkit model or command arguments.
    take: (integrationID) => Effect.sync(() => {
      const input = document.getElementById(apiKeyInputId(integrationID))
      if (!(input instanceof HTMLInputElement)) return null
      const value = input.value.trim()
      input.value = ""
      return value === "" ? null : Redacted.make(value)
    }),
  }))
}

export const browserResources = Layer.mergeAll(
  BrowserApi.layer.pipe(Layer.provide(Http.layer)),
  ApiKeyInput.layer,
  BrowserKeyValueStore.layerLocalStorage,
  SecureRandom.layerWebCrypto,
)
export type BrowserResources = Layer.Success<typeof browserResources>
