import { test } from "bun:test"
import { Effect, Layer, Redacted } from "effect"
import { SecureRandom } from "effect/crypto"
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http"
import assert from "node:assert/strict"

import { QueueImprovement } from "./improve"
import { ApiKeyInput, BrowserApi } from "./services"
import { ConnectKey } from "./settings"

const apiLayer = (respond: (request: HttpClientRequest.HttpClientRequest, url: URL) => Response) => {
  const client = HttpClient.make((request, url) =>
    Effect.sync(() => HttpClientResponse.fromWeb(request, respond(request, url))),
  ).pipe(HttpClient.mapRequest(HttpClientRequest.prependUrl("http://svipper.test")))
  return BrowserApi.layer.pipe(Layer.provide(Layer.succeed(HttpClient.HttpClient, client)))
}

const jsonBody = (request: HttpClientRequest.HttpClientRequest): unknown => {
  assert.equal(request.body._tag, "Uint8Array")
  return JSON.parse(new TextDecoder().decode(request.body.body))
}

test("queue commands use an injected HTTP client and random source", async () => {
  const prompt = "Add clearer edge labels"
  const requestId = "00000000-0000-4000-8000-000000000000"
  const queued = {
    id: 2, retryOf: null, prompt, requestId, status: "queued", outcome: null, detail: null,
    sessionId: null, queuedAt: 0, finishedAt: null,
    queuePosition: 2, control: null,
  }
  const api = apiLayer((request, url) => {
    assert.equal(url.pathname, "/api/improve")
    assert.equal(request.method, "POST")
    assert.equal(request.headers["x-svipper-intent"], "improve")
    assert.deepEqual(jsonBody(request), { prompt, requestId, model: { providerID: "test", id: "coder", variant: "high" } })
    return Response.json(queued, { status: 202 })
  })
  const random = Layer.succeed(SecureRandom.SecureRandom, SecureRandom.make((size) => new Uint8Array(size)))
  const message = await Effect.runPromise(QueueImprovement({
    prompt, requestId: null, model: { providerID: "test", id: "coder", variant: "high" },
  }).effect.pipe(
    Effect.provide([api, random]),
  ))
  assert.deepEqual(message, { _tag: "QueuedImprovement", request: queued })
})

test("saving an API key uses the injected input without a document", async () => {
  const key = "test-key"
  const api = apiLayer((request, url) => {
    assert.equal(url.pathname, "/api/settings/key")
    assert.deepEqual(jsonBody(request), { integrationID: "test", key })
    return new Response(null, { status: 204 })
  })
  const input = Layer.mock(ApiKeyInput, { take: (id) => {
    assert.equal(id, "test")
    return Effect.succeed(Redacted.make(key))
  } })
  const command = ConnectKey({ integrationID: "test" })
  assert.deepEqual(command.args, { integrationID: "test" })
  const message = await Effect.runPromise(command.effect.pipe(Effect.provide([api, input])))
  assert.deepEqual(message, { _tag: "SettingsEvent", event: { _tag: "ConnectedKey", id: "test" } })
})
