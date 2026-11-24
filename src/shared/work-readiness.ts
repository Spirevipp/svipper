import { Schema } from "effect";

const Prerequisite = Schema.Struct({ id: Schema.String, complete: Schema.Boolean });
export const WorkReadiness = Schema.Struct({
  complete: Schema.Boolean,
  prerequisites: Schema.Array(Prerequisite),
});
export type WorkReadiness = typeof WorkReadiness.Type;

export const PrerequisiteUpdate = Schema.Struct({ prerequisites: Schema.Array(Schema.NonEmptyString) });
export const CompletionUpdate = Schema.Struct({ complete: Schema.Boolean });
