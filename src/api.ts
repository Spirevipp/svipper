import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiError, HttpApiGroup, HttpApiSchema } from "effect/http-api"

export const DatabaseStatus = Schema.Struct({ version: Schema.String })

export const TaskId = Schema.String.check(Schema.isUUID(4))
export const TaskStatus = Schema.Literals(["todo", "in_progress", "done"])
export const TaskPriority = Schema.Literals(["low", "normal", "high"])

const Revision = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))
const TaskFields = {
  title: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  description: Schema.String.check(Schema.isMaxLength(10_000)),
  status: TaskStatus,
  priority: TaskPriority,
  tags: Schema.Array(
    Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(32), Schema.isPattern(/^[^,\r\n]+$/u)),
  ).check(Schema.isMaxLength(20)),
  prerequisiteIds: Schema.Array(TaskId).check(Schema.isMaxLength(100)),
}

export const TaskInput = Schema.Struct(TaskFields)
export type TaskInput = typeof TaskInput.Type

export const TaskEdit = Schema.Struct({ ...TaskFields, revision: Revision })
export type TaskEdit = typeof TaskEdit.Type

export const Task = Schema.Struct({
  ...TaskFields,
  id: TaskId,
  revision: Revision,
  createdAt: Schema.Int,
  updatedAt: Schema.Int,
})
export type Task = typeof Task.Type

export class TaskNotFound extends Schema.TaggedError<TaskNotFound>()("TaskNotFound", {
  id: TaskId,
}, { httpApiStatus: 404 }) {}

export class InvalidPrerequisites extends Schema.TaggedError<InvalidPrerequisites>()("InvalidPrerequisites", {
  ids: Schema.Array(TaskId),
}, { httpApiStatus: 422 }) {}

export class TaskConflict extends Schema.TaggedError<TaskConflict>()("TaskConflict", {
  reason: Schema.Literals(["cycle", "stale"]),
}, { httpApiStatus: 409 }) {}

export const AgentRunKind = Schema.Literals(["BUILD", "DISCUSS"])
export type AgentRunKind = typeof AgentRunKind.Type

const AgentRunId = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))
const AgentRunInput = Schema.Struct({ kind: AgentRunKind })
const AgentRunStatus = Schema.Literals(["queued", "running", "done"])
export const AgentRun = Schema.Struct({
  ...AgentRunInput.fields,
  id: AgentRunId,
  status: AgentRunStatus,
})

export const ImprovementPrompt = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(12_000))
export const ImprovementInput = Schema.Struct({ requestId: TaskId, prompt: ImprovementPrompt })
export type ImprovementInput = typeof ImprovementInput.Type
export const ImprovementOutcome = Schema.Literals(["succeeded", "failed", "interrupted"])
export type ImprovementOutcome = typeof ImprovementOutcome.Type
export const Improvement = Schema.Struct({
  ...ImprovementInput.fields,
  id: AgentRunId,
  status: AgentRunStatus,
  outcome: Schema.NullOr(ImprovementOutcome),
  detail: Schema.NullOr(Schema.String),
  sessionId: Schema.NullOr(Schema.String),
  queuedAt: Schema.Int,
  finishedAt: Schema.NullOr(Schema.Int),
})
export type Improvement = typeof Improvement.Type

export class ImprovementAlreadySubmitted extends Schema.TaggedError<ImprovementAlreadySubmitted>()(
  "ImprovementAlreadySubmitted", {}, { httpApiStatus: 409 },
) {}

export class AgentRunNotFound extends Schema.TaggedError<AgentRunNotFound>()("AgentRunNotFound", {
  id: AgentRunId,
}, { httpApiStatus: 404 }) {}

export class AgentRunNotRunning extends Schema.TaggedError<AgentRunNotRunning>()("AgentRunNotRunning", {
  id: AgentRunId,
}, { httpApiStatus: 409 }) {}

export class AgentRunManagedByImprove extends Schema.TaggedError<AgentRunManagedByImprove>()("AgentRunManagedByImprove", {
  id: AgentRunId,
}, { httpApiStatus: 409 }) {}

const TaskPath = { id: TaskId }
const Unavailable = HttpApiError.ServiceUnavailable

export const Api = HttpApi.make("Svipper").add(
  HttpApiGroup.make("system").add(
    HttpApiEndpoint.get("status", "/api/status", {
      success: DatabaseStatus,
      error: HttpApiError.ServiceUnavailable,
    }),
  ),
  HttpApiGroup.make("tasks").add(
    HttpApiEndpoint.get("list", "/api/tasks", { success: Schema.Array(Task), error: Unavailable }),
    HttpApiEndpoint.get("get", "/api/tasks/:id", { params: TaskPath, success: Task, error: [TaskNotFound, Unavailable] }),
    HttpApiEndpoint.post("create", "/api/tasks", {
      payload: TaskInput,
      success: Task.pipe(HttpApiSchema.status(201)),
      error: [InvalidPrerequisites, TaskConflict, Unavailable],
    }),
    HttpApiEndpoint.put("update", "/api/tasks/:id", {
      params: TaskPath,
      payload: TaskEdit,
      success: Task,
      error: [TaskNotFound, InvalidPrerequisites, TaskConflict, Unavailable],
    }),
  ),
  HttpApiGroup.make("agentRuns").add(
    HttpApiEndpoint.get("list", "/api/agent-runs", { success: Schema.Array(AgentRun), error: Unavailable }),
    HttpApiEndpoint.post("enqueue", "/api/agent-runs", {
      payload: AgentRunInput,
      success: AgentRun.pipe(HttpApiSchema.status(201)),
      error: Unavailable,
    }),
    HttpApiEndpoint.post("claim", "/api/agent-runs/claim", {
      payload: AgentRunInput,
      success: Schema.NullOr(AgentRun),
      error: Unavailable,
    }),
    HttpApiEndpoint.post("complete", "/api/agent-runs/:id/complete", {
      params: { id: Schema.NumberFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1)) },
      success: AgentRun,
      error: [AgentRunNotFound, AgentRunNotRunning, AgentRunManagedByImprove, Unavailable],
    }),
  ),
  HttpApiGroup.make("improve").add(
    HttpApiEndpoint.get("list", "/api/improve", {
      success: Schema.Array(Improvement),
      error: [HttpApiError.Forbidden, Unavailable],
    }),
    HttpApiEndpoint.post("enqueue", "/api/improve", {
      headers: { "x-svipper-intent": Schema.Literal("improve") },
      payload: ImprovementInput,
      success: Improvement.pipe(HttpApiSchema.status(202)),
      error: [HttpApiError.Forbidden, ImprovementAlreadySubmitted, Unavailable],
    }),
  ),
)
