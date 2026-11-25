import { test } from "bun:test"
import { Deferred, Effect, Layer, Stream } from "effect"
import { TestClock } from "effect/testing"
import assert from "node:assert/strict"

import type { Improvement, OpenCodeModel } from "./api"
import { OpenCodeHost, type OpenCodeLocation, type OpenCodeSession } from "./opencode-host"
import { openCodeSettingsLayer } from "./opencode-settings"
import { improvementRunnerLayer } from "./run-improvement"
import { ImprovementRunner, OpenCodeDefaultsStore, OpenCodeSettingsService } from "./services"

const root = "/sample/checkout"
const model: OpenCodeModel = { providerID: "test", id: "coder", variant: "high" }

const location = (overrides: Partial<OpenCodeLocation>): OpenCodeLocation => ({
  ready: Effect.void,
  models: Effect.succeed([{ providerID: "test", id: "coder", name: "Coder", enabled: true, variants: ["high"] }]),
  providers: Effect.succeed([{ id: "test", name: "Test Models" }]),
  integrations: Effect.succeed([{
    id: "openai", name: "OpenAI", acceptsKey: true, connected: false, chatGptAvailable: true, chatGptConnected: false,
  }]),
  connectKey: () => Effect.die("Unexpected key submission"),
  beginChatGpt: Effect.die("Unexpected authorization attempt"),
  chatGptStatus: () => Effect.die("Unexpected authorization check"),
  cancelChatGpt: () => Effect.die("Unexpected authorization cancellation"),
  createSession: () => Effect.die("Unexpected session creation"),
  ...overrides,
})

const request: Improvement = {
  id: 1, retryOf: null, requestId: "b7be873e-3bc7-4609-ae37-bd0dd47c8c2e", prompt: "Change graph labels.",
  status: "running", outcome: null, detail: null, sessionId: null, queuedAt: 0, finishedAt: null,
}

test("settings reuse the scoped host and expire browser authorization with TestClock", async () => {
  let opens = 0
  let closes = 0
  let attempts = 0
  const fake = location({
    beginChatGpt: Effect.sync(() => ({
      id: `attempt-${++attempts}`, url: "https://auth.openai.com/authorize", expiresAt: 1_000, mode: "auto",
    })),
    chatGptStatus: () => Effect.succeed("pending"),
  })
  const host = Layer.mock(OpenCodeHost, {
    open: (directory) => Effect.acquireRelease(Effect.sync(() => {
      assert.equal(directory, root)
      opens++
      return fake
    }), () => Effect.sync(() => { closes++ })),
  })
  const layer = openCodeSettingsLayer(root).pipe(Layer.provide(host))

  await Effect.runPromise(Effect.gen(function*() {
    const settings = yield* OpenCodeSettingsService
    assert.equal(opens, 0)
    assert.equal((yield* settings.catalog).models[0]?.providerName, "Test Models")
    yield* settings.validate({ model })
    const authorization = yield* settings.begin
    assert.deepEqual(yield* settings.begin, authorization)
    assert.equal(attempts, 1)
    assert.equal((yield* settings.catalog).authorization?.id, authorization.id)
    yield* TestClock.adjust("1 second")
    assert.equal(yield* settings.status(authorization.id), "expired")
    assert.equal((yield* settings.catalog).authorization, null)
  }).pipe(Effect.provide([layer, TestClock.layer()])))
  assert.equal(opens, 1)
  assert.equal(closes, 1)
})

test("runner applies stored defaults and records a session before prompting a fake host", async () => {
  await Effect.runPromise(Effect.gen(function*() {
    const prompted = yield* Deferred.make<void>()
    const steps: string[] = []
    const session: OpenCodeSession = {
      id: "session-test",
      subscribe: Effect.succeed({
        events: Stream.concat(Stream.succeed("connected" as const), Stream.fromEffect(
          Deferred.await(prompted).pipe(Effect.as("succeeded" as const)),
        )),
        close: Effect.sync(() => { steps.push("close events") }),
      }),
      prompt: (text) => Effect.gen(function*() {
        assert.match(text, /Change graph labels\./)
        steps.push("prompt")
        yield* Deferred.succeed(prompted, undefined)
      }),
      wait: Effect.sync(() => { steps.push("wait") }),
      interrupt: Effect.die("Unexpected interrupt"),
      summary: Effect.succeed("Updated graph labels."),
    }
    const host = Layer.mock(OpenCodeHost, {
      open: () => Effect.succeed(location({
        createSession: (input) => Effect.sync(() => {
          assert.deepEqual(input, { title: "Svipper Improve #1", model })
          return session
        }),
      })),
    })
    const defaults = Layer.mock(OpenCodeDefaultsStore, { read: Effect.succeed({ model }) })
    const layer = improvementRunnerLayer(root).pipe(Layer.provide([host, defaults]))
    const result = yield* ImprovementRunner.use((runner) => runner.run(request, (id) => Effect.sync(() => {
      assert.equal(id, "session-test")
      steps.push("record")
    }))).pipe(Effect.provide(layer))
    assert.deepEqual(result, { outcome: "succeeded", detail: "Updated graph labels." })
    assert.deepEqual(steps, ["record", "prompt", "wait", "close events"])
  }))
})
