<script lang="ts">
  import { requestJson, runRequest, WorkItem } from "../shared/protocol.ts";
  import { ForkReview } from "../shared/work-nodes.ts";
  import { describeError, jsonBody } from "./forms.ts";

  let { item, items, unfinished, oncreate, onselect }: {
    item: WorkItem;
    items: readonly WorkItem[];
    unfinished: boolean;
    oncreate: (child: WorkItem) => void;
    onselect: (id: string) => void;
  } = $props();
  const children = $derived(items.filter((child) => child.node?.parentId === item.id).reverse());
  const editor = $props.id();
  let kind = $state<"task" | "candidate" | null>(null);
  let title = $state("");
  let prompt = $state("");
  let source = $state<"baseline" | "reviewed">("reviewed");
  let review = $state<ForkReview | null>(null);
  let paths = $state<string[]>([]);
  let busy = $state(false);
  let failure = $state("");

  async function refresh() {
    busy = true;
    failure = "";
    review = null;
    try {
      review = await runRequest(requestJson(ForkReview, `/api/work-items/${item.id}/changes`));
      paths = [...review.files];
    } catch (error) {
      failure = describeError(error);
    } finally {
      busy = false;
    }
  }

  function edit(next: "task" | "candidate") {
    kind = next;
    title = "";
    prompt = "";
    failure = "";
    if (next === "candidate") void refresh();
  }

  async function create(event: SubmitEvent) {
    event.preventDefault();
    if (!kind || !title.trim() || !prompt.trim()) return;
    if (kind === "candidate" && (!review?.managed || unfinished)) return;
    busy = true;
    failure = "";
    const fields = { title: title.trim(), prompt: prompt.trim() };
    const body = kind === "task" ? fields : {
      ...fields,
      source: source === "baseline" ? { kind: source } : { kind: source, head: review?.head, tree: review?.tree, paths },
    };
    try {
      const child = await runRequest(requestJson(
        WorkItem, `/api/work-items/${item.id}/${kind === "task" ? "tasks" : "candidates"}`, jsonBody(body),
      ));
      oncreate(child);
    } catch (error) {
      failure = describeError(error);
    } finally {
      busy = false;
    }
  }
</script>

<details class="panel branches">
  <summary>Tasks and candidates</summary>
  {#if children.length}
    <ul class="children">
      {#each children as child (child.id)}
        <li><button type="button" onclick={() => onselect(child.id)}>{child.title}</button>
          <span>{child.node?.kind === "task" ? "Task" : "Candidate"}</span></li>
      {/each}
    </ul>
  {/if}
  <div class="actions">
    <button type="button" disabled={busy} onclick={() => edit("task")}>Add task</button>
    <button type="button" disabled={busy || unfinished} onclick={() => edit("candidate")}>Branch from here</button>
  </div>
  {#if failure}<p class="error" role="alert">{failure}</p>{/if}
  {#if kind}
    <form onsubmit={create}>
      <label for={editor + "-title"}>{kind === "task" ? "Task title" : "Candidate title"}</label>
      <input id={editor + "-title"} required bind:value={title} disabled={busy} />
      <label for={editor + "-prompt"}>{kind === "task" ? "Task outcome" : "Candidate instructions"}</label>
      <textarea id={editor + "-prompt"} required rows="3" bind:value={prompt} disabled={busy}></textarea>
      {#if kind === "candidate"}
        {#if review?.managed}
          <label for={editor + "-source"}>Starting revision</label>
          <select id={editor + "-source"} bind:value={source} disabled={busy}>
            <option value="reviewed">Current revision and selected changes</option>
            <option value="baseline">Original baseline</option>
          </select>
          {#if source === "reviewed"}
            <p>Current revision <code>{review.head.slice(0, 12)}</code></p>
            {#if review.files.length}
              <fieldset disabled={busy}>
                <legend>Changes to include</legend>
                {#each review.files as path (path)}
                  <label class="path-option"><input type="checkbox" value={path} bind:group={paths} /><span>{path}</span></label>
                {/each}
              </fieldset>
              <details><summary>Review source diff</summary><pre>{review.diff}</pre></details>
            {/if}
            <button type="button" disabled={busy} onclick={refresh}>Refresh source</button>
          {/if}
          <p>The candidate starts with a new chat that includes recent source discussion.</p>
        {:else if review}
          <p>Branching requires a managed Work Item.</p>
        {/if}
      {/if}
      <div class="actions">
        <button type="submit" class="primary" disabled={busy || (kind === "candidate" && (!review?.managed || unfinished))}>
          {kind === "task" ? "Create task" : "Create candidate"}
        </button>
        <button type="button" disabled={busy} onclick={() => { kind = null; }}>Cancel</button>
      </div>
    </form>
  {/if}
</details>

<style>
  .branches { margin-top: 18px; }
  summary { cursor: pointer; font-weight: 600; }
  .actions, li { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .actions { margin-top: 10px; }
  .children { list-style: none; margin: 10px 0 0; padding: 0; }
  li { margin-bottom: 5px; }
  li span { color: var(--muted); font-size: 13px; }
  form { margin-top: 12px; }
  form > label { margin: 8px 0 4px; }
  fieldset { border: 1px solid var(--line); margin: 8px 0; min-width: 0; }
  .path-option { display: flex; align-items: baseline; gap: 8px; overflow-wrap: anywhere; }
  .path-option input { width: auto; }
  p { margin: 8px 0; color: var(--muted); }
  pre { max-height: 240px; overflow: auto; }
</style>
