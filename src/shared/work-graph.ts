import { Schema } from "effect";
import { Run, RunStatus } from "./protocol.ts";
import { WorkNode } from "./work-nodes.ts";

const Edge = Schema.Struct({ itemId: Schema.String, prerequisiteId: Schema.String });
export const GraphJournal = Schema.Struct({
  runs: Schema.Array(Run),
  completed: Schema.Array(Schema.String),
  edges: Schema.Array(Edge),
});

const GraphItem = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  node: Schema.NullOr(WorkNode),
  run: Schema.NullOr(RunStatus),
  complete: Schema.Boolean,
});
export type GraphItem = typeof GraphItem.Type;

export const WorkGraph = Schema.Struct({ nodes: Schema.Array(GraphItem), edges: Schema.Array(Edge) });
export type WorkGraph = typeof WorkGraph.Type;
