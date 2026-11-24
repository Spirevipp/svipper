<script lang="ts">
  import { CandidateDecision, Selection } from "../shared/comparison.ts";
  import { isUnfinished, requestJson, runRequest } from "../shared/protocol.ts";
  import type { GraphItem } from "../shared/work-graph.ts";
  import Review from "./Review.svelte";
  import { describeError, jsonBody } from "./forms.ts";

  let { root, candidates, decision, ondecision, onopen }: {
    root: string;
    candidates: readonly GraphItem[];
    decision: CandidateDecision | null;
    ondecision: (decision: CandidateDecision) => void;
    onopen: (id: string) => void;
  } = $props();
  const controls = $props.id();
  let first = $state("");
  let second = $state("");
  let picked = $state("");
  let reason = $state("");
  let busy = $state(false);
  let failure = $state("");
  let open = $state(false);
  const left = $derived(candidates.find((item) => item.id === first) ?? candidates[0]);
  const right = $derived(candidates.find((item) => item.id === second && item.id !== left?.id) ??
    candidates.find((item) => item.id !== left?.id));

  async function choose(event: SubmitEvent) {
    event.preventDefault();
    if (!left || !right || !reason.trim() || (picked !== left.id && picked !== right.id)) return;
    busy = true;
    failure = "";
    try {
      const { decision: saved } = await runRequest(requestJson(Selection, `/api/work-items/${root}/selection`, jsonBody({
        chosen: picked, passedOver: picked === left.id ? right.id : left.id, reason: reason.trim(),
      })));
      if (saved) ondecision(saved);
    } catch (error) {
      failure = describeError(error);
    } finally {
      busy = false;
    }
  }
</script>

<details class="panel comparison" bind:open>
  <summary>Compare candidates</summary>
  {#if open && left && right}
    <div class="sides selectors">
      <div>
        <label for={controls + "-left"}>First candidate</label>
        <select id={controls + "-left"} value={left.id} onchange={(event) => { first = event.currentTarget.value; picked = ""; }}>
          {#each candidates as candidate (candidate.id)}
            <option value={candidate.id} disabled={candidate.id === right.id}>{candidate.title}</option>
          {/each}
        </select>
      </div>
      <div>
        <label for={controls + "-right"}>Second candidate</label>
        <select id={controls + "-right"} value={right.id} onchange={(event) => { second = event.currentTarget.value; picked = ""; }}>
          {#each candidates as candidate (candidate.id)}
            <option value={candidate.id} disabled={candidate.id === left.id}>{candidate.title}</option>
          {/each}
        </select>
      </div>
    </div>
    <div class="sides">
      {#each [left, right] as candidate (candidate.id)}
        <Review id={candidate.id} candidate compareTitle={candidate.title}
          agentActive={candidate.run ? isUnfinished(candidate.run) : false} />
      {/each}
    </div>
    <form onsubmit={choose}>
      <label for={controls + "-winner"}>Select candidate</label>
      <select id={controls + "-winner"} required bind:value={picked} disabled={busy}>
        <option value="">Choose a candidate</option>
        <option value={left.id}>{left.title}</option>
        <option value={right.id}>{right.title}</option>
      </select>
      <label for={controls + "-reason"}>Reason</label>
      <textarea id={controls + "-reason"} rows="2" required bind:value={reason} disabled={busy}></textarea>
      <button class="primary" type="submit" disabled={busy || !picked || !reason.trim()}>Record selection</button>
      {#if failure}<p class="error" role="alert">{failure}</p>{/if}
    </form>
    {#if decision}
      <p role="status"><strong>Selected</strong> {candidates.find((item) => item.id === decision?.chosen)?.title}</p>
      <p><strong>Passed over</strong> {candidates.find((item) => item.id === decision?.passedOver)?.title}</p>
      <p>{decision.reason}</p>
      <button type="button" onclick={() => { if (decision) onopen(decision.chosen); }}>Open selected candidate</button>
    {/if}
  {/if}
</details>

<style>
  .comparison { margin: 14px 0; }
  summary { cursor: pointer; font-weight: 600; }
  .sides { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  .selectors { margin-top: 10px; }
  form { margin-top: 14px; max-width: 620px; }
  label { display: block; margin: 6px 0; }
  form button { margin-top: 8px; }
  p { overflow-wrap: anywhere; }
  @media (max-width: 640px) { .sides { grid-template-columns: 1fr; } }
</style>
