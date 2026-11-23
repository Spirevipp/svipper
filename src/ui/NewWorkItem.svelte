<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { requestJson, runRequest, WorkItem } from "../shared/protocol.ts";
  import { Repository, WorkspaceDefaults } from "../shared/workspace.ts";
  import type { TabState } from "./entry.ts";
  import { describeError, jsonBody } from "./forms.ts";

  let { tab, oncreate }: { tab: TabState; oncreate: (item: WorkItem) => void } = $props();
  const initial = untrack(() => tab.newItem);
  let title = $state(initial.title);
  let repository = $state(initial.repository);
  let branch = $state(initial.branch);
  let prompt = $state(initial.prompt);
  let branches = $state<readonly string[]>([]);
  let loaded = $state("");
  let busy = $state(false);
  let message = $state("");

  async function loadBranches() {
    if (!repository.trim()) return;
    busy = true;
    message = "";
    try {
      const path = repository.trim();
      const info = await runRequest(requestJson(Repository, "/api/repository", jsonBody({ repository: path })));
      if (repository.trim() !== path) return;
      branches = info.branches;
      branch = tab.newItem.branch = branches.includes(branch) ? branch : info.defaultBranch ?? "";
      repository = tab.newItem.repository = loaded = info.root;
      if (!branch) message = "This repository needs a local branch with a commit.";
    } catch (error) {
      message = describeError(error);
      loaded = "";
    } finally {
      busy = false;
    }
  }

  onMount(() => {
    void (async () => {
      if (!repository) {
        try {
          repository = tab.newItem.repository = (await runRequest(requestJson(WorkspaceDefaults, "/api/workspace"))).repository;
        } catch (error) {
          message = describeError(error);
          return;
        }
      }
      await loadBranches();
    })();
  });

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (loaded !== repository) return;
    busy = true;
    message = "";
    try {
      const item = await runRequest(requestJson(WorkItem, "/api/work-items", jsonBody({
        title: title.trim(), repository, branch, prompt: prompt.trim(),
      })));
      tab.newItem = { title: "", repository, branch, prompt: "" };
      oncreate(item);
    } catch (error) {
      message = describeError(error);
    } finally {
      busy = false;
    }
  }
</script>

<form onsubmit={submit}>
  <h1>New Work Item</h1>
  {#if message}<p class="error" role="alert">{message}</p>{/if}
  <label>Title<input required bind:value={title} oninput={(event) => { tab.newItem.title = event.currentTarget.value; }} /></label>
  <label>Git repository<input required bind:value={repository}
    oninput={(event) => { tab.newItem.repository = event.currentTarget.value; }} /></label>
  {#if loaded !== repository || !branches.length}
    <button type="button" onclick={loadBranches} disabled={busy || !repository.trim()}>Load branches</button>
  {:else}
    <label>Base branch<select required bind:value={branch} onchange={(event) => { tab.newItem.branch = event.currentTarget.value; }}>
      {#each branches as name (name)}<option value={name}>{name === "refs/svipper/accepted" ? "Accepted Svipper revision" : name}</option>{/each}
    </select></label>
  {/if}
  <label>Prompt<textarea rows="5" required bind:value={prompt} oninput={(event) => { tab.newItem.prompt = event.currentTarget.value; }}></textarea></label>
  <button class="primary" type="submit" disabled={busy || loaded !== repository || !branch}>Create Work Item</button>
</form>

<style>
  form { max-width: 580px; }
  h1 { margin: 0 0 14px; font-size: clamp(24px, 3vw, 32px); line-height: 1.2; letter-spacing: -.03em; }
  label { display: grid; font-weight: 600; gap: 6px; margin: 12px 0; }
  button, input, select, textarea { background: #fff; border: 1px solid #aab4a9; border-radius: 6px; padding: 7px 10px; font: inherit; color: #29362e; }
  button { cursor: pointer; }
  button:disabled { opacity: .5; cursor: default; }
  .primary { background: #385a48; border-color: #385a48; color: white; }
  .error { background: #fce8e4; border-left: 3px solid #a54a3b; padding: 8px; }
</style>
