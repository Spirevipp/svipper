<script lang="ts">
  import { onMount } from "svelte";
  import { Changes, Release, requestJson, runRequest } from "../shared/protocol.ts";
  import { BuildState } from "../shared/workspace.ts";
  import { Schema } from "effect";
  import { describeError, jsonBody } from "./forms.ts";

  let { id, agentActive, onclose }: { id: string; agentActive: boolean; onclose: () => void } = $props();
  let changes = $state<typeof Changes.Type | null>(null);
  let result = $state<BuildState>({ build: null, canApply: false });
  let failure = $state("");
  let busy = $state(false);
  const endpoint = $derived("/api/work-items/" + id);
  const build = $derived(result.build);
  const reviewed = $derived(changes?.tree === build?.tree);
  const Applied = Schema.Struct({ release: Release });

  const buildStatus = () => runRequest(requestJson(BuildState, endpoint + "/build"));
  async function refresh() {
    failure = "";
    try {
      [changes, result] = await Promise.all([
        runRequest(requestJson(Changes, endpoint + "/changes")), buildStatus(),
      ]);
    } catch (error) {
      failure = describeError(error);
    }
  }

  onMount(() => {
    void refresh();
    const interval = setInterval(() => {
      if (build?.status === "building") void buildStatus().then((value) => { result = value; }).catch((error) => { failure = describeError(error); });
    }, 650);
    return () => clearInterval(interval);
  });

  async function check() {
    if (!changes) return;
    failure = "";
    busy = true;
    try {
      result = await runRequest(requestJson(BuildState, endpoint + "/build", jsonBody({ tree: changes.tree })));
    } catch (error) {
      failure = describeError(error);
    } finally {
      busy = false;
    }
  }

  async function apply() {
    if (!changes) return;
    failure = "";
    busy = true;
    try {
      await runRequest(requestJson(Applied, endpoint + "/apply", jsonBody({ tree: changes.tree })));
      result = await buildStatus();
    } catch (error) {
      failure = describeError(error);
    } finally {
      busy = false;
    }
  }
</script>

<section class="panel review-panel" aria-label="Review changes">
  <div class="top"><h2>Review changes</h2><button onclick={onclose}>Close review</button></div>
  {#if failure}<p class="error" role="alert">{failure}</p>{/if}
  <button onclick={refresh} disabled={busy}>Refresh changes</button>
  {#if changes}
    <pre>{changes.status || "Clean worktree"}</pre>
    {#if changes.diff}<pre>{changes.diff}</pre>{/if}
    {#if result.canApply}
      <button onclick={check} disabled={busy || agentActive || build?.status === "building" || build?.status === "applied" || !changes.diff}>Check and build</button>
      {#if build?.status === "ready"}
        <button class="primary" onclick={apply} disabled={busy || agentActive || !reviewed}>Accept and apply</button>
      {/if}
      {#if build}
        <p role="status">{build.status === "building" ? "Checking…" : build.message}</p>
        {#if build.status === "ready" && !reviewed}<p>Review and build the current changes.</p>{/if}
        {#if build.log}<details open={build.status === "failed"}><summary>Build output</summary><pre>{build.log}</pre></details>{/if}
      {/if}
    {/if}
  {/if}
</section>

<style>
  .review-panel {
    margin-top: 22px;
  }

  .top {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: start;
    gap: 10px;
  }

  h2 {
    margin: 0 0 10px;
    font-size: 19px;
  }

  button {
    margin-bottom: 7px;
  }

  pre {
    margin: 8px 0;
    padding: 10px 12px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--inset);
  }

  summary {
    color: var(--blue);
    cursor: pointer;
  }
</style>
