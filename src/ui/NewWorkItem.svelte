<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { requestJson, runRequest, WorkItem } from "../shared/protocol.ts";
  import { Repository, WorkspaceDefaults } from "../shared/workspace.ts";
  import SearchSelect from "./SearchSelect.svelte";
  import type { TabState } from "./entry.ts";
  import { describeError, jsonBody } from "./forms.ts";

  let { tab, oncreate }: { tab: TabState; oncreate: (item: WorkItem) => void } = $props();
  const initial = untrack(() => tab.newItem);
  let title = $state(initial.title);
  let repository = $state(initial.repository);
  let branch = $state(initial.branch);
  let prompt = $state(initial.prompt);
  let guidance = $state({ ...(initial.guidance ?? { discussion: true, planning: true, splitting: true }) });
  $effect(() => { tab.newItem.guidance = { ...guidance }; });
  let branches = $state<readonly string[]>([]);
  let loaded = $state("");
  let busy = $state(false);
  let message = $state("");
  const branchOptions = $derived(branches.map((name) => ({
    value: name, label: name === "refs/svipper/accepted" ? "Accepted Svipper revision" : name, keywords: name,
  })));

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
    if (loaded !== repository || !branches.includes(branch)) return;
    busy = true;
    message = "";
    try {
      const item = await runRequest(requestJson(WorkItem, "/api/work-items", jsonBody({
        title: title.trim(), repository, branch, prompt: prompt.trim(), guidance: { ...guidance },
      })));
      tab.newItem = { title: "", repository, branch, prompt: "", guidance: { ...guidance } };
      oncreate(item);
    } catch (error) {
      message = describeError(error);
    } finally {
      busy = false;
    }
  }
</script>

<h1>New Work Item</h1>
<form class="panel" onsubmit={submit}>
  {#if message}<p class="error" role="alert">{message}</p>{/if}
  <label>Title<input required bind:value={title} oninput={(event) => { tab.newItem.title = event.currentTarget.value; }} /></label>
  <label>Git repository<input required bind:value={repository}
    oninput={(event) => { tab.newItem.repository = event.currentTarget.value; }} /></label>
  {#if loaded !== repository || !branches.length}
    <button type="button" onclick={loadBranches} disabled={busy || !repository.trim()}>Load branches</button>
  {:else}
    <div class="branch-field">
      <SearchSelect label="Base branch" value={branch} placeholder="Select a base branch" options={branchOptions}
        disabled={busy} onselect={(value) => { branch = tab.newItem.branch = value; }} />
    </div>
  {/if}
  <label>Prompt<textarea rows="5" required bind:value={prompt} oninput={(event) => { tab.newItem.prompt = event.currentTarget.value; }}></textarea></label>
  <fieldset class="guidance">
    <legend>Guided intake</legend>
    <label><input type="checkbox" bind:checked={guidance.discussion} /> Discuss requirements</label>
    <label><input type="checkbox" bind:checked={guidance.planning} /> Plan the approach</label>
    <label><input type="checkbox" bind:checked={guidance.splitting} /> Propose tasks and prerequisites</label>
  </fieldset>
  <button class="primary" type="submit" disabled={busy || loaded !== repository || !branch}>Create Work Item</button>
</form>

<style>
  form {
    max-width: 650px;
  }

  button[type="button"] {
    margin-bottom: 14px;
  }

  .branch-field {
    margin-bottom: 14px;
  }

  .guidance { margin: 10px 0; border: 1px solid var(--line); }
  .guidance label { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
  .guidance input { width: auto; }
</style>
