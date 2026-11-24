import { Schema } from "effect";

export const RepositoryInput = Schema.Struct({ repository: Schema.NonEmptyString });
export const Repository = Schema.Struct({
  root: Schema.String,
  branches: Schema.Array(Schema.String),
  defaultBranch: Schema.NullOr(Schema.String),
});
export const WorkspaceDefaults = Schema.Struct({ repository: Schema.String });
export const ReviewInput = Schema.Struct({
  tree: Schema.NonEmptyString, integrate: Schema.optionalKey(Schema.Literal(true)),
  restartAt: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
});
export const BuildRecord = Schema.Struct({
  status: Schema.Literals(["building", "ready", "failed", "applied"]),
  log: Schema.String,
  tree: Schema.String,
  commit: Schema.NullOr(Schema.String),
  target: Schema.optionalKey(Schema.String),
  restartRequired: Schema.optionalKey(Schema.Boolean),
  message: Schema.String,
});
export type BuildRecord = typeof BuildRecord.Type;
export const BuildState = Schema.Struct({ build: Schema.NullOr(BuildRecord), canApply: Schema.Boolean });
export type BuildState = typeof BuildState.Type;
