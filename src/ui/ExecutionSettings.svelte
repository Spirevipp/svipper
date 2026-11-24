<script lang="ts">
  import { untrack } from "svelte";
  import { ExecutionState } from "../shared/execution.ts";
  import { requestJson, runRequest } from "../shared/protocol.ts";
  import { describeError, jsonBody } from "./forms.ts";

  let { execution, onupdate }: { execution: ExecutionState; onupdate: (execution: ExecutionState) => void } = $props();
  let limit = $state<number | undefined>(untrack(() => execution.limit));
  let editing = $state(false);
  let busy = $state(false);
  let message = $state("");
  let failure = $state("");
  const changed = $derived(Number.isSafeInteger(limit) && Number(limit) >= 1 && limit !== execution.limit);
  $effect(() => { if (!editing) limit = execution.limit; });

  async function save(event: SubmitEvent) {
    event.preventDefault();
    if (!changed) return;
    busy = true;
    message = "";
    failure = "";
    try {
      const next = await runRequest(requestJson(ExecutionState, "/api/execution", jsonBody({ limit })));
      onupdate(next);
      editing = false;
      message = "Execution limit saved.";
    } catch (error) {
      failure = describeError(error);
    } finally {
      busy = false;
    }
  }
</script>

<h1>Execution</h1>
<form class="panel" onsubmit={save}>
  <label for="execution-limit">Simultaneous turns</label>
  <input id="execution-limit" type="number" min="1" step="1" required bind:value={limit} disabled={busy} oninput={() => { editing = true; }} />
  <p>{execution.running.length} running · limit {execution.limit}</p>
  <button class="primary" type="submit" disabled={busy || !changed}>Save limit</button>
  {#if message}<p role="status">{message}</p>{/if}
  {#if failure}<p class="error" role="alert">{failure}</p>{/if}
</form>

<style>
  .panel { max-width: 460px; }
  input { margin-top: 6px; }
  p { color: var(--muted); }
</style>
