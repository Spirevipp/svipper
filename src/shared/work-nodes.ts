import { Schema } from "effect";

export const WorkNode = Schema.Struct({
  parentId: Schema.String,
  kind: Schema.Literals(["task", "candidate"]),
  revision: Schema.String,
});
export type WorkNode = typeof WorkNode.Type;

const NodeFields = {
  title: Schema.NonEmptyString,
  prompt: Schema.NonEmptyString,
};
export const TaskInput = Schema.Struct(NodeFields);
export type TaskInput = typeof TaskInput.Type;

const ForkSource = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("baseline") }),
  Schema.Struct({
    kind: Schema.Literal("reviewed"),
    head: Schema.NonEmptyString,
    tree: Schema.NonEmptyString,
    paths: Schema.Array(Schema.NonEmptyString),
  }),
]);
export const CandidateInput = Schema.Struct({ ...NodeFields, source: ForkSource });
export type CandidateInput = typeof CandidateInput.Type;

export const ForkReview = Schema.Struct({
  head: Schema.String,
  tree: Schema.String,
  diff: Schema.String,
  files: Schema.Array(Schema.String),
  managed: Schema.Boolean,
});
export type ForkReview = typeof ForkReview.Type;

export const Handoff = Schema.Struct({ transcript: Schema.String });
