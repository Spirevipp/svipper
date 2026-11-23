import { Effect, Schema } from "effect";

export const WorkItem = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  prompt: Schema.String,
  worktree: Schema.String,
});
export type WorkItem = typeof WorkItem.Type;
export const WorkItems = Schema.Array(WorkItem);
export const WorkItemInput = Schema.Struct({
  title: Schema.NonEmptyString,
  prompt: Schema.NonEmptyString,
  worktree: Schema.NonEmptyString,
});

export const RunStatus = Schema.Literals(["starting", "running", "stopping", "completed", "stopped", "failed", "interrupted"]);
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
export const TurnInput = Schema.Struct({ item: WorkItem, prompt: Schema.NonEmptyString });
export const PromptInput = Schema.Struct({ prompt: Schema.NonEmptyString });
export const Changes = Schema.Struct({ status: Schema.String, diff: Schema.String });
export const Release = Schema.Struct({ id: Schema.String });

export const isActive = (status: RunStatus) =>
  status === "starting" || status === "running" || status === "stopping";

export class RequestError extends Error {
  constructor(readonly statusCode: number, message: string) {
    super(message);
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
    return yield* newRequestError(response.status, message);
  }
  return yield* Effect.try({
    try: () => Schema.decodeUnknownSync(schema)(data),
    catch: () => new RequestError(502, "The service returned an unexpected response."),
  });
});

const newRequestError = (status: number, message: string) => Effect.fail(new RequestError(status, message));

// Preserve typed failures at the Promise boundary used by Fastify and Svelte.
export const runRequest = <A>(effect: Effect.Effect<A, RequestError>): Promise<A> =>
  Effect.runPromise(Effect.result(effect)).then((result) => {
    if (result._tag === "Failure") throw result.failure;
    return result.success;
  });

export const RunSnapshot = Schema.Struct({ run: Schema.NullOr(Run), outputs: Outputs });
export type RunSnapshot = typeof RunSnapshot.Type;
