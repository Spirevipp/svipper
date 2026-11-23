<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { Effect } from "effect";
  import type { TabState } from "./entry.ts";
  import {
    Changes, isActive, parse, requestJson, RequestError, RunResult, RunSnapshot, runRequest, WorkItem, WorkItems,
    type Output, type Run,
  } from "../shared/protocol.ts";

  let { tab }: { tab: TabState } = $props();
  const initial = untrack(() => tab);
  let items = $state<readonly WorkItem[]>([]);
  let selected = $state(initial.selected);
  let view = $state(initial.view);
  let draft = $state(initial.draft);
  let outputs = $state<readonly Output[]>(initial.outputs);
  let run = $state<Run | null>(initial.run);
  let active = $state<Run | null>(null);
  let message = $state("");
  let disconnected = $state(false);
  let busy = $state(false);
  let title = $state(initial.newItem.title);
  let worktree = $state(initial.newItem.worktree);
  let prompt = $state(initial.newItem.prompt);
  let changes = $state<typeof Changes.Type | null>(null);

  const item = $derived(items.find((entry) => entry.id === selected));
  const outputGroups = $derived.by(() => {
    const groups: Output[] = [];
    for (const entry of outputs) {
      const last = groups.at(-1);
      if (last && entry.kind === "text" && last.kind === "text" && last.runId === entry.runId) {
        groups[groups.length - 1] = { ...last, text: last.text + entry.text };
      } else {
        groups.push(entry);
      }
    }
    return groups;
  });

  function setView(next: TabState["view"]) {
    view = tab.view = next;
  }

  function select(id: string) {
    if (selected !== id) {
      selected = tab.selected = id;
      outputs = tab.outputs = [];
      run = tab.run = null;
      draft = tab.draft = "";
      changes = null;
    }
    message = "";
    setView("work");
  }

  function describe(error: unknown) {
    return error instanceof Error ? error.message : "The request failed.";
  }

  const loadItems = () => runRequest(requestJson(WorkItems, "/api/work-items"));
  async function refreshActive() {
    active = (await runRequest(requestJson(RunResult, "/api/active"))).run;
  }

  function body(value: unknown): RequestInit {
    return { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value) };
  }

  onMount(() => {
    let mounted = true;
    void loadItems().then((result) => {
      if (!mounted) return;
      items = result;
      if (!selected && result.length && view === "work") select(result[0].id);
    }).catch((error) => { if (mounted) message = describe(error); });
    const timer = setInterval(() => { void refreshActive().catch(() => {}); }, 1200);
    void refreshActive().catch(() => {});
    return () => {
      mounted = false;
      clearInterval(timer);
    };
  });

  $effect(() => {
    const id = selected;
    if (!id) return;
    const after = tab.outputs.at(-1)?.sequence ?? 0;
    const stream = new EventSource(`/api/work-items/${id}/events?after=${after}`);
    let watching = true;
    stream.onopen = () => { disconnected = false; };
    stream.onerror = () => { disconnected = true; };
    stream.addEventListener("unavailable", () => { disconnected = true; });
    stream.addEventListener("update", (event: MessageEvent<string>) => {
      void runRequest(Effect.try({
        try: () => JSON.parse(event.data) as unknown,
        catch: () => new RequestError(502, "Invalid live update."),
      }).pipe(Effect.flatMap((data) => parse(RunSnapshot, data)))).then((update) => {
        if (!watching) return;
        const last = tab.outputs.at(-1)?.sequence ?? 0;
        tab.outputs.push(...update.outputs.filter((entry) => entry.sequence > last));
        outputs = [...tab.outputs];
        run = tab.run = update.run;
        if (run && isActive(run.status)) active = run;
        else if (active?.workItemId === id) active = null;
        disconnected = false;
      }).catch((error) => { if (watching) message = describe(error); });
    });
    return () => {
      watching = false;
      stream.close();
    };
  });

  async function createItem(event: SubmitEvent) {
    event.preventDefault();
    busy = true;
    message = "";
    try {
      const created = await runRequest(requestJson(WorkItem, "/api/work-items", body({
        title: title.trim(), worktree: worktree.trim(), prompt: prompt.trim(),
      })));
      items = [created, ...items];
      title = prompt = worktree = "";
      tab.newItem = { title, prompt, worktree };
      select(created.id);
    } catch (error) {
      message = describe(error);
    } finally {
      busy = false;
    }
  }

  async function start() {
    if (!item) return;
    busy = true;
    message = "";
    const next = draft.trim() || (!outputs.length ? item.prompt : "");
    if (!next) { busy = false; return; }
    try {
      const { run: started } = await runRequest(requestJson(RunResult, `/api/work-items/${item.id}/start`, body({ prompt: next })));
      draft = tab.draft = "";
      run = tab.run = started;
      if (started && isActive(started.status)) active = started;
    } catch (error) {
      message = describe(error);
    } finally {
      busy = false;
    }
  }

  async function stop() {
    if (!item) return;
    busy = true;
    message = "";
    try {
      const result = await runRequest(requestJson(RunResult, `/api/work-items/${item.id}/stop`, { method: "POST" }));
      run = tab.run = result.run;
    } catch (error) {
      message = describe(error);
    } finally {
      busy = false;
    }
  }

  async function inspectChanges() {
    if (!item) return;
    message = "";
    try {
      changes = await runRequest(requestJson(Changes, `/api/work-items/${item.id}/changes`));
    } catch (error) {
      message = describe(error);
    }
  }
</script>

<div class="shell">
  <header>
    <strong>Svipper</strong>
    <nav aria-label="Main navigation">
      <button class:current={view === "dashboard"} onclick={() => setView("dashboard")}>Dashboard</button>
      <button class:current={view === "work"} onclick={() => setView("work")}>Work Items</button>
      <button class:current={view === "new"} onclick={() => setView("new")}>New Work Item</button>
    </nav>
  </header>

  <div class="layout">
    <aside aria-label="Work Items">
      <h2>Work Items</h2>
      {#each items as entry (entry.id)}
        <button class:current={selected === entry.id && view === "work"} onclick={() => select(entry.id)}>{entry.title}</button>
      {:else}
        <p>No work items yet.</p>
      {/each}
    </aside>

    <main>
      {#if message}<p class="error" role="alert">{message}</p>{/if}
      {#if view === "new"}
        <form onsubmit={createItem}>
          <h1>New Work Item</h1>
          <label>Title<input required bind:value={title} oninput={(event) => { tab.newItem.title = event.currentTarget.value; }} /></label>
          <label>Git worktree path<input required bind:value={worktree} oninput={(event) => { tab.newItem.worktree = event.currentTarget.value; }} placeholder="/absolute/path/to/worktree" /></label>
          <label>Prompt<textarea rows="5" required bind:value={prompt} oninput={(event) => { tab.newItem.prompt = event.currentTarget.value; }}></textarea></label>
          <button class="primary" type="submit" disabled={busy}>Save Work Item</button>
        </form>
      {:else if view === "dashboard"}
        <h1>Dashboard</h1>
        {#if active}
          <p>An agent turn is {active.status}.</p>
          <button onclick={() => select(active!.workItemId)}>Open active Work Item</button>
        {:else}
          <p>No active agent turn.</p>
        {/if}
      {:else if item}
        <div class="heading">
          <div><h1>{item.title}</h1><p class="path">{item.worktree}</p></div>
          <button onclick={inspectChanges}>Inspect Git changes</button>
        </div>
        <div class="status">
          <span>{run?.status ?? "draft"}</span>
          {#if disconnected}<span role="status">Reconnecting output…</span>{/if}
        </div>
        <section class="conversation" aria-label="Agent output">
          {#each outputGroups as entry (entry.sequence)}
            <div class="entry" class:user={entry.kind === "prompt"} class:tool={entry.kind === "tool"}>
              {#if entry.kind === "prompt"}<strong>You</strong>{/if}
              {#if entry.kind === "tool"}<strong>Tool output</strong>{/if}
              <pre>{entry.text}</pre>
            </div>
          {:else}
            <div class="entry user"><strong>Initial prompt</strong><pre>{item.prompt}</pre></div>
          {/each}
        </section>
        <label>Follow-up prompt
          <textarea placeholder="Write a follow-up…" bind:value={draft} oninput={(event) => { tab.draft = event.currentTarget.value; }}></textarea>
        </label>
        <div class="controls">
          <button class="primary" onclick={start} disabled={busy || !!active || (!!outputs.length && !draft.trim())}>Start</button>
          <button onclick={stop} disabled={busy || run?.status !== "running"}>Stop</button>
        </div>
        {#if changes}
          <section class="changes" aria-label="Git changes">
            <div class="heading"><h2>Git changes</h2><button onclick={() => { changes = null; }}>Close</button></div>
            <pre>{changes.status || "Clean worktree"}</pre>
            {#if changes.diff}<pre>{changes.diff}</pre>{/if}
          </section>
        {/if}
      {:else}
        <h1>Work Items</h1>
        <button class="primary" onclick={() => setView("new")}>New Work Item</button>
      {/if}
    </main>
  </div>
</div>

<style>
  .shell { min-height: 100vh; background: #f8f7f2; color: #242b25; font: 15px/1.5 system-ui, sans-serif; }
  header { display: flex; align-items: center; gap: 28px; padding: 10px 26px; min-height: 49px; background: #263a33; color: #f1f7f0; }
  header strong { font-size: 19px; letter-spacing: -.04em; }
  nav { display: flex; flex-wrap: wrap; gap: 7px; }
  button { cursor: pointer; padding: 7px 12px; border: 1px solid #aab4a9; border-radius: 6px; background: #fff; color: #29362e; font: inherit; }
  button:disabled { opacity: .5; cursor: default; }
  nav button { border-color: transparent; background: transparent; color: inherit; }
  nav button.current { background: #466256; }
  .layout { display: grid; grid-template-columns: minmax(175px, 235px) minmax(0, 1fr); min-height: calc(100vh - 69px); }
  aside { padding: 20px 16px; background: #efeee6; border-right: 1px solid #dadbd1; }
  aside h2 { margin: 0 0 12px; font-size: 14px; }
  aside button { width: 100%; text-align: left; margin-bottom: 5px; background: transparent; border-color: transparent; overflow-wrap: anywhere; }
  aside button.current { background: #dbe7dc; border-color: #bbcabc; }
  aside p { font-size: 13px; color: #576057; }
  main { width: min(850px, 100%); box-sizing: border-box; padding: 25px 34px 40px; }
  h1 { font-size: clamp(24px, 3vw, 32px); line-height: 1.2; margin: 0 0 13px; letter-spacing: -.03em; }
  h2 { font-size: 19px; }
  .heading { display: flex; gap: 10px; align-items: start; justify-content: space-between; }
  .path { color: #59665d; font: 12px/1.5 ui-monospace, monospace; margin: 0 0 14px; overflow-wrap: anywhere; }
  .status { display: flex; gap: 12px; font-size: 12px; margin-bottom: 10px; color: #355446; }
  .status span:first-child { background: #dfeae0; border-radius: 5px; padding: 1px 6px; }
  .conversation { min-height: 150px; border: 1px solid #d8dacf; padding: 14px; border-radius: 9px; background: #fffefa; margin-bottom: 18px; }
  .entry { padding: 9px 12px; margin: 0 0 7px; overflow-wrap: anywhere; }
  .entry.user { background: #eaf1e9; border-radius: 6px; }
  .entry.tool { border-left: 2px solid #bfcbbd; color: #495d51; }
  .entry strong { font-size: 12px; }
  pre { font: 13px/1.55 ui-monospace, monospace; white-space: pre-wrap; overflow-wrap: anywhere; margin: 2px 0; }
  label { display: grid; gap: 5px; margin-bottom: 12px; font-size: 14px; font-weight: 600; }
  input, textarea { background: #fff; border: 1px solid #c5cbc2; border-radius: 6px; padding: 9px; font: inherit; font-weight: 400; min-width: 0; }
  textarea { resize: vertical; }
  form { max-width: 580px; }
  .primary { background: #385a48; border-color: #385a48; color: white; }
  .controls { display: flex; gap: 8px; }
  .error { padding: 10px 12px; background: #fce8e4; border-left: 3px solid #a54a3b; }
  .changes { margin-top: 22px; padding: 14px; border: 1px solid #d8dacf; border-radius: 6px; }
  .changes h2 { margin: 0 0 10px; }
  @media (max-width: 620px) {
    header { padding: 10px 14px; gap: 10px; }
    .layout { grid-template-columns: 1fr; }
    aside { padding: 8px 12px; border-right: 0; border-bottom: 1px solid #dadbd1; }
    aside h2 { margin-bottom: 2px; }
    aside button { width: auto; }
    main { padding: 17px; }
  }
</style>
