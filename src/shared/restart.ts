import { Schema } from "effect";

export const RestartState = Schema.Struct({
  pending: Schema.NullOr(Schema.Struct({
    release: Schema.String,
    reason: Schema.String,
    deadline: Schema.NullOr(Schema.Number),
    interrupting: Schema.Boolean,
  })),
  failure: Schema.NullOr(Schema.String),
});
export type RestartState = typeof RestartState.Type;
export const DrainState = Schema.Struct({ unfinished: Schema.Number });
export const DispatchControl = Schema.Struct({ paused: Schema.Boolean });
