import { test } from "bun:test"
import { ConfigProvider, Deferred, Effect, FileSystem, Fiber, Layer, Ref, Stream } from "effect"
import { BunServices } from "@effect/platform-bun"
import { SecureRandom } from "effect/crypto"
import { TestClock } from "effect/testing"
import assert from "node:assert/strict"
import { eq } from "drizzle-orm"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { InvalidOpenCodeSelection, type ChatDelivery, type Improvement, type ImprovementPendingControl, type OpenCodeModel, type OpenCodeProvider, type OpenCodeRemovalTarget } from "./api"
import { ChatTurnStore, chatTurnStoreLayer } from "./chat-turn-store"
import { ChatUsageReader, chatUsageLayer } from "./chat-usage"
import { Database, databaseLayer } from "./db"
import { claimMetadata, finishMetadata, readMetadataInput } from "./metadata-store"
import { OpenCodeHost, type OpenCodeLocation, type OpenCodeSession } from "./opencode-host"
import { openCodeDefaultsStoreLayer } from "./opencode-defaults"
import { openCodeSettingsLayer } from "./opencode-settings"
import { providerSettingsStoreLayer } from "./provider-settings"
import { Projects, projectsLayer } from "./projects"
import { processNextChatTurn, runChatWorker } from "./run-chat"
import { processNextMetadata } from "./run-metadata"
import { improvementRunnerLayer } from "./run-improvement"
import { taskChats } from "./schema"
import { ImprovementRunner, OpenCodeDefaultsStore, OpenCodeSettingsService, ProviderSettingsStore, TaskStore } from "./services"
import { taskStoreLayer } from "./task-store"

const root = "/sample/checkout"
const model: OpenCodeModel = { providerID: "test", id: "coder", variant: "high" }
const disconnected: OpenCodeProvider["connection"] = { connected: false, needsAuth: false, removable: false, active: false, accounts: [] }

const location = (overrides: Partial<OpenCodeLocation>): OpenCodeLocation => ({
  ready: Effect.void,
  models: Effect.succeed([{ providerID: "test", id: "coder", name: "Coder", enabled: true, variants: ["high"] }]),
  defaultModel: Effect.succeed(model),
  chatUsage: () => Effect.die("Unexpected usage lookup"),
  chatTranscript: () => Effect.die("Unexpected transcript lookup"),
  generateText: () => Effect.succeed('{"title":"Accessibility check"}'),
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

test("chat usage reads each chat's own OpenCode session and working directory", async () => {
  const opens: string[] = []
  const sessions: string[] = []
  const host = Layer.mock(OpenCodeHost, { shared: (directory) => Effect.sync(() => {
    opens.push(directory)
    return location({ chatUsage: (session) => Effect.sync(() => {
      sessions.push(session)
      return {
        model, limits: { contextWindow: 128_000, inputLimit: null }, lastInput: 4_000,
        tokens: { input: 8_000, output: 600, reasoning: 200, cacheRead: 100, cacheWrite: 20 },
      }
    }) })
  }) })
  const stores = taskStoreLayer.pipe(
    Layer.provideMerge(databaseLayer(":memory:", join(import.meta.dir, "..", "drizzle"))),
    Layer.provide([BunServices.layer, SecureRandom.layerWebCrypto]),
  )
  const usage = chatUsageLayer(root).pipe(Layer.provideMerge([stores, host]))
  await Effect.runPromise(Effect.gen(function*() {
    const tasks = yield* TaskStore
    const reader = yield* ChatUsageReader
    const db = yield* Database
    const input = { title: "Context tracking", description: "", status: "todo", priority: "normal", tags: [], prerequisiteIds: [] } as const
    const task = yield* tasks.create(input)
    const other = yield* tasks.create(input)
    const sub = yield* tasks.createTaskChat(task.id, crypto.randomUUID())
    assert.equal(yield* reader.read(task.id, task.id), null)
    assert.equal((yield* Effect.flip(reader.read(other.id, sub.chatId)))._tag, "ChatNotFound")
    yield* db.update(taskChats).set({ sessionId: "ses_root" }).where(eq(taskChats.id, task.id))
    yield* db.update(taskChats).set({ sessionId: "ses_sub", worktreeDirectory: "/sample/worktree" }).where(eq(taskChats.id, sub.chatId))
    assert.equal((yield* reader.read(task.id, task.id))?.lastInput, 4_000)
    assert.equal((yield* reader.read(task.id, sub.chatId))?.tokens.cacheRead, 100)
  }).pipe(Effect.provide(usage)))
  assert.deepEqual(opens, [root, "/sample/worktree"])
  assert.deepEqual(sessions, ["ses_root", "ses_sub"])
})

test("the task worker steers the active session while holding ordinary queued inputs for the next turn", async () => {
  const stores = Layer.mergeAll(taskStoreLayer, chatTurnStoreLayer, providerSettingsStoreLayer, openCodeDefaultsStoreLayer).pipe(
    Layer.provide(databaseLayer(":memory:", join(import.meta.dir, "..", "drizzle"))),
    Layer.provide([BunServices.layer, SecureRandom.layerWebCrypto]),
  )
  await Effect.runPromise(Effect.gen(function*() {
    const releaseFirstTurn = yield* Deferred.make<void>()
    const runningInParallel = yield* Deferred.make<void>()
    const secondInputSent = yield* Deferred.make<void>()
    const steered = yield* Deferred.make<void>()
    const prompts: string[] = []
    const deliveries = new Map<string, { id: string; delivery: ChatDelivery | undefined }>()
    const host = Layer.mock(OpenCodeHost, { open: () => Effect.succeed(location({
      chatSession: ({ id, readOnly }) => Effect.gen(function*() {
        assert.equal(readOnly, true)
        const prompted = yield* Deferred.make<string>()
        return {
          id,
          setContext: () => Effect.void,
          setHandoffs: () => Effect.void,
          subscribe: Effect.succeed({
            events: Stream.concat(Stream.succeed("connected" as const), Stream.fromEffect(
              Deferred.await(prompted).pipe(
                Effect.flatMap((text) => text === "First input" ? Deferred.await(releaseFirstTurn) : Effect.void),
                Effect.as("succeeded" as const),
              ),
            )), close: Effect.void,
          }),
          prompt: (text, _messageId, delivery) => Effect.gen(function*() {
            prompts.push(text)
            deliveries.set(text, { id, delivery })
            yield* Deferred.succeed(prompted, text)
            if (prompts.length === 2) yield* Deferred.succeed(runningInParallel, undefined)
            if (text === "Second input") yield* Deferred.succeed(secondInputSent, undefined)
            if (text === "Direct steer") yield* Deferred.succeed(steered, undefined)
          }),
          replyTo: () => Effect.succeed("Reply"),
          cancelPending: () => Effect.void,
          wait: Effect.void, interrupt: Effect.void, summary: Effect.succeed(""),
        }
      }),
    })) })
    const tasks = yield* TaskStore
    const task = (title: string) => tasks.create({ title, description: "", status: "todo", priority: "normal", tags: [], prerequisiteIds: [] })
    const first = yield* task("Primary discussion")
    const other = yield* task("Parallel discussion")
    const send = (id: string, text: string, delivery?: ChatDelivery) =>
      tasks.sendThreadMessage(id, { requestId: crypto.randomUUID(), text, mode: "discussion", delivery })
    yield* send(first.id, "First input")
    yield* send(first.id, "Second input")
    const toSteer = yield* send(first.id, "Promoted steer")
    yield* send(other.id, "Independent input")
    yield* Effect.forkScoped(runChatWorker(root, `${root}/.svipper`).pipe(Effect.provide(host)))
    yield* Deferred.await(runningInParallel)
    assert.deepEqual([...prompts].sort(), ["First input", "Independent input"])
    yield* tasks.changeChatQueue(first.id, first.id, { action: "steer", messageId: toSteer.id })
    yield* send(first.id, "Direct steer", "steer")
    yield* Deferred.await(steered)
    assert.deepEqual(prompts.slice(2), ["Promoted steer", "Direct steer"])
    const owner = deliveries.get("First input")?.id
    assert.deepEqual(deliveries.get("Promoted steer"), { id: owner, delivery: "steer" })
    assert.deepEqual(deliveries.get("Direct steer"), { id: owner, delivery: "steer" })
    yield* Deferred.succeed(releaseFirstTurn, undefined)
    yield* Deferred.await(secondInputSent)
    assert.equal(prompts.at(-1), "Second input")
    assert.deepEqual(deliveries.get("Second input"), { id: owner, delivery: "queue" })
  }).pipe(Effect.scoped, Effect.timeout("4 seconds"), Effect.provide([stores, BunServices.layer])))
})

test("chat turns seed their own OpenCode sessions and reopen the saved ID after restarting the stores", async () => {
  const directory = await mkdtemp(join(tmpdir(), "svipper-chat-test-"))
  try {
    const alternate = { providerID: "alternate", id: "writer", variant: null }
    const opens: { id: string; create: boolean; model: OpenCodeModel }[] = []
    const snapshots: string[] = []
    const prompts: string[] = []
    const models = Effect.succeed([
      { providerID: "test", id: "coder", name: "Coder", enabled: true, variants: ["high"] },
      { ...alternate, name: "Writer", enabled: true, variants: [] },
    ])
    const host = Layer.mock(OpenCodeHost, { open: () => Effect.succeed(location({
      models,
      chatSession: ({ id, create, model }) => Effect.gen(function*() {
        opens.push({ id, create, model })
        const prompted = yield* Deferred.make<void>()
        return {
          id,
          setContext: (text) => Effect.sync(() => { snapshots.push(text) }),
          setHandoffs: () => Effect.void,
          subscribe: Effect.succeed({
            events: Stream.concat(Stream.succeed("connected" as const), Stream.fromEffect(
              Deferred.await(prompted).pipe(Effect.as("succeeded" as const)),
            )), close: Effect.void,
          }),
          prompt: (text) => Effect.sync(() => { prompts.push(text) }).pipe(Effect.andThen(Deferred.succeed(prompted, undefined))),
          replyTo: () => Effect.succeed("Remember the design decision."),
          cancelPending: () => Effect.void,
          wait: Effect.void, interrupt: Effect.void, summary: Effect.succeed(""),
        }
      }),
    })), shared: () => Effect.succeed(location({ models })) })
    const stores = Layer.mergeAll(taskStoreLayer, chatTurnStoreLayer, providerSettingsStoreLayer, openCodeDefaultsStoreLayer).pipe(
      Layer.provideMerge(databaseLayer(join(directory, "tasks.sqlite"), join(import.meta.dir, "..", "drizzle"))),
      Layer.provide([BunServices.layer, SecureRandom.layerWebCrypto]),
    )
    const first = await Effect.runPromise(Effect.gen(function*() {
      const tasks = yield* TaskStore
      yield* OpenCodeDefaultsStore.use((defaults) => defaults.write({ model: alternate, chatModel: model }))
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
    }).pipe(Effect.provide([stores, host, BunServices.layer])))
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
      assert.equal((yield* tasks.taskChat(first, other.chatId)).messages.length, 1)
      assert.equal(yield* processNextMetadata(join(import.meta.dir, ".."), "tasks"), true)
      yield* processNextChatTurn(root)
      assert.equal((yield* tasks.taskChat(first, other.chatId)).messages.length, 2)
      assert.equal((yield* tasks.taskChat(first, other.chatId)).chats.at(-1)?.title, "Accessibility check")
      assert.deepEqual((yield* tasks.taskChat(first, other.chatId)).model, model)
      yield* ProviderSettingsStore.use((providers) => providers.setEnabled(alternate.providerID, false))
      yield* tasks.sendTaskChatMessage(first, first, { requestId: crypto.randomUUID(), text: "This provider is disabled." })
      yield* processNextChatTurn(root)
      assert.equal((yield* tasks.taskChat(first, first)).turnState, "model_unavailable")
    }).pipe(Effect.provide([stores, host, BunServices.layer])))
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

test("Improve keeps its source working directory and passes the attached project to the session", async () => {
  await Effect.runPromise(Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const folder = yield* fs.makeTempDirectoryScoped({ prefix: "svipper-improve-scope-" })
    const directory = yield* fs.realPath(folder)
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
        assert.ok(text.includes(`attached project folder at ${directory}`))
        steps.push("prompt")
        yield* Deferred.succeed(prompted, undefined)
      }),
      wait: Effect.sync(() => { steps.push("wait") }),
      interrupt: Effect.die("Unexpected interrupt"),
      summary: Effect.succeed("Updated graph labels."),
    }
    const host = Layer.mock(OpenCodeHost, {
      open: (cwd) => Effect.sync(() => {
        assert.equal(cwd, root)
        return location({
          createSession: (input) => Effect.sync(() => {
            assert.deepEqual(input, { title: "Svipper Improve #1", model, projectDirectory: directory })
            return session
          }),
        })
      }),
    })
    const defaults = Layer.mock(OpenCodeDefaultsStore, {
      read: Effect.succeed({ model: { ...model, id: "overall" }, improveModel: model }),
    })
    const layer = improvementRunnerLayer(root).pipe(Layer.provide([host, defaults, Layer.mock(ProviderSettingsStore, {})]))
    const result = yield* ImprovementRunner.use((runner) => runner.run({ ...request, project: { name: "Product", directory } }, (id) => Effect.sync(() => {
      assert.equal(id, "session-test")
      steps.push("record")
    }), Effect.succeed(null))).pipe(Effect.provide(layer))
    assert.deepEqual(result, { outcome: "succeeded", detail: "Updated graph labels." })
    assert.deepEqual(steps, ["record", "prompt", "wait", "close events"])
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer)))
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
  }).pipe(Effect.scoped, Effect.provide([TestClock.layer(), BunServices.layer])))
})

test("metadata prepares new requests, preserves manual titles, and carries task summaries in both directions", async () => {
  const taskRoot = join(import.meta.dir, "..")
  const stores = Layer.mergeAll(taskStoreLayer, chatTurnStoreLayer, providerSettingsStoreLayer, openCodeDefaultsStoreLayer).pipe(
    Layer.provideMerge(databaseLayer(":memory:", join(taskRoot, "drizzle"))),
    Layer.provide([BunServices.layer, SecureRandom.layerWebCrypto]),
  )
  await Effect.runPromise(Effect.gen(function*() {
    const began = yield* Deferred.make<void>()
    const release = yield* Deferred.make<void>()
    const generated: string[] = []
    const titleModel = { providerID: "title-provider", id: "metadata", variant: "low" }
    const summaryModel = { providerID: "summary-provider", id: "metadata", variant: "medium" }
    const pipelineModel = { providerID: "pipeline-provider", id: "metadata", variant: null }
    const host = Layer.mock(OpenCodeHost, { shared: () => Effect.succeed(location({
      models: Effect.succeed([
        { ...model, name: "Default model", enabled: true, variants: ["high"] },
        { ...titleModel, name: "Title model", enabled: true, variants: ["low"] },
        { ...summaryModel, name: "Summary model", enabled: true, variants: ["medium"] },
        { ...pipelineModel, name: "Pipeline model", enabled: true, variants: [] },
      ]),
      generateText: (prompt, selection) => Effect.gen(function*() {
        if (prompt.includes("Write a preview description")) {
          assert.deepEqual(selection, titleModel)
          if (prompt.includes("Build export with safe defaults")) {
            yield* Deferred.succeed(began, undefined)
            yield* Deferred.await(release)
            return '{"title":"Automatic export title","description":"Build CSV export with safe defaults."}'
          }
          assert.match(prompt, /Planner reports the delimiter policy is settled\./)
          return '{"title":"Check delimiter handling","description":"Verify escaping in CSV fields."}'
        }
        if (prompt.includes("Write a task title that describes the overall goal")) {
          assert.deepEqual(selection, pipelineModel)
          return '{"title":"CSV export"}'
        }
        if (prompt.includes("Write a compact handoff")) {
          assert.deepEqual(selection, summaryModel)
          const child = prompt.includes("Verified quoting in the parser.")
          const text = child ? "Verified quoting in the parser." : "Planner reports the delimiter policy is settled."
          generated.push(text)
          return JSON.stringify({ summary: text })
        }
        assert.deepEqual(selection, pipelineModel)
        return "An invalid response"
      }),
    })) })
    const process = processNextMetadata(taskRoot, "tasks").pipe(Effect.provide(host))
    const tasks = yield* TaskStore
    const turns = yield* ChatTurnStore
    yield* OpenCodeDefaultsStore.use((defaults) => defaults.writePipelineModels([
      { job: "new_task", model: titleModel }, { job: "task_summary", model: summaryModel },
    ]))
    const alternate = { providerID: "different", id: "work-model", variant: null }
    yield* OpenCodeDefaultsStore.use((defaults) => defaults.write({ model, chatModel: alternate, pipelineModel }))
    const parent = (yield* tasks.createThread({
      requestId: crypto.randomUUID(), text: "Build export with safe defaults", source: null, model: alternate,
    })).task
    assert.equal(yield* turns.claim, undefined)
    const worker = yield* Effect.forkScoped(process)
    yield* Deferred.await(began)
    yield* tasks.changeTitle(parent.id, { title: "Manual export title" })
    yield* Deferred.succeed(release, undefined)
    assert.equal(yield* Fiber.join(worker), true)
    const prepared = yield* tasks.get(parent.id)
    assert.equal(prepared.title, "Manual export title")
    assert.equal(prepared.previewDescription, "Build CSV export with safe defaults.")
    const start = yield* turns.claim
    assert.ok(start)
    assert.equal(start.title, "Manual export title")
    assert.deepEqual(start.model, alternate)
    assert.equal(start.context.description, prepared.previewDescription)
    yield* turns.finish(start, { state: "answered", text: "Decided on the delimiter policy." })

    yield* tasks.changeTitle(parent.id, {})
    yield* process
    assert.equal((yield* tasks.get(parent.id)).title, "CSV export")

    const child = (yield* tasks.createThread({
      requestId: crypto.randomUUID(), text: "Check delimiters", source: { id: parent.id, relation: "prerequisite" },
    })).task
    assert.equal(yield* turns.claim, undefined)
    yield* process
    assert.equal(yield* turns.claim, undefined)
    yield* process
    const childTurn = yield* turns.claim
    assert.ok(childTurn)
    assert.deepEqual(childTurn.model, alternate)
    assert.equal(childTurn.context.sourceTask?.summary?.text, "Planner reports the delimiter policy is settled.")
    yield* turns.finish(childTurn, { state: "answered", text: "Verified quoting in the parser." })

    const sibling = (yield* tasks.createThread({
      requestId: crypto.randomUUID(), text: "Check embedded commas", source: { id: parent.id, relation: "follow_up" },
    })).task
    yield* process
    const siblingTurn = yield* turns.claim
    assert.equal(siblingTurn?.taskId, sibling.id)
    assert.equal(siblingTurn?.context.sourceTask?.summary?.text, "Planner reports the delimiter policy is settled.")
    if (siblingTurn !== undefined) yield* turns.finish(siblingTurn, { state: "answered" })

    const finished = yield* tasks.get(child.id)
    yield* tasks.update({ ...finished, status: "done" }, { id: finished.id, revision: finished.revision })
    yield* tasks.sendTaskChatMessage(parent.id, parent.id, { requestId: crypto.randomUUID(), text: "Continue with the result." })
    assert.equal(yield* turns.claim, undefined)
    yield* process
    const parentTurn = yield* turns.claim
    assert.ok(parentTurn)
    assert.equal(parentTurn.handoffs[0]?.summary.text, "Verified quoting in the parser.")
    assert.deepEqual((yield* tasks.taskChat(parent.id)).handoffs, parentTurn.handoffs)
    assert.deepEqual(generated, ["Planner reports the delimiter policy is settled.", "Verified quoting in the parser."])
    yield* turns.finish(parentTurn, { state: "answered" })

    const chat = yield* tasks.createTaskChat(parent.id, crypto.randomUUID())
    yield* tasks.sendTaskChatMessage(parent.id, chat.chatId, {
      requestId: crypto.randomUUID(), text: "Investigate quoted newlines",
    })
    assert.equal(yield* turns.claim, undefined)
    yield* process
    assert.equal((yield* tasks.taskChat(parent.id, chat.chatId)).chats.at(-1)?.title, "Investigate quoted newlines")
    yield* tasks.changeTitle(parent.id, { chatId: chat.chatId, title: "Manual chat title" })
    yield* tasks.changeTitle(parent.id, { chatId: chat.chatId })
    yield* process
    assert.equal((yield* tasks.taskChat(parent.id, chat.chatId)).chats.at(-1)?.title, "Manual chat title")

    yield* OpenCodeDefaultsStore.use((defaults) => defaults.writePipelineModels([{ job: "task_title", model: titleModel }]))
    yield* ProviderSettingsStore.use((providers) => providers.setEnabled(titleModel.providerID, false))
    yield* tasks.changeTitle(parent.id, { title: "Keep this title" })
    yield* tasks.changeTitle(parent.id, {})
    yield* process
    assert.equal((yield* tasks.get(parent.id)).title, "Keep this title")
  }).pipe(Effect.scoped, Effect.provide([stores, BunServices.layer])))
})

test("an expired preparation lease is recovered across database reopen and fences the old result", async () => {
  const folder = await mkdtemp(join(tmpdir(), "svipper-metadata-lease-"))
  const stores = taskStoreLayer.pipe(
    Layer.provideMerge(databaseLayer(join(folder, "tasks.sqlite"), join(import.meta.dir, "..", "drizzle"))),
    Layer.provide([BunServices.layer, SecureRandom.layerWebCrypto]),
  )
  try {
    await Effect.runPromise(Effect.gen(function*() {
      const { task, job, input } = yield* Effect.gen(function*() {
        const db = yield* Database
        const tasks = yield* TaskStore
        const { task } = yield* tasks.createThread({ requestId: crypto.randomUUID(), text: "Create a task", source: null })
        const job = yield* claimMetadata(db, "tasks")
        assert.ok(job)
        return { task, job, input: yield* readMetadataInput(db, job) }
      }).pipe(Effect.provide(stores))

      yield* Effect.gen(function*() {
        const db = yield* Database
        const tasks = yield* TaskStore
        assert.equal(yield* claimMetadata(db, "tasks"), undefined)
        yield* TestClock.adjust("25 seconds")
        const recovered = yield* claimMetadata(db, "tasks")
        assert.equal(recovered?.attempt, job.attempt + 1)
        yield* finishMetadata(db, job, input, { title: "Stale title" })
        assert.equal((yield* tasks.get(task.id)).title, task.title)
        assert.ok(recovered)
        yield* finishMetadata(db, recovered, input, { title: "Recovered title", description: "A prepared task." })
        assert.equal((yield* tasks.get(task.id)).title, "Recovered title")
        assert.equal(yield* claimMetadata(db, "tasks"), undefined)
      }).pipe(Effect.provide(stores))
    }).pipe(Effect.provide(TestClock.layer())))
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

test("task chats keep their project directory after config changes and follow-ups inherit it", async () => {
  await Effect.runPromise(Effect.gen(function*() {
    const fs = yield* FileSystem.FileSystem
    const folder = yield* fs.makeTempDirectoryScoped({ prefix: "svipper-pinned-project-" })
    const original = join(folder, "original")
    const replacement = join(folder, "replacement")
    const config = join(folder, "svipper.json")
    yield* fs.makeDirectory(original)
    yield* fs.makeDirectory(replacement)
    yield* fs.writeFileString(config, '{"projects":{"Product":"original"}}')
    const originalPath = yield* fs.realPath(original)
    const appRoot = join(import.meta.dir, "..")
    const opens: string[] = []
    const metadataRoots: string[] = []
    const chatSessions: { id: string; create: boolean }[] = []
    const host = Layer.mock(OpenCodeHost, { open: (directory) => Effect.sync(() => {
      opens.push(directory)
      return location({
        chatSession: ({ id, create }) => Effect.gen(function*() {
          chatSessions.push({ id, create })
          const prompted = yield* Deferred.make<void>()
          return {
            id, setContext: () => Effect.void, setHandoffs: () => Effect.void,
            subscribe: Effect.succeed({
              events: Stream.concat(Stream.succeed("connected" as const), Stream.fromEffect(
                Deferred.await(prompted).pipe(Effect.as("succeeded" as const)),
              )), close: Effect.void,
            }),
            prompt: () => Deferred.succeed(prompted, undefined).pipe(Effect.asVoid),
            replyTo: () => Effect.succeed("Worked in the fixture project."),
            cancelPending: () => Effect.void,
            wait: Effect.void, interrupt: Effect.void, summary: Effect.succeed(""),
          }
        }),
      })
    }), shared: (directory) => Effect.sync(() => {
      metadataRoots.push(directory)
      return location({ generateText: () => Effect.succeed('{"title":"Project task","description":"Work in the selected project."}') })
    }) })
    const stores = Layer.mergeAll(taskStoreLayer, chatTurnStoreLayer, openCodeDefaultsStoreLayer, providerSettingsStoreLayer)
      .pipe(Layer.provideMerge(databaseLayer(":memory:", join(appRoot, "drizzle"))), Layer.provide(SecureRandom.layerWebCrypto))

    yield* Effect.gen(function*() {
      const tasks = yield* TaskStore
      const projects = yield* Projects
      const { task } = yield* tasks.createThread({
        requestId: crypto.randomUUID(), text: "Idea #0001: Inspect the project", source: null,
        projectName: "Product", expectedProjectDirectory: originalPath,
      }, projects.resolve)
      assert.deepEqual(task.project, { name: "Product", directory: originalPath })
      yield* processNextMetadata(appRoot, "tasks")
      yield* processNextChatTurn(appRoot)

      yield* fs.writeFileString(config, '{"projects":{"Product":"replacement"}}')
      assert.equal((yield* projects.resolve("Product")).directory, yield* fs.realPath(replacement))
      const mismatchedId = crypto.randomUUID()
      const mismatch = yield* Effect.flip(tasks.createThread({
        requestId: mismatchedId, text: "Follow up on Idea #0001", source: null,
        projectName: "Product", expectedProjectDirectory: originalPath,
      }, projects.resolve))
      assert.equal(mismatch._tag, "ProjectError")
      assert.ok(!(yield* tasks.list).some(({ id }) => id === mismatchedId))
      yield* tasks.sendThreadMessage(task.id, { requestId: crypto.randomUUID(), text: "Continue in the same location" })
      yield* processNextChatTurn(appRoot)
      assert.deepEqual(opens, [originalPath, originalPath])
      assert.deepEqual(metadataRoots, [appRoot])
      assert.deepEqual(chatSessions, [
        { id: `ses_svipper_${task.id}`, create: true }, { id: `ses_svipper_${task.id}`, create: false },
      ])

      yield* fs.rename(original, join(folder, "moved"))
      yield* tasks.sendThreadMessage(task.id, { requestId: crypto.randomUUID(), text: "Check again" })
      yield* processNextChatTurn(appRoot)
      assert.equal((yield* tasks.taskChat(task.id)).turnState, "project_unavailable")
      assert.deepEqual(opens, [originalPath, originalPath])

      const child = yield* tasks.createThread({
        requestId: crypto.randomUUID(), text: "Follow up", source: { id: task.id, relation: "follow_up" },
      }, projects.resolve)
      assert.deepEqual(child.task.project, task.project)
    }).pipe(
      Effect.provide([stores, projectsLayer(folder), host]),
      Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env: {} })),
    )
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer)))
})

test("Improve sends follow-up text and steering through the persisted session", async () => {
  await Effect.runPromise(Effect.gen(function*() {
    const finished = yield* Deferred.make<void>()
    const submitted: Array<{ text: string; delivery?: ChatDelivery | undefined }> = []
    const chatId = crypto.randomUUID()
    const followUp = { ...request, id: 2, chatId, prompt: "Add an explanation.", model, chatSessionId: "saved-improve-session" }
    const steer = { ...request, id: 3, chatId, prompt: "Keep the explanation short.", model }
    const session: OpenCodeSession = {
      id: followUp.chatSessionId,
      subscribe: Effect.succeed({
        events: Stream.concat(Stream.succeed("connected" as const), Stream.fromEffect(Deferred.await(finished).pipe(Effect.as("succeeded" as const)))),
        close: Effect.void,
      }),
      wait: Effect.void,
      interrupt: Effect.die("Unexpected interrupt"),
      summary: Effect.die("Should read only the reply for this turn"),
      replyTo: (id) => Effect.succeed(id === "msg_svipper_improve_2" ? "Added an explanation." : "Kept it short."),
      prompt: (text, _, delivery) => Effect.gen(function*() {
        submitted.push({ text, delivery })
        if (delivery === "steer") yield* Deferred.succeed(finished, undefined)
      }),
    }
    const host = Layer.mock(OpenCodeHost, { open: () => Effect.succeed(location({
      openSession: (id, selected) => Effect.sync(() => {
        assert.equal(id, session.id)
        assert.deepEqual(selected, model)
        return session
      }),
    })) })
    const defaults = Layer.mock(OpenCodeDefaultsStore, { read: Effect.succeed({ model }) })
    const providers = Layer.mock(ProviderSettingsStore, { disabled: Effect.succeed([]) })
    const layer = improvementRunnerLayer(root).pipe(Layer.provide([host, defaults, providers]))
    const result = yield* ImprovementRunner.use((runner) => runner.run(followUp,
      (id) => Effect.sync(() => assert.equal(id, session.id)), Effect.succeed(null), Effect.succeed(steer),
    )).pipe(Effect.provide(layer))
    assert.deepEqual(submitted, [
      { text: followUp.prompt, delivery: undefined },
      { text: steer.prompt, delivery: "steer" },
    ])
    assert.deepEqual(result, { outcome: "succeeded", detail: "Added an explanation.", steered: new Map([[steer.id, "Kept it short."]]) })
  }).pipe(Effect.provide(BunServices.layer)))
})
