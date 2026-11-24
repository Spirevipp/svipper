<script lang="ts">
  import type { TaskPlan } from "../shared/task-plan.ts";
  import { describeError } from "./forms.ts";

  let { plan, unfinished, onadopt }: {
    plan: TaskPlan;
    unfinished: boolean;
    onadopt: (id: string) => Promise<void>;
  } = $props();
  const heading = $props.id();
  const byKey = $derived(new Map(plan.tasks.map((task) => [task.key, task.title])));
  let busy = $state(false);
  let adopted = $state(false);
  let failure = $state("");

  async function adopt() {
    busy = true;
    failure = "";
    try {
      await onadopt(plan.id);
      adopted = true;
    } catch (error) {
      failure = describeError(error);
    } finally {
      busy = false;
    }
  }
</script>

<section class="panel plan" aria-labelledby={heading}>
  <h2 id={heading}>Draft task plan</h2>
  <p>{plan.summary}</p>
  <ol>
    {#each plan.tasks as task (task.key)}
      <li>
        <strong>{task.title}</strong>
        <p>{task.prompt}</p>
        {#if task.prerequisites.length}
          <p class="prerequisites">After {task.prerequisites.map((key) => byKey.get(key) ?? key).join(", ")}</p>
        {/if}
      </li>
    {/each}
  </ol>
  {#if failure}<p class="error" role="alert">{failure}</p>{/if}
  <button type="button" class="primary" disabled={busy || unfinished || adopted} onclick={adopt}>
    {adopted ? "Plan adopted" : "Adopt task plan"}
  </button>
</section>

<style>
  .plan { margin: 14px 0; overflow-wrap: anywhere; }
  h2 { font-size: 16px; margin: 0 0 8px; }
  li { margin: 10px 0; }
  p { margin: 4px 0; white-space: pre-wrap; }
  ol { padding-inline-start: 23px; }
  .prerequisites { color: var(--muted); font-size: 13px; }
</style>
