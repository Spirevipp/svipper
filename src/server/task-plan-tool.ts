import type { OpenCode } from "@opencode/sdk/effect";
import { Effect, Schema } from "effect";
import { TaskProposal, proposalError } from "../shared/task-plan.ts";
import type { agentStore } from "./agent-store.ts";

type Plugin = NonNullable<OpenCode.CreateOptions["plugins"]>[number];

export function taskPlanTool(database: ReturnType<typeof agentStore>): Plugin {
  return {
    id: "svipper.task-plan",
    effect: (context) => context.tool.transform((editor) => editor.add({
      name: "propose_work_item_tasks",
      options: { codemode: false },
      description: "Propose a task breakdown for user review. Use distinct short task keys and refer to them in prerequisites. Tasks describe outcomes. Save shared prerequisite work once. This does not create worktrees or start work.",
      input: TaskProposal,
      output: Schema.Struct({ saved: Schema.Boolean, message: Schema.String }),
      execute: (proposal, tool) => Effect.sync(() => {
        const run = database.bySession(tool.sessionID);
        const error = proposalError(proposal);
        const saved = !!run && !error && database.saveTaskPlan(run, proposal);
        const message = saved ? "Task plan saved for user review." : error ?? "Request a guided task plan before using this tool.";
        return { output: { saved, message }, content: [{ type: "text", text: message }] };
      }),
    })),
  };
}
