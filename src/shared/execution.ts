import { Schema } from "effect";
import { Run } from "./protocol.ts";

const Limit = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));
export const ExecutionLimit = Schema.Struct({ limit: Limit });
export const ExecutionState = Schema.Struct({ ...ExecutionLimit.fields, running: Schema.Array(Run) });
export type ExecutionState = typeof ExecutionState.Type;
