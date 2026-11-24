import { Schema } from "effect";
import { Run, TurnMode } from "./protocol.ts";

const ActivityRun = Schema.Struct({ ...Run.fields, mode: Schema.NullOr(TurnMode) });
const WaitingRun = Schema.Struct({ ...ActivityRun.fields, requests: Schema.Array(Schema.String) });
export const AgentActivity = Schema.Struct({
  active: Schema.NullOr(ActivityRun),
  executing: Schema.Array(ActivityRun),
  recent: Schema.Array(ActivityRun),
  queued: Schema.Array(ActivityRun),
  needsInput: Schema.Array(WaitingRun),
});

const DashboardRun = Schema.Struct({ ...ActivityRun.fields, title: Schema.String });
export type DashboardRun = typeof DashboardRun.Type;
export const DashboardActivity = Schema.Struct({
  active: Schema.NullOr(DashboardRun),
  executing: Schema.Array(DashboardRun),
  recent: Schema.Array(DashboardRun),
  queued: Schema.Array(DashboardRun),
  needsInput: Schema.Array(Schema.Struct({ ...WaitingRun.fields, title: Schema.String })),
});
export type DashboardActivity = typeof DashboardActivity.Type;
