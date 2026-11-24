import { Schema } from "effect";

export const PlanningStages = Schema.Struct({
  discussion: Schema.Boolean,
  planning: Schema.Boolean,
  splitting: Schema.Boolean,
});
export type PlanningStages = typeof PlanningStages.Type;

const Task = Schema.Struct({
  key: Schema.NonEmptyString,
  title: Schema.NonEmptyString,
  prompt: Schema.NonEmptyString,
  prerequisites: Schema.Array(Schema.NonEmptyString),
});
export const TaskProposal = Schema.Struct({
  summary: Schema.NonEmptyString,
  tasks: Schema.Array(Task).check(Schema.isNonEmpty()),
});
export type TaskProposal = typeof TaskProposal.Type;
export const TaskPlan = Schema.Struct({ id: Schema.String, ...TaskProposal.fields });
export type TaskPlan = typeof TaskPlan.Type;
export const AdoptTaskPlan = Schema.Struct({ id: Schema.NonEmptyString });

export function proposalError(proposal: TaskProposal): string | undefined {
  const count = new Map(proposal.tasks.map((task) => [task.key, new Set(task.prerequisites).size]));
  if (count.size !== proposal.tasks.length) return "Task keys must be unique.";
  const dependents = new Map<string, string[]>();
  for (const task of proposal.tasks) {
    if (!task.title.trim() || !task.prompt.trim() || !task.key.trim()) return "Every task needs a key, title and outcome.";
    for (const prerequisite of new Set(task.prerequisites)) {
      if (!count.has(prerequisite)) return `Task ${task.key} has an unknown prerequisite.`;
      const targets = dependents.get(prerequisite) ?? [];
      targets.push(task.key);
      dependents.set(prerequisite, targets);
    }
  }
  const ready = [...count].filter(([, size]) => size === 0).map(([key]) => key);
  for (let i = 0; i < ready.length; i++) {
    for (const target of dependents.get(ready[i]) ?? []) {
      const remaining = count.get(target)! - 1;
      count.set(target, remaining);
      if (!remaining) ready.push(target);
    }
  }
  if (ready.length !== count.size) return "Task prerequisites must not form a cycle.";
}
