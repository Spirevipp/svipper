<script lang="ts">
  import { onMount } from "svelte";
  import { Changes, Release, requestJson, runRequest } from "../shared/protocol.ts";
  import { BuildState } from "../shared/workspace.ts";
  import { Schema } from "effect";
  import { PreviewState, Selection, type CandidateDecision, type CandidatePreview } from "../shared/comparison.ts";
  import { describeError, jsonBody } from "./forms.ts";

  let { id, agentActive, candidate = false, compareTitle, onclose }: {
    id: string; agentActive: boolean; candidate?: boolean; compareTitle?: string; onclose?: () => void;
  } = $props();
  let changes = $state<typeof Changes.Type | null>(null);
  let preview = $state<CandidatePreview | null>(null);
  let decision = $state<CandidateDecision | null>(null);
  let result = $state<BuildState>({ build: null, canApply: false });
  let failure = $state("");
  let busy = $state(false);
  let restartMinutes = $state<number | undefined>(undefined);
  const deadlineLabel = $props.id();
  const endpoint = $derived("/api/work-items/" + id);
  const build = $derived(result.build);
  const reviewed = $derived(changes?.tree === build?.tree);
  const integrate = $derived(candidate && !compareTitle && decision?.chosen === id);
  const Applied = Schema.Struct({ release: Release });

  const buildStatus = () => runRequest(requestJson(BuildState, endpoint + "/build"));
  async function refresh() {
    failure = "";
    try {
      const [nextChanges, nextResult, nextPreview, selection] = await Promise.all([
        runRequest(requestJson(Changes, endpoint + "/changes" + (compareTitle ? "?compare=baseline" : ""))), buildStatus(),
        candidate ? runRequest(requestJson(PreviewState, endpoint + "/preview")) : undefined,
        candidate && !compareTitle ? runRequest(requestJson(Selection, endpoint + "/selection")) : undefined,
      ]);
      changes = nextChanges;
      result = nextResult;
      preview = nextPreview?.preview ?? null;
      decision = selection?.decision ?? null;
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
      result = await runRequest(requestJson(BuildState, endpoint + "/build", jsonBody({
        tree: changes.tree, ...(integrate ? { integrate: true } : {}),
      })));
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
      const restartAt = build?.restartRequired && restartMinutes && restartMinutes > 0
        ? Date.now() + Math.round(restartMinutes * 60_000) : undefined;
      await runRequest(requestJson(Applied, endpoint + "/apply", jsonBody({
        tree: changes.tree, ...(restartAt === undefined ? {} : { restartAt }),
      })));
      result = await buildStatus();
    } catch (error) {
      failure = describeError(error);
    } finally {
      busy = false;
    }
  }

  async function launchPreview(stop = false) {
    if (!changes) return;
    failure = "";
    busy = true;
    try {
      const reply = await runRequest(requestJson(PreviewState, endpoint + (stop ? "/preview/stop" : "/preview"),
        jsonBody(stop ? {} : { tree: changes.tree })));
      preview = reply.preview;
    } catch (error) {
      failure = describeError(error);
    } finally {
      busy = false;
    }
  }
</script>

<section class="panel review-panel" aria-label={compareTitle ?? "Review changes"}>
  <div class="top"><h2>{compareTitle ?? "Review changes"}</h2>{#if onclose}<button onclick={onclose}>Close review</button>{/if}</div>
  {#if failure}<p class="error" role="alert">{failure}</p>{/if}
  <button onclick={refresh} disabled={busy}>Refresh changes</button>
  {#if changes}
    {#if compareTitle}
      <details><summary>Changes from Work Item baseline</summary><pre>{changes.diff || "No changes from the baseline."}</pre></details>
    {:else}
      <pre>{changes.status || "Clean worktree"}</pre>
      {#if changes.diff}<pre>{changes.diff}</pre>{/if}
    {/if}
    {#if result.canApply}
      <button onclick={check} disabled={busy || agentActive || build?.status === "building" || build?.status === "applied" || (!candidate && !changes.diff)}>
        {integrate ? "Check integrated candidate" : "Check and build"}
      </button>
      {#if build?.status === "ready" && !compareTitle && (!candidate || (integrate && build.target))}
        {#if build.restartRequired}
          <label for={deadlineLabel}>Restart deadline in minutes (optional)</label>
          <input id={deadlineLabel} type="number" min="1" step="1" bind:value={restartMinutes} />
        {/if}
        <button class="primary" onclick={apply} disabled={busy || agentActive || !reviewed}>
          {build.restartRequired ? "Schedule restart" : "Accept and apply"}
        </button>
      {/if}
      {#if build}
        <p role="status">{build.status === "building" ? "Checking…" : build.message}</p>
        {#if build.target}<p>Integration target <code>{build.target}</code></p>{/if}
        {#if build.status === "ready" && !reviewed}<p>Review and build the current changes.</p>{/if}
        {#if build.log}<details open={build.status === "failed"}><summary>Build output</summary><pre>{build.log}</pre></details>{/if}
      {/if}
    {/if}
    {#if candidate}
      {#if preview}
        <button type="button" onclick={() => launchPreview(true)} disabled={busy}>Stop preview</button>
        <a href={preview.url} target="_blank" rel="noopener noreferrer">Open preview</a>
        <iframe title={compareTitle ? "Preview of " + compareTitle : "Candidate preview"} src={preview.url}></iframe>
      {:else if build?.status === "ready" || build?.status === "applied"}
        <button type="button" onclick={() => launchPreview()} disabled={busy || agentActive || !reviewed}>Start preview</button>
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

  iframe { width: 100%; min-height: 430px; border: 1px solid var(--line); border-radius: var(--radius); display: block; }

  summary {
    color: var(--blue);
    cursor: pointer;
  }
</style>
