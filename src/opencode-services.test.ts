import { test } from "bun:test"
import { Deferred, Effect, Fiber, Layer, Ref, Stream } from "effect"
import { BunServices } from "@effect/platform-bun"
import { SecureRandom } from "effect/crypto"
import { TestClock } from "effect/testing"
import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { InvalidOpenCodeSelection, type Improvement, type ImprovementPendingControl, type OpenCodeModel, type OpenCodeProvider, type OpenCodeRemovalTarget } from "./api"
import { chatTurnStoreLayer } from "./chat-turn-store"
import { databaseLayer } from "./db"
import { OpenCodeHost, type OpenCodeLocation, type OpenCodeSession } from "./opencode-host"
import { openCodeDefaultsStoreLayer } from "./opencode-defaults"
import { openCodeSettingsLayer } from "./opencode-settings"
import { providerSettingsStoreLayer } from "./provider-settings"
import { processNextChatTurn } from "./run-chat"
import { improvementRunnerLayer } from "./run-improvement"
import { ImprovementRunner, OpenCodeDefaultsStore, OpenCodeSettingsService, ProviderSettingsStore, TaskStore } from "./services"
import { taskStoreLayer } from "./task-store"

const root = "/sample/checkout"
const model: OpenCodeModel = { providerID: "test", id: "coder", variant: "high" }
const disconnected: OpenCodeProvider["connection"] = { connected: false, needsAuth: false, removable: false, active: false, accounts: [] }

const location = (overrides: Partial<OpenCodeLocation>): OpenCodeLocation => ({
  ready: Effect.void,
  models: Effect.succeed([{ providerID: "test", id: "coder", name: "Coder", enabled: true, variants: ["high"] }]),
  defaultModel: Effect.succeed(model),
  providers: Effect.succeed([{ id: "test", name: "Test Models" }]),
  integrations: Effect.succeed([{
    id: "openai", name: "OpenAI", acceptsKey: true, connection: disconnected, subscription: { available: true, ...disconnected },
  }]),
  connectKey: () => Effect.die("Unexpected key submission"),
  removeConnection: () => Effect.die("Unexpected credential removal"),
  activateConnection: () => Effect.die("Unexpected credential activation"),
  importCredentials: () => Effect.die("Unexpected credential import"),
  beginChatGpt: Effect.die("Unexpected authorization attempt"),
  chatGptStatus: () => Effect.die("Unexpected authorization check"),
  cancelChatGpt: () => Effect.die("Unexpected authorization cancellation"),
  openSession: () => Effect.die("Unexpected session open"),
  createSession: () => Effect.die("Unexpected session creation"),
  chatSession: () => Effect.die("Unexpected chat session access"),
  ...overrides,
})

const request: Improvement = {
  id: 1, retryOf: null, requestId: "b7be873e-3bc7-4609-ae37-bd0dd47c8c2e", prompt: "Change graph labels.",
  status: "running", outcome: null, detail: null, sessionId: null, queuedAt: 0, finishedAt: null,
  queuePosition: 1, control: null,
}

test("chat turns seed their own OpenCode sessions and reopen the saved ID after restarting the stores", async () => {
  const directory = await mkdtemp(join(tmpdir(), "svipper-chat-test-"))
  try {
    const alternate = { providerID: "alternate", id: "writer", variant: null }
    const opens: { id: string; create: boolean; model: OpenCodeModel }[] = []
    const snapshots: string[] = []
    const prompts: string[] = []
    const host = Layer.mock(OpenCodeHost, { open: () => Effect.succeed(location({
      models: Effect.succeed([
        { providerID: "test", id: "coder", name: "Coder", enabled: true, variants: ["high"] },
        { ...alternate, name: "Writer", enabled: true, variants: [] },
      ]),
      chatSession: ({ id, create, model }) => Effect.gen(function*() {
        opens.push({ id, create, model })
        const prompted = yield* Deferred.make<void>()
        return {
          id,
          setContext: (text) => Effect.sync(() => { snapshots.push(text) }),
          subscribe: Effect.succeed({
            events: Stream.concat(Stream.succeed("connected" as const), Stream.fromEffect(
              Deferred.await(prompted).pipe(Effect.as("succeeded" as const)),
            )), close: Effect.void,
          }),
          prompt: (text) => Effect.sync(() => { prompts.push(text) }).pipe(Effect.andThen(Deferred.succeed(prompted, undefined))),
          replyTo: () => Effect.succeed("Remember the design decision."),
          wait: Effect.void, interrupt: Effect.void, summary: Effect.succeed(""),
        }
      }),
    })) })
    const stores = Layer.mergeAll(taskStoreLayer, chatTurnStoreLayer, providerSettingsStoreLayer, openCodeDefaultsStoreLayer).pipe(
      Layer.provide(databaseLayer(join(directory, "tasks.sqlite"), join(import.meta.dir, "..", "drizzle"))),
      Layer.provide([BunServices.layer, SecureRandom.layerWebCrypto]),
    )
    const first = await Effect.runPromise(Effect.gen(function*() {
      const tasks = yield* TaskStore
      yield* OpenCodeDefaultsStore.use((defaults) => defaults.write({ model }))
      const task = yield* tasks.create({
        title: "Build a calendar", description: "Keep keyboard navigation accessible.", status: "todo",
        priority: "normal", tags: [], prerequisiteIds: [],
      })
      const message = { requestId: crypto.randomUUID(), text: "Design the calendar." }
      yield* tasks.sendTaskChatMessage(task.id, task.id, message)
      yield* processNextChatTurn(root)
      yield* tasks.sendTaskChatMessage(task.id, task.id, message)
      yield* processNextChatTurn(root)
      const conversation = yield* tasks.taskChat(task.id, task.id)
      assert.equal(conversation.turnState, "answered")
      assert.equal(conversation.messages.length, 2)
      assert.equal(conversation.task.status, "pending")
      return task.id
    }).pipe(Effect.provide([stores, host])))
    await Effect.runPromise(Effect.gen(function*() {
      const tasks = yield* TaskStore
      yield* tasks.setTaskChatModel(first, first, alternate)
      assert.deepEqual((yield* tasks.taskChat(first, first)).model, alternate)
      yield* tasks.sendTaskChatMessage(first, first, { requestId: crypto.randomUUID(), text: "Keep the same design with another model." })
      yield* processNextChatTurn(root)
      const other = yield* tasks.createTaskChat(first, crypto.randomUUID())
      assert.deepEqual(other.context.summaries, [{ chatId: first, summary: "Remember the design decision." }])
      yield* tasks.sendTaskChatMessage(first, other.chatId, { requestId: crypto.randomUUID(), text: "Check accessibility." })
      yield* processNextChatTurn(root)
      assert.equal((yield* tasks.taskChat(first, other.chatId)).messages.length, 2)
      assert.deepEqual((yield* tasks.taskChat(first, other.chatId)).model, model)
      yield* ProviderSettingsStore.use((providers) => providers.setEnabled(alternate.providerID, false))
      yield* tasks.sendTaskChatMessage(first, first, { requestId: crypto.randomUUID(), text: "This provider is disabled." })
      yield* processNextChatTurn(root)
      assert.equal((yield* tasks.taskChat(first, first)).turnState, "model_unavailable")
    }).pipe(Effect.provide([stores, host])))
    assert.deepEqual(opens.slice(0, 2), [
      { id: `ses_svipper_${first}`, create: true, model }, { id: `ses_svipper_${first}`, create: false, model: alternate },
    ])
    assert.notEqual(opens[2]?.id, opens[0]?.id)
    assert.equal(opens[2]?.create, true)
    assert.equal(snapshots.length, 2)
    assert.match(snapshots[0] ?? "", /Keep keyboard navigation accessible\./)
    assert.match(snapshots[1] ?? "", /Remember the design decision\./)
    assert.deepEqual(prompts, ["Design the calendar.", "Keep the same design with another model.", "Check accessibility."])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test("settings reuse the scoped host and expire browser authorization with TestClock", async () => {
  let opens = 0
  let closes = 0
  let attempts = 0
  const removed: OpenCodeRemovalTarget[] = []
  const testProvider = {
    id: "test", name: "Test Models", acceptsKey: false, subscription: null,
    connection: { connected: false, needsAuth: true, removable: true, active: true,
      accounts: [{ id: "test-account", label: "Test account", active: true, needsAuth: true }] },
  }
  const fake = location({
    models: Effect.succeed([
      { providerID: "test", id: "coder", name: "Coder", enabled: true, variants: ["high"] },
      { providerID: "opencode", id: "builtin", name: "Built-in model", enabled: true, variants: [] },
    ]),
    providers: Effect.succeed([{ id: "test", name: "Test Models" }, { id: "opencode", name: "OpenCode" }]),
    integrations: Effect.succeed([testProvider, {
      id: "openai", name: "OpenAI", acceptsKey: true, connection: disconnected,
      subscription: { ...disconnected, available: true, needsAuth: true, active: true, removable: true,
        accounts: [{ id: "test-subscription", label: "Test subscription", active: true, needsAuth: true }] },
    }]),
    beginChatGpt: Effect.sync(() => ({
      id: `attempt-${++attempts}`, url: "https://auth.openai.com/authorize", expiresAt: 1_000, mode: "auto",
    })),
    chatGptStatus: () => Effect.succeed("pending"),
    removeConnection: (target) => Effect.sync(() => { removed.push(target) }),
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
    const catalog = yield* settings.catalog
    assert.equal(catalog.models.find((entry) => entry.providerID === "test")?.providerName, "Test Models")
    assert.equal(catalog.models.find((entry) => entry.providerID === "opencode")?.providerName, "OpenCode")
    assert.ok(catalog.providers.some((provider) => provider.id === "opencode" && !provider.connection.active))
    assert.deepEqual(catalog.providers.find((provider) => provider.id === "test"), testProvider)
    const openAi = catalog.providers.find((provider) => provider.id === "openai")
    assert.equal(openAi?.subscription?.needsAuth, true)
    assert.equal(openAi?.subscription?.accounts[0]?.active, true)
    yield* settings.checkProvider("openai")
    assert.ok((yield* Effect.flip(settings.checkProvider("unknown"))) instanceof InvalidOpenCodeSelection)
    yield* settings.validate({ model })
    const authorization = yield* settings.begin
    assert.deepEqual(yield* settings.begin, authorization)
    assert.equal(attempts, 1)
    assert.equal((yield* settings.catalog).authorization?.id, authorization.id)
    assert.ok((yield* Effect.flip(settings.removeConnection({ kind: "subscription" }))) instanceof InvalidOpenCodeSelection)
    assert.ok((yield* Effect.flip(settings.removeConnection({ kind: "all", id: "openai" }))) instanceof InvalidOpenCodeSelection)
    yield* settings.removeConnection({ kind: "provider", id: "openai" })
    yield* TestClock.adjust("1 second")
    assert.equal(yield* settings.status(authorization.id), "expired")
    assert.equal((yield* settings.catalog).authorization, null)
    yield* settings.removeConnection({ kind: "subscription" })
  }).pipe(Effect.provide([layer, TestClock.layer()])))
  assert.deepEqual(removed, [{ kind: "provider", id: "openai" }, { kind: "subscription" }])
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
    const layer = improvementRunnerLayer(root).pipe(Layer.provide([host, defaults, Layer.mock(ProviderSettingsStore, {})]))
    const result = yield* ImprovementRunner.use((runner) => runner.run(request, (id) => Effect.sync(() => {
      assert.equal(id, "session-test")
      steps.push("record")
    }), Effect.succeed(null))).pipe(Effect.provide(layer))
    assert.deepEqual(result, { outcome: "succeeded", detail: "Updated graph labels." })
    assert.deepEqual(steps, ["record", "prompt", "wait", "close events"])
  }))
})

test("runner interrupts and waits for OpenCode, then starts again with the saved session", async () => {
  await Effect.runPromise(Effect.gen(function*() {
    const prompted = yield* Deferred.make<void>()
    const interrupted = yield* Deferred.make<void>()
    const settled = yield* Deferred.make<void>()
    const resumed = yield* Deferred.make<void>()
    const control = yield* Ref.make<ImprovementPendingControl | null>(null)
    const initialSession: OpenCodeSession = {
      id: "session-existing",
      subscribe: Effect.succeed({ events: Stream.succeed("connected" as const).pipe(Stream.concat(Stream.never)), close: Effect.void }),
      prompt: () => Deferred.succeed(prompted, undefined).pipe(Effect.asVoid),
      interrupt: Deferred.succeed(interrupted, undefined).pipe(Effect.asVoid),
      wait: Deferred.await(settled),
      summary: Effect.die("Unexpected summary of stopped run"),
    }
    let closed = 0
    const host = Layer.mock(OpenCodeHost, {
      open: () => Effect.acquireRelease(Effect.succeed(location({
        createSession: () => Effect.succeed(initialSession),
        openSession: (id) => Effect.sync(() => {
          assert.equal(id, initialSession.id)
          return {
            ...initialSession,
            subscribe: Effect.succeed({
              events: Stream.succeed("connected" as const).pipe(Stream.concat(Stream.fromEffect(
                Deferred.await(resumed).pipe(Effect.as("succeeded" as const)),
              ))),
              close: Effect.void,
            }),
            prompt: (text) => Effect.gen(function*() {
              assert.match(text, /history in this OpenCode session/)
              assert.ok(text.includes(request.prompt))
              yield* Deferred.succeed(resumed, undefined)
            }),
            wait: Effect.void,
            summary: Effect.succeed("Finished the remaining work."),
          }
        }),
      })), () => Effect.sync(() => { closed++ })),
    })
    const defaults = Layer.mock(OpenCodeDefaultsStore, { read: Effect.succeed({ model }) })
    const run = (entry: Improvement) => ImprovementRunner.use((runner) => runner.run(
      entry, (id) => Effect.sync(() => assert.equal(id, initialSession.id)), Ref.get(control),
    )).pipe(Effect.provide(improvementRunnerLayer(root).pipe(Layer.provide([host, defaults, Layer.mock(ProviderSettingsStore, {})]))))

    const worker = yield* Effect.forkScoped(run(request))
    yield* Deferred.await(prompted)
    yield* Ref.set(control, "stop")
    yield* TestClock.adjust("250 millis")
    yield* Deferred.await(interrupted)
    assert.equal(closed, 0)
    yield* Deferred.succeed(settled, undefined)
    assert.equal((yield* Fiber.join(worker)).outcome, "stopped")
    assert.equal(closed, 1)

    yield* Ref.set(control, null)
    assert.deepEqual(yield* run({ ...request, sessionId: initialSession.id }), {
      outcome: "succeeded", detail: "Finished the remaining work.",
    })
    assert.equal(closed, 2)
  }).pipe(Effect.scoped, Effect.provide(TestClock.layer())))
})
