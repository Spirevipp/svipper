<script lang="ts">
  import { isUnfinished, requestJson, runRequest, type Run, type WorkItem } from "../shared/protocol.ts";
  import { WorkReadiness } from "../shared/work-readiness.ts";
  import { describeError, jsonBody } from "./forms.ts";

  let { item, items, readiness, run, onupdate }: {
    item: WorkItem;
    items: readonly WorkItem[];
    readiness: WorkReadiness;
    run: Run | null;
    onupdate: (state: WorkReadiness) => void;
  } = $props();
  const label = $props.id();
  let selected = $state("");
  let busy = $state(false);
  let failure = $state("");
  const missing = $derived(readiness.prerequisites.filter((entry) => !entry.complete).length);
  const choices = $derived(items.filter((entry) => entry.id !== item.id &&
    !readiness.prerequisites.some((prerequisite) => prerequisite.id === entry.id)));
  const running = $derived(!!run && run.status !== "queued" && isUnfinished(run.status));
  const canEdit = $derived(!running && !readiness.complete && !busy);
  const canComplete = $derived(!running && run?.status !== "queued" && !missing && !busy);

  async function update(action: "prerequisites" | "completion", value: unknown) {
    busy = true;
    failure = "";
    try {
      onupdate(await runRequest(requestJson(WorkReadiness, `/api/work-items/${item.id}/${action}`, jsonBody(value))));
      selected = "";
    } catch (error) {
      failure = describeError(error);
    } finally {
      busy = false;
    }
  }

  const prerequisites = () => readiness.prerequisites.map((entry) => entry.id);
</script>

<details class="panel prerequisites">
  <summary>
    Prerequisites
    {#if readiness.complete}
      <span>Work Item complete</span>
    {:else if missing}
      <span>{missing} pending</span>
    {/if}
  </summary>

  {#if failure}<p class="error" role="alert">{failure}</p>{/if}
  {#if readiness.prerequisites.length}
    <ul>
      {#each readiness.prerequisites as entry (entry.id)}
        <li>
          <span>{items.find((candidate) => candidate.id === entry.id)?.title ?? entry.id}
            <small>{entry.complete ? "Complete" : "Pending"}</small>
          </span>
          <button type="button" disabled={!canEdit}
            onclick={() => update("prerequisites", { prerequisites: prerequisites().filter((id) => id !== entry.id) })}>
            Remove
          </button>
        </li>
      {/each}
    </ul>
  {/if}
  {#if choices.length && !readiness.complete}
    <label for={label}>Add a prerequisite</label>
    <div class="controls">
      <select id={label} bind:value={selected} disabled={!canEdit}>
        <option value="">Choose a Work Item</option>
        {#each choices as choice (choice.id)}
          <option value={choice.id}>{choice.title}</option>
        {/each}
      </select>
      <button type="button" disabled={!selected || !canEdit}
        onclick={() => update("prerequisites", { prerequisites: [...prerequisites(), selected] })}>Add</button>
    </div>
  {/if}
  <button type="button" disabled={readiness.complete ? busy : !canComplete}
    onclick={() => update("completion", { complete: !readiness.complete })}>
    {readiness.complete ? "Reopen Work Item" : "Mark Work Item complete"}
  </button>
</details>

<style>
  .prerequisites { margin-top: 18px; }
  summary { cursor: pointer; font-weight: 600; }
  summary span { margin-inline-start: 8px; color: var(--muted); font-weight: 400; }
  details[open] summary { margin-bottom: 12px; }
  ul { list-style: none; padding: 0; margin: 0 0 10px; }
  li, .controls { display: flex; align-items: center; gap: 8px; }
  li { justify-content: space-between; margin: 5px 0; }
  li span { overflow-wrap: anywhere; }
  li small { display: block; color: var(--muted); }
  .controls { margin: 4px 0 10px; }
  .controls select { flex: 1; min-width: 0; }
</style>
