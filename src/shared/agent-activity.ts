import { Schema } from "effect";
import { Run, TurnMode } from "./protocol.ts";

const ActivityRun = Schema.Struct({ ...Run.fields, mode: Schema.NullOr(TurnMode) });
export const AgentActivity = Schema.Struct({
  active: Schema.NullOr(ActivityRun),
  recent: Schema.Array(ActivityRun),
  pendingInput: Schema.Array(Schema.String),
});

const DashboardRun = Schema.Struct({ ...ActivityRun.fields, title: Schema.String });
export type DashboardRun = typeof DashboardRun.Type;
export const DashboardActivity = Schema.Struct({
  ...AgentActivity.fields,
  active: Schema.NullOr(DashboardRun),
  recent: Schema.Array(DashboardRun),
});
export type DashboardActivity = typeof DashboardActivity.Type;
