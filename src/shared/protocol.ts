import { Effect, Schema } from "effect";
import { AgentInputs } from "./agent-input.ts";
import { ModelChoice } from "./providers.ts";
import { WorkReadiness } from "./work-readiness.ts";
import { WorkNode } from "./work-nodes.ts";
import { PlanningStages, TaskPlan } from "./task-plan.ts";

export const WorkItem = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  prompt: Schema.String,
  worktree: Schema.String,
  node: Schema.optionalKey(WorkNode),
  guidance: Schema.optionalKey(PlanningStages),
});
export type WorkItem = typeof WorkItem.Type;
export const WorkItems = Schema.Array(WorkItem);
const WorkItemFields = { title: Schema.NonEmptyString, prompt: Schema.NonEmptyString, guidance: Schema.optionalKey(PlanningStages) };
export const WorkItemInput = Schema.Union([
  Schema.Struct({ ...WorkItemFields, repository: Schema.NonEmptyString, branch: Schema.NonEmptyString }),
  Schema.Struct({ ...WorkItemFields, worktree: Schema.NonEmptyString }),
]);
export type WorkItemInput = typeof WorkItemInput.Type;

export const RunStatus = Schema.Literals(["queued", "starting", "running", "waiting", "stopping", "completed", "stopped", "failed", "interrupted"]);
export type RunStatus = typeof RunStatus.Type;
export const Run = Schema.Struct({
  id: Schema.String,
  workItemId: Schema.String,
  status: RunStatus,
});
export type Run = typeof Run.Type;
export const RunResult = Schema.Struct({ run: Schema.NullOr(Run) });

export const Output = Schema.Struct({
  sequence: Schema.Number,
  runId: Schema.String,
  kind: Schema.Literals(["prompt", "text", "tool", "status"]),
  text: Schema.String,
});
export type Output = typeof Output.Type;
export const Outputs = Schema.Array(Output);
export const TurnMode = Schema.Literals(["plan", "build"]);
export type TurnMode = typeof TurnMode.Type;
export const PromptInput = Schema.Struct({
  prompt: Schema.NonEmptyString, mode: Schema.optionalKey(TurnMode), taskPlan: Schema.optionalKey(Schema.Literal(true)),
});
export const TurnInput = Schema.Struct({ ...PromptInput.fields, item: WorkItem, model: Schema.optionalKey(ModelChoice) });
export type TurnInput = typeof TurnInput.Type;
export const Changes = Schema.Struct({ status: Schema.String, diff: Schema.String, tree: Schema.String });
export const Release = Schema.Struct({ id: Schema.String, restartPending: Schema.optionalKey(Schema.Literal(true)) });

export const isActive = (status: RunStatus) =>
  status === "starting" || status === "running" || status === "stopping";
export const isUnfinished = (status: RunStatus) => status === "queued" || status === "waiting" || isActive(status);

export class RequestError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export const parse = <S extends Schema.Decoder<unknown>>(schema: S, input: unknown) =>
  Effect.try({
    try: () => Schema.decodeUnknownSync(schema)(input),
    catch: () => new RequestError(400, "Invalid request data."),
  });

export const requestJson = <S extends Schema.Decoder<unknown>>(
  schema: S,
  url: string,
  init: RequestInit = {},
) => Effect.gen(function* () {
  const response = yield* Effect.tryPromise({
    try: (signal) => fetch(url, { ...init, signal }),
    catch: () => new RequestError(503, "Could not connect to the service."),
  });
  const data: unknown = yield* Effect.tryPromise({
    try: () => response.json(),
    catch: () => new RequestError(502, "The service returned an invalid response."),
  });
  if (!response.ok) {
    const message = typeof data === "object" && data !== null && "message" in data && typeof data.message === "string"
      ? data.message
      : "The request failed.";
    return yield* Effect.fail(new RequestError(response.status, message));
  }
  return yield* Effect.try({
    try: () => Schema.decodeUnknownSync(schema)(data),
    catch: () => new RequestError(502, "The service returned an unexpected response."),
  });
});

// Preserve typed failures at the Promise boundary used by Fastify and Svelte.
export const runRequest = <A>(effect: Effect.Effect<A, RequestError>): Promise<A> =>
  Effect.runPromise(Effect.result(effect)).then((result) => {
    if (result._tag === "Failure") throw result.failure;
    return result.success;
  });

export const RunSnapshot = Schema.Struct({
  run: Schema.NullOr(Run), outputs: Outputs, inputs: AgentInputs, readiness: WorkReadiness, taskPlan: Schema.NullOr(TaskPlan),
});
export type RunSnapshot = typeof RunSnapshot.Type;
