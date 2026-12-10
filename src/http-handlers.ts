import { Effect, Layer } from "effect"
import { join } from "node:path"
import { HttpMiddleware, HttpServerRequest } from "effect/http"
import { HttpApiBuilder, HttpApiError } from "effect/http-api"

import { Api, InvalidOpenCodeSelection, ProjectError, type OpenCodeModel } from "./api"
import { ChatUsageReader } from "./chat-usage"
import { TokenUsageStore } from "./token-usage"
import { Database, mapStorageError } from "./db"
import { readExecutionSettings, saveExecutionSettings } from "./execution-settings"
import { ideaFiles } from "./ideas"
import { IdeaError } from "./ideas-contract"
import { Projects } from "./projects"
import {
  AgentQueue, ImprovementStore, OpenCodeDefaultsStore, OpenCodeSettingsService, ProviderSettingsStore, StorageStatus, TaskStore, type StorageError,
} from "./services"

const storageUnavailable = (message: string, error: unknown) => Effect.logError(message, error).pipe(
  Effect.andThen(Effect.fail(new HttpApiError.ServiceUnavailable({}))),
)

const handleStorage = (message: string) => <A, E>(operation: Effect.Effect<A, E | StorageError>) =>
  operation.pipe(Effect.catchTag("StorageError", (error) => storageUnavailable(message, error)))

const validateSelectedModel = Effect.gen(function*() {
  const settings = yield* OpenCodeSettingsService
  const providers = yield* ProviderSettingsStore
  return (model: OpenCodeModel | null | undefined) => model == null ? Effect.void : Effect.gen(function*() {
    if ((yield* providers.disabled).includes(model.providerID)) return yield* new InvalidOpenCodeSelection({})
    yield* settings.validate({ model })
  }).pipe(
    Effect.timeout("8 seconds"),
    Effect.catchTags({
      OpenCodeError: () => Effect.fail(new HttpApiError.ServiceUnavailable({})),
      TimeoutError: () => Effect.fail(new HttpApiError.ServiceUnavailable({})),
    }),
  )
})

const StatusHandlers = HttpApiBuilder.group(Api, "system", (handlers) =>
  Effect.gen(function*() {
    const storage = yield* StorageStatus
    return handlers.handle("status", () => storage.read.pipe(
      Effect.tapError((error) => Effect.logError("SQLite status query failed", error.cause)),
      Effect.mapError(() => new HttpApiError.ServiceUnavailable({})),
    ))
  }),
)

export const TaskHandlers = HttpApiBuilder.group(Api, "tasks", (handlers) =>
  Effect.gen(function*() {
    const tasks = yield* TaskStore
    const projects = yield* Projects
    const handleTaskStorage = handleStorage("Task storage failed")
    const validate = yield* validateSelectedModel

    return handlers
      .handle("list", () => tasks.list.pipe(handleTaskStorage))
      .handle("chatActivity", () => tasks.chatActivity.pipe(handleTaskStorage))
      .handle("get", ({ params }) => tasks.get(params.id).pipe(handleTaskStorage))
      .handle("create", ({ payload }) => tasks.create(payload).pipe(handleTaskStorage))
      .handle("createThread", ({ payload }) => requireLocalRequest.pipe(Effect.andThen(
        validate(payload.model).pipe(Effect.andThen(tasks.createThread(payload, projects.resolve)), handleTaskStorage),
      )))
      .handle("threadMessages", ({ params }) => tasks.threadMessages(params.id).pipe(handleTaskStorage))
      .handle("sendThreadMessage", ({ params, payload }) =>
        requireLocalRequest.pipe(Effect.andThen(tasks.sendThreadMessage(params.id, payload).pipe(handleTaskStorage))))
      .handle("taskChat", ({ params, query }) => tasks.taskChat(params.id, query.chatId).pipe(handleTaskStorage))
      .handle("changeTitle", ({ params, payload }) => requireLocalRequest.pipe(Effect.andThen(
        tasks.changeTitle(params.id, payload).pipe(handleTaskStorage),
      )))
      .handle("createTaskChat", ({ params, payload }) =>
        tasks.createTaskChat(params.id, payload.requestId).pipe(handleTaskStorage))
      .handle("setTaskChatModel", ({ params, payload }) => requireLocalRequest.pipe(Effect.andThen(
        validate(payload.model).pipe(Effect.andThen(tasks.setTaskChatModel(params.id, params.chatId, payload.model)), handleTaskStorage),
      )))
      .handle("sendTaskChatMessage", ({ params, payload }) =>
        requireLocalRequest.pipe(Effect.andThen(tasks.sendTaskChatMessage(params.id, params.chatId, payload).pipe(handleTaskStorage))))
      .handle("overrideQueuedBuild", ({ params }) => requireLocalRequest.pipe(Effect.andThen(
        tasks.overrideQueuedBuild(params.id, params.chatId, params.messageId).pipe(handleTaskStorage),
      )))
      .handle("changeChatQueue", ({ params, payload }) => requireLocalRequest.pipe(Effect.andThen(
        tasks.changeChatQueue(params.id, params.chatId, payload).pipe(handleTaskStorage),
      )))
      .handle("update", ({ params, payload }) =>
        tasks.update(payload, { id: params.id, revision: payload.revision }).pipe(handleTaskStorage))
      .handle("remove", ({ params, query }) => tasks.remove(params.id, query.revision).pipe(handleTaskStorage))
  }),
)

const AgentRunHandlers = HttpApiBuilder.group(Api, "agentRuns", (handlers) =>
  Effect.gen(function*() {
    const queue = yield* AgentQueue
    const handleQueueStorage = handleStorage("Agent queue storage failed")

    return handlers
      .handle("list", () => queue.list.pipe(handleQueueStorage))
      .handle("enqueue", ({ payload }) => queue.enqueue(payload.kind).pipe(handleQueueStorage))
      .handle("claim", ({ payload }) => queue.claim(payload.kind).pipe(handleQueueStorage))
      .handle("complete", ({ params }) => queue.complete(params.id).pipe(handleQueueStorage))
  }),
)

const requireLocalRequest = Effect.gen(function*() {
  const { headers } = yield* HttpServerRequest.HttpServerRequest
  const { host, origin } = headers
  if (host === undefined || !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)
      || (origin !== undefined && origin !== `http://${host}`)) {
    return yield* new HttpApiError.Forbidden({})
  }
})

const ChatUsageHandlers = HttpApiBuilder.group(Api, "chatUsage", (handlers) => Effect.gen(function*() {
  const usage = yield* ChatUsageReader
  const tokenUsage = yield* TokenUsageStore
  return handlers.handle("providerTokens", () => requireLocalRequest.pipe(
    Effect.andThen(tokenUsage.totals.pipe(handleStorage("Provider token totals lookup failed"))),
    Effect.tap(() => HttpMiddleware.withLoggerDisabled(Effect.void)),
  )).handle("read", ({ params }) => requireLocalRequest.pipe(Effect.andThen(
    usage.read(params.id, params.chatId).pipe(
      handleStorage("Chat usage lookup failed"), Effect.timeout("8 seconds"),
      Effect.catchTags({
        OpenCodeError: () => Effect.fail(new HttpApiError.ServiceUnavailable({})),
        TimeoutError: () => Effect.fail(new HttpApiError.ServiceUnavailable({})),
      }),
    ),
  )))
}))

const ChatTranscriptHandlers = HttpApiBuilder.group(Api, "chatTranscript", (handlers) => Effect.gen(function*() {
  const reader = yield* ChatUsageReader
  return handlers.handle("read", ({ params, query }) => requireLocalRequest.pipe(Effect.andThen(
    reader.transcript(params.kind, params.chatId, query.from).pipe(
      handleStorage("Chat transcript lookup failed"), Effect.timeout("8 seconds"),
      Effect.catchTags({
        OpenCodeError: () => Effect.fail(new HttpApiError.ServiceUnavailable({})),
        TimeoutError: () => Effect.fail(new HttpApiError.ServiceUnavailable({})),
      }),
    ),
  )))
}))

const ExecutionHandlers = HttpApiBuilder.group(Api, "execution", (handlers) => Effect.gen(function*() {
  const db = yield* Database
  const handle = handleStorage("Execution settings storage failed")
  return handlers
    .handle("read", () => handle(mapStorageError(readExecutionSettings(db))))
    .handle("save", ({ payload }) => requireLocalRequest.pipe(Effect.andThen(
      handle(mapStorageError(saveExecutionSettings(db, payload))),
    )))
}))

const ImproveHandlers = HttpApiBuilder.group(Api, "improve", (handlers) =>
  Effect.gen(function*() {
    const improvements = yield* ImprovementStore
    const projects = yield* Projects
    const usage = yield* ChatUsageReader
    const handleQueueStorage = handleStorage("Improve queue storage failed")
    const validate = yield* validateSelectedModel
    return handlers
      .handle("workspace", () => requireLocalRequest.pipe(Effect.andThen(improvements.workspace.pipe(handleQueueStorage))))
      .handle("changeTask", ({ params, payload }) => requireLocalRequest.pipe(Effect.andThen(
        (payload.action === "model" ? validate(payload.model) : Effect.void).pipe(
          Effect.andThen(improvements.changeTask(params.id, payload)), handleQueueStorage,
        ),
      )))
      .handle("chatUsage", ({ params }) => requireLocalRequest.pipe(Effect.andThen(
        usage.readImprove(params.chatId).pipe(
          handleStorage("Improve chat usage lookup failed"), Effect.timeout("8 seconds"),
          Effect.catchTags({
            OpenCodeError: () => Effect.fail(new HttpApiError.ServiceUnavailable({})),
            TimeoutError: () => Effect.fail(new HttpApiError.ServiceUnavailable({})),
          }),
        ),
      )))
      .handle("changeInput", ({ params, payload }) => requireLocalRequest.pipe(
        Effect.andThen(improvements.changeInput(params.id, payload.action).pipe(handleQueueStorage)),
      ))
      .handle("list", () => requireLocalRequest.pipe(
        Effect.andThen(improvements.list.pipe(handleQueueStorage)),
      ))
      .handle("enqueue", ({ payload }) => requireLocalRequest.pipe(
        Effect.andThen(validate(payload.model).pipe(Effect.andThen(improvements.enqueue(payload, projects.resolve)), handleQueueStorage)),
      ))
      .handle("retry", ({ params }) => requireLocalRequest.pipe(
        Effect.andThen(improvements.retry(params.id).pipe(handleQueueStorage)),
      ))
      .handle("control", ({ params, payload }) => requireLocalRequest.pipe(
        Effect.andThen(improvements.control(params.id, payload.action).pipe(handleQueueStorage)),
      ))
      .handle("reorder", ({ payload }) => requireLocalRequest.pipe(
        Effect.andThen(improvements.reorder(payload).pipe(handleQueueStorage)),
      ))
  }),
)

const SettingsHandlers = HttpApiBuilder.group(Api, "settings", (handlers) =>
  Effect.gen(function*() {
    const defaults = yield* OpenCodeDefaultsStore
    const providers = yield* ProviderSettingsStore
    const settings = yield* OpenCodeSettingsService
    const validate = yield* validateSelectedModel
    const handleSettings = <A, E>(operation: Effect.Effect<A, E>) => requireLocalRequest.pipe(
      Effect.andThen(operation.pipe(
        Effect.timeout("8 seconds"),
        Effect.mapError((error) => error instanceof InvalidOpenCodeSelection
          ? error
          : new HttpApiError.ServiceUnavailable({})),
      )),
    )
    const readOnly = <A, E>(operation: Effect.Effect<A, E>) => requireLocalRequest.pipe(
      Effect.andThen(operation.pipe(
        Effect.timeout("8 seconds"),
        Effect.mapError(() => new HttpApiError.ServiceUnavailable({})),
      )),
    )

    return handlers
      .handle("read", () => readOnly(Effect.all({
        models: defaults.modelSettings, catalog: settings.catalog, addedProviders: providers.added, disabledProviders: providers.disabled,
      }).pipe(Effect.map(({ models, ...rest }) => ({ ...models, ...rest })))))
      .handle("save", ({ payload }) => handleSettings(Effect.forEach(
        Object.values(payload), validate, { discard: true, concurrency: "unbounded" },
      ).pipe(
        Effect.andThen(defaults.write(payload)),
      )))
      .handle("savePipelineModels", ({ payload }) => handleSettings(
        Effect.forEach(payload, ({ model }) => validate(model), { discard: true, concurrency: "unbounded" }).pipe(
          Effect.andThen(defaults.writePipelineModels(payload)),
        ),
      ))
      .handle("saveModelSettings", ({ payload }) => handleSettings(Effect.forEach(
        [...Object.values(payload.defaults), ...payload.pipelineModels.map(({ model }) => model)],
        validate, { discard: true, concurrency: "unbounded" },
      ).pipe(Effect.andThen(defaults.writeModelSettings(payload)))))
      .handle("connectKey", ({ payload }) => handleSettings(settings.connectKey(payload.integrationID, payload.key)))
      .handle("addProvider", ({ params }) => handleSettings(settings.checkProvider(params.id).pipe(Effect.andThen(providers.add(params.id)))))
      .handle("setProviderVisibility", ({ params, payload }) => handleSettings(providers.setEnabled(params.id, payload.enabled)))
      .handle("removeConnection", ({ payload }) => handleSettings(settings.removeConnection(payload).pipe(
        Effect.andThen(payload.kind === "all" ? providers.remove(payload.id) : Effect.void),
      )))
      .handle("activateConnection", ({ payload }) => handleSettings(settings.activateConnection(payload)))
      .handle("previewCredentialImport", () => readOnly(settings.previewCredentialImport))
      .handle("importCredentials", ({ payload }) => handleSettings(settings.importCredentials(payload.selections)))
      .handle("startChatGpt", () => handleSettings(settings.begin))
      .handle("chatGptStatus", ({ params }) => readOnly(settings.status(params.id).pipe(
        Effect.map((status) => ({ status })),
      )))
      .handle("cancelChatGpt", ({ params }) => readOnly(settings.cancel(params.id)))
  }),
)

const ProjectHandlers = HttpApiBuilder.group(Api, "projects", (handlers) =>
  Effect.gen(function*() {
    const projects = yield* Projects
    return handlers
      .handle("read", () => requireLocalRequest.pipe(Effect.andThen(projects.read)))
      .handle("save", ({ payload }) => requireLocalRequest.pipe(Effect.andThen(projects.save(payload))))
  }),
)

const ideaOperation = <A>(operation: () => Promise<A>) => Effect.tryPromise({
  try: operation,
  catch: (error) => error,
}).pipe(Effect.catch((error): Effect.Effect<never, IdeaError | HttpApiError.ServiceUnavailable> =>
  error instanceof IdeaError ? Effect.fail(error) : storageUnavailable("Ideas file operation failed", error)))

export const ideaHandlers = (stateDir: string) =>
  HttpApiBuilder.group(Api, "ideas", (handlers) => Effect.gen(function*() {
    const projects = yield* Projects
    const files = ideaFiles(join(stateDir, "ideas-index.sqlite"))
    return handlers
      .handle("list", ({ query }) => requireLocalRequest.pipe(Effect.andThen(Effect.gen(function*() {
        const { project, ideasDirectory } = yield* projects.resolveIdeas(query.projectName)
        const { ideas, issues } = yield* ideaOperation(() => files.scan(project.directory, ideasDirectory))
        return { project, ideasDirectory, ideas, issues }
      }))))
      .handle("change", ({ query, payload }) => requireLocalRequest.pipe(Effect.andThen(Effect.gen(function*() {
        const { project, ideasDirectory } = yield* projects.resolveIdeas(query.projectName)
        if (project.directory !== payload.directory) return yield* new ProjectError({ message: "The project folder changed. Refresh the Ideas board." })
        if (ideasDirectory !== payload.ideasDirectory) return yield* new ProjectError({ message: "The Ideas folder changed. Refresh the board before making changes." })
        return yield* ideaOperation(() => files.change(project.directory, payload.change, ideasDirectory))
      }))))
  }))

export const httpHandlers = Layer.mergeAll(StatusHandlers, TaskHandlers, AgentRunHandlers, ImproveHandlers, SettingsHandlers, ProjectHandlers, ExecutionHandlers, ChatUsageHandlers, ChatTranscriptHandlers)
