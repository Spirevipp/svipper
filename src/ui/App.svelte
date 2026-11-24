<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { Effect } from "effect";
  import AgentInputCard from "./AgentInput.svelte";
  import Dashboard from "./Dashboard.svelte";
  import NewWorkItem from "./NewWorkItem.svelte";
  import Providers from "./Providers.svelte";
  import Review from "./Review.svelte";
  import WorkPrerequisites from "./WorkPrerequisites.svelte";
  import WorkBranches from "./WorkBranches.svelte";
  import WorkGraph from "./WorkGraph.svelte";
  import TaskPlanReview from "./TaskPlanReview.svelte";
  import ExecutionSettings from "./ExecutionSettings.svelte";
  import { describeError, jsonBody } from "./forms.ts";
  import type { TabState } from "./entry.ts";
  import { ReplyAccepted, type AgentInput, type InputReply } from "../shared/agent-input.ts";
  import { ExecutionState } from "../shared/execution.ts";
  import { RestartState } from "../shared/restart.ts";
  import type { WorkReadiness } from "../shared/work-readiness.ts";
  import type { TaskPlan } from "../shared/task-plan.ts";
  import {
    isActive, isUnfinished, parse, requestJson, RequestError, RunResult, RunSnapshot, runRequest, WorkItem, WorkItems,
    type Output, type Run, type TurnMode,
  } from "../shared/protocol.ts";

  let { tab }: { tab: TabState } = $props();
  const initial = untrack(() => {
    // The stable browser entry can carry the previous Graph detail view across a live update.
    if (tab.view === "graph-detail") {
      tab.graphSelection = tab.selected;
      tab.view = "graph";
    }
    return tab;
  });
  const navigation = [
    { view: "new", label: "New Work Item" },
    { view: "work", label: "Work Items" },
    { view: "graph", label: "Graph" },
  ] as const;
  let items = $state<readonly WorkItem[]>([]);
  let titleQuery = $state("");
  let selected = $state(initial.selected);
  let graphSelection = $state(initial.graphSelection ?? null);
  let view = $state(initial.view);
  let draft = $state(initial.draft);
  let outputs = $state<readonly Output[]>(initial.outputs);
  let run = $state<Run | null>(initial.run);
  let inputs = $state<readonly AgentInput[]>([]);
  let readiness = $state<WorkReadiness>({ complete: false, prerequisites: [] });
  let taskPlan = $state<TaskPlan | null>(null);
  let execution = $state<ExecutionState>({ limit: 1, running: [] });
  let restart = $state<RestartState>({ pending: null, failure: null });
  let restarting = $state(false);
  let message = $state("");
  let disconnected = $state(false);
  let busy = $state(false);
  let showReview = $state(initial.showReview);
  let settingsOpen = $state(false);
  let settingsMenu: HTMLDetailsElement;
  let settingsTrigger: HTMLElement;

  const item = $derived(items.find((entry) => entry.id === selected));
  const visibleItems = $derived.by(() => {
    const query = titleQuery.toLowerCase();
    return query ? items.filter((entry) => entry.title.toLowerCase().includes(query)) : items;
  });
  const hasTurn = $derived(!!run && isUnfinished(run.status));
  const blocked = $derived(readiness.prerequisites.some((entry) => !entry.complete));
  const full = $derived(execution.running.length >= execution.limit || !!restart.pending);
  const pendingReply = $derived(inputs.find((input) => input.state !== "open"));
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
    settingsOpen = false;
    view = tab.view = next;
  }

  function dismissSettings(event: FocusEvent | PointerEvent) {
    const target = event instanceof FocusEvent ? event.relatedTarget : event.target;
    if (settingsOpen && !(target instanceof Node && settingsMenu.contains(target))) settingsOpen = false;
  }

  function handleSettingsKey(event: KeyboardEvent) {
    if (!settingsOpen || event.key !== "Escape") return;
    event.preventDefault();
    settingsOpen = false;
    settingsTrigger.focus();
  }

  function select(id: string) {
    if (selected !== id) {
      selected = tab.selected = id;
      outputs = tab.outputs = [];
      run = tab.run = null;
      inputs = [];
      readiness = { complete: false, prerequisites: [] };
      taskPlan = null;
      draft = tab.draft = "";
      showReview = tab.showReview = false;
    }
    message = "";
    setView("work");
  }

  const loadItems = () => runRequest(requestJson(WorkItems, "/api/work-items"));
  async function openItem(id: string) {
    try {
      if (!items.some((entry) => entry.id === id)) items = await loadItems();
      if (!items.some((entry) => entry.id === id)) throw new RequestError(404, "Work Item not found.");
      select(id);
    } catch (error) {
      message = describeError(error);
    }
  }
  async function refreshActive() {
    const [current, pending] = await Promise.all([
      runRequest(requestJson(ExecutionState, "/api/execution")),
      runRequest(requestJson(RestartState, "/_svipper/restart")),
    ]);
    execution = current;
    restart = pending;
  }

  function trackRun(id: string, next: Run | null) {
    const running = execution.running.filter((entry) => entry.workItemId !== id);
    if (next && isActive(next.status)) running.push(next);
    execution = { ...execution, running };
  }

  onMount(() => {
    let mounted = true;
    void loadItems().then((result) => {
      if (!mounted) return;
      items = result;
      if (!selected && result.length && view === "work") select(result[0].id);
    }).catch((error) => { if (mounted) message = describeError(error); });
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
        inputs = update.inputs;
        readiness = update.readiness;
        taskPlan = update.taskPlan;
        trackRun(id, run);
        disconnected = false;
      }).catch((error) => { if (watching) message = describeError(error); });
    });
    return () => {
      watching = false;
      stream.close();
    };
  });

  function created(item: WorkItem) {
    items = [item, ...items];
    select(item.id);
  }

  async function start(mode: TurnMode, action: "start" | "queue" = "start", draftTasks = false) {
    if (!item) return;
    const id = item.id;
    const draftAtStart = draft;
    busy = true;
    message = "";
    let next = draft.trim() || (!outputs.length ? item.prompt :
      mode === "plan" ? "Continue discussing and planning this Work Item." : "Implement the agreed change for this Work Item.");
    const stages = item.guidance;
    const proposeTasks = mode === "plan" && (draftTasks || stages?.splitting);
    if (mode === "plan") {
      const directions = [
        stages?.discussion ? "Clarify any requirements that materially affect the work." : "",
        stages?.planning ? "Describe the proposed approach and open decisions." : "",
        proposeTasks ? "When ready, use propose_work_item_tasks to save the draft tasks and prerequisites for user review. Identify common prerequisite work once. Do not start implementation." : "",
      ].filter(Boolean);
      if (directions.length) next += "\n\n" + directions.join(" ");
    }
    try {
      const { run: started } = await runRequest(requestJson(RunResult, `/api/work-items/${id}/${action}`,
        jsonBody({ prompt: next, mode, ...(proposeTasks ? { taskPlan: true } : {}) })));
      if (tab.selected !== id) return;
      if (tab.draft === draftAtStart) draft = tab.draft = "";
      run = tab.run = started;
      trackRun(id, started);
    } catch (error) {
      message = describeError(error);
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
      if (tab.selected === item.id) run = tab.run = result.run;
    } catch (error) {
      message = describeError(error);
    } finally {
      busy = false;
    }
  }

  async function reply(id: string, input: InputReply) {
    await runRequest(requestJson(ReplyAccepted, `/api/work-items/${id}/reply`, jsonBody(input)));
  }

  async function adoptPlan(id: string, plan: string) {
    const tasks = await runRequest(requestJson(WorkItems, `/api/work-items/${id}/adopt-task-plan`, jsonBody({ id: plan })));
    const known = new Set(items.map((entry) => entry.id));
    items = [...tasks.filter((entry) => !known.has(entry.id)).reverse(), ...items];
  }

  async function restartNow() {
    restarting = true;
    try {
      restart = await runRequest(requestJson(RestartState, "/_svipper/restart/now", jsonBody({})));
    } catch (error) {
      message = describeError(error);
    } finally {
      restarting = false;
    }
  }

</script>

<svelte:window onpointerdown={dismissSettings} onkeydown={handleSettingsKey} />

<div class="shell">
  <header class="topbar">
    <nav class="topbar-inner" aria-label="Main navigation">
      <button type="button" class="brand-home" aria-current={view === "dashboard" ? "page" : undefined}
        aria-label="Svipper Home" title="Go to Dashboard" onclick={() => setView("dashboard")}>
        <span class="brand">
          <span class="brand-mark" aria-hidden="true"></span>
          <strong>Svipper</strong>
        </span>
        <span class="home" aria-hidden="true"><span class="nav-icon house"></span></span>
      </button>
      <div class="nav-actions">
        {#each navigation as entry (entry.view)}
          {@const current = view === entry.view}
          <button class="nav-control" class:current aria-current={current ? "page" : undefined} onclick={() => setView(entry.view)}>
            <span class="nav-icon {entry.view}" aria-hidden="true"></span>
            {entry.label}
          </button>
        {/each}
        <details bind:this={settingsMenu} bind:open={settingsOpen} onfocusout={dismissSettings}>
          <summary class="nav-control" class:current={view === "providers" || view === "execution"} bind:this={settingsTrigger}>
            Settings <span class="chevron" aria-hidden="true"></span>
          </summary>
          <div class="settings-options">
            <button class="nav-control" class:current={view === "providers"} aria-current={view === "providers" ? "page" : undefined} onclick={() => { setView("providers"); settingsTrigger.focus(); }}>
              <span class="nav-icon providers" aria-hidden="true"></span>
              Providers
            </button>
            <button class="nav-control" class:current={view === "execution"} aria-current={view === "execution" ? "page" : undefined}
              onclick={() => { setView("execution"); settingsTrigger.focus(); }}>Execution</button>
          </div>
        </details>
      </div>
    </nav>
  </header>
  {#if restart.pending}
    <div class="restart-banner" role="status">
      <div><strong>Restart pending</strong>
        <p>{restart.pending.reason}
          {restart.pending.interrupting ? " Interrupting remaining turns." : " Current turns can finish and queued work will resume after the restart."}
        </p>
        {#if restart.pending.deadline}
          <p>Deadline {new Date(restart.pending.deadline).toLocaleString()}</p>
        {/if}
      </div>
      <button type="button" onclick={restartNow} disabled={restarting || restart.pending.interrupting}>Restart now</button>
    </div>
  {:else if restart.failure}
    <p class="restart-banner error" role="alert">{restart.failure}</p>
  {/if}

  <div class="layout" class:with-work-rail={view === "work"}>
    {#if view === "work"}
      <aside aria-label="Work Items" class="work-rail">
        <h2>Work Items</h2>
        <div class="work-filter">
          <label for="work-item-title-filter">Filter by title</label>
          <input id="work-item-title-filter" type="search" bind:value={titleQuery} />
        </div>
        {#each visibleItems as entry (entry.id)}
          <button class:current={selected === entry.id} aria-current={selected === entry.id ? "true" : undefined} onclick={() => select(entry.id)}>
            {entry.title}
          </button>
        {/each}
        <p role="status">{!items.length ? "No work items yet." : !visibleItems.length ? "No matching work items." : ""}</p>
      </aside>
    {/if}

    <main class:graph-main={view === "graph"}>
      {#if message}<p class="error" role="alert">{message}</p>{/if}
      {#if view === "graph"}
        <WorkGraph {items} selected={graphSelection}
          onselect={(id) => { graphSelection = tab.graphSelection = id; }} onopen={openItem} />
      {:else if view === "new"}
        <NewWorkItem {tab} oncreate={created} />
      {:else if view === "providers"}
        <Providers {tab} />
      {:else if view === "execution"}
        <ExecutionSettings {execution} onupdate={(state) => { execution = state; }} />
      {:else if view === "dashboard"}
        <Dashboard onopen={openItem} />
      {:else if item}
        <div class="heading">
          <div><h1>{item.title}</h1><p class="path">{item.worktree}</p></div>
          <button onclick={() => { showReview = tab.showReview = true; }}>Review changes</button>
        </div>
        {#if item.node}
          <p class="node-origin">
            {item.node.kind === "task" ? "Task" : "Candidate"} from
            <button type="button" onclick={() => select(item.node!.parentId)}>
              {items.find((entry) => entry.id === item.node?.parentId)?.title ?? "Source Work Item"}
            </button>
            <code>{item.node.revision.slice(0, 12)}</code>
          </p>
        {/if}
        <div class="status">
          <span class="run-indicator" data-state={run?.status ?? "draft"}>
            {run?.status === "waiting" ? "Waiting for input" :
              run?.status === "queued" && blocked ? "Queued · waiting for prerequisites" : run?.status ?? "draft"}
          </span>
          {#if disconnected}<span role="status">Reconnecting output…</span>{/if}
        </div>
        <section class="conversation" aria-label="Agent output">
          {#each outputGroups as entry (entry.sequence)}
            <div class="entry" class:user={entry.kind === "prompt"} class:tool={entry.kind === "tool"}>
              {#if entry.kind === "tool"}
                <strong>Tool output</strong>
              {:else if entry.kind === "prompt" || entry.kind === "text"}
                <span class="message-author">{entry.kind === "prompt" ? "You" : "Agent"}</span>
              {/if}
              <pre>{entry.text}</pre>
            </div>
          {:else}
            <div class="entry user"><span class="message-author">Your initial prompt</span><pre>{item.prompt}</pre></div>
          {/each}
        </section>
        {#if run}
          {#each inputs as input (input.id)}
            <AgentInputCard {input} runId={run.id} locked={!!pendingReply && pendingReply.id !== input.id}
              onreply={(response) => reply(item.id, response)} />
          {/each}
        {/if}
        {#if taskPlan}
          {#key taskPlan.id}
            <TaskPlanReview plan={taskPlan} unfinished={hasTurn} onadopt={(id) => adoptPlan(item.id, id)} />
          {/key}
        {/if}
        <div class="composer">
          <label for="follow-up">Follow-up prompt</label>
          <textarea id="follow-up" placeholder="Write a follow-up…" bind:value={draft} oninput={(event) => { tab.draft = event.currentTarget.value; }}></textarea>
          <div class="controls">
            <button onclick={() => start("plan")} disabled={busy || full || blocked || hasTurn || readiness.complete}>Discuss / plan</button>
            {#if !item.guidance?.splitting}
              <button onclick={() => start("plan", "start", true)} disabled={busy || full || blocked || hasTurn || readiness.complete}>Draft task plan</button>
            {/if}
            <button class="primary" onclick={() => start("build")} disabled={busy || full || blocked || hasTurn || readiness.complete}>Start implementation</button>
            {#if (full || blocked) && !hasTurn && !readiness.complete}
              <button onclick={() => start("build", "queue")} disabled={busy}>Queue implementation</button>
            {/if}
            <button class="danger" onclick={stop} disabled={busy || (run?.status !== "queued" && run?.status !== "running" && run?.status !== "waiting")}>
              {run?.status === "queued" ? "Remove from queue" : "Stop"}
            </button>
          </div>
        </div>
        {#key item.id}
          <WorkPrerequisites {item} {items} {readiness} {run}
            onupdate={(state) => { if (tab.selected === item.id) readiness = state; }} />
          <WorkBranches {item} {items} unfinished={hasTurn} oncreate={created} onselect={select} />
        {/key}
        {#if showReview}
          {#key item.id}
            <Review id={item.id} agentActive={hasTurn} candidate={item.node?.kind === "candidate"}
              onclose={() => { showReview = tab.showReview = false; }} />
          {/key}
        {/if}
      {:else}
        <section aria-label="Getting started" class="work-empty">
          <h1>Work Items</h1>
          <p>Start with an outcome. Svipper gives the work its own Git worktree.</p>
          <button class="primary" onclick={() => setView("new")}>New Work Item</button>
        </section>
      {/if}
    </main>
  </div>
</div>

<style>
  .topbar {
    border-bottom: 1px solid var(--line);
    background: var(--chrome);
  }

  .restart-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    padding: 10px var(--gutter);
    gap: 8px;
    border-bottom: 1px solid var(--outline);
    background: var(--blue-surface);
  }
  .restart-banner p { margin: 3px 0; }

  .topbar-inner {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 24px;
    max-width: 1450px;
    min-height: 65px;
    margin-inline: auto;
    padding: 9px var(--gutter);
  }

  button.brand-home, button.brand-home:enabled:hover {
    display: inline-flex;
    align-items: center;
    gap: 12px;
    padding: 5px 10px 5px 12px;
    border-color: #4c5c7c;
    border-radius: 14px;
    background: transparent;
    color: var(--muted);
    box-shadow: none;
  }

  button.brand-home:focus-visible {
    outline: none;
  }

  .brand-home:focus-visible .home {
    outline: 2px solid var(--focus);
    outline-offset: 1px;
  }

  .brand {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    color: #ccdaf8;
    letter-spacing: -.035em;
    font-size: 19px;
  }

  .brand-mark {
    display: grid;
    width: 26px;
    height: 26px;
    place-items: center;
    border: 1px solid #7095e5;
    border-radius: 7px;
    background: #222c44;
    box-shadow: 0 0 14px rgb(99 150 255 / 19%);
  }

  .brand-mark::after {
    width: 8px;
    height: 8px;
    border: 1px solid var(--blue);
    transform: rotate(45deg);
    content: "";
  }

  .nav-actions {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .nav-control {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    min-height: 36px;
    padding: 5px 11px;
    border-color: transparent;
    border-radius: 999px;
    background: transparent;
    color: var(--muted);
    font-size: 13px;
    font-weight: 560;
    white-space: nowrap;
  }

  button.nav-control:enabled:hover, summary.nav-control:hover {
    border-color: var(--outline);
    background: var(--raised);
    color: var(--blue);
    box-shadow: none;
  }

  .nav-control.current, .nav-control.current:hover {
    border-color: var(--outline);
    background: var(--blue-surface);
    color: var(--focus);
    box-shadow: 0 0 13px rgb(91 139 248 / 15%);
  }

  .home {
    display: grid;
    flex: none;
    width: 34px;
    height: 34px;
    place-items: center;
    border-radius: var(--radius);
  }

  .brand-home:hover .home {
    background: var(--raised);
    color: var(--blue);
  }

  .brand-home[aria-current="page"] .home {
    background: var(--blue-surface);
    color: var(--focus);
  }

  summary.nav-control {
    border: 1px solid transparent;
    cursor: pointer;
    list-style: none;
  }

  summary.nav-control::-webkit-details-marker {
    display: none;
  }

  .chevron {
    width: 6px;
    height: 6px;
    margin: -3px 2px 0;
    border-right: 1px solid currentColor;
    border-bottom: 1px solid currentColor;
    transform: rotate(45deg);
  }

  details[open] .chevron {
    transform: translateY(3px) rotate(225deg);
  }

  .settings-options {
    position: absolute;
    z-index: 1;
    inset-block-start: calc(100% + 6px);
    inset-inline-end: 0;
    min-width: 136px;
    padding: 5px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface);
    box-shadow: 0 8px 20px rgb(0 0 0 / 25%);
  }

  .settings-options .nav-control {
    width: 100%;
    border-radius: calc(var(--radius) - 2px);
  }

  .nav-icon {
    position: relative;
    width: 15px;
    height: 15px;
    flex: none;
  }

  .nav-icon::before, .nav-icon::after {
    position: absolute;
    content: "";
  }

  .nav-icon.house {
    width: 22px;
    height: 22px;
  }

  .nav-icon.house::before {
    top: 4px;
    left: 4px;
    width: 14px;
    height: 14px;
    border-top: 2px solid currentColor;
    border-left: 2px solid currentColor;
    transform: rotate(45deg);
  }

  .nav-icon.house::after {
    top: 9px;
    left: 4px;
    width: 14px;
    height: 12px;
    border: 2px solid currentColor;
    border-top: 0;
    border-radius: 0 0 2px 2px;
  }

  .nav-icon.work::before {
    top: 4px;
    left: 1px;
    width: 13px;
    height: 9px;
    border: 1px solid currentColor;
    border-radius: 2px;
  }

  .nav-icon.work::after {
    top: 2px;
    left: 2px;
    width: 5px;
    height: 3px;
    border: 1px solid currentColor;
    border-bottom: 0;
    border-radius: 2px 2px 0 0;
  }

  .nav-icon.new::before {
    top: 7px;
    left: 1px;
    width: 13px;
    height: 1px;
    background: currentColor;
  }

  .nav-icon.new::after {
    top: 1px;
    left: 7px;
    width: 1px;
    height: 13px;
    background: currentColor;
  }

  .nav-icon.graph::before {
    top: 3px;
    left: 6px;
    width: 4px;
    height: 4px;
    background: currentColor;
    box-shadow: -5px 7px currentColor, 5px 7px currentColor;
  }

  .nav-icon.providers::before {
    top: 4px;
    left: 3px;
    width: 9px;
    height: 8px;
    border: 1px solid currentColor;
    border-radius: 2px 2px 4px 4px;
  }

  .nav-icon.providers::after {
    top: 1px;
    left: 5px;
    width: 1px;
    height: 3px;
    background: currentColor;
    box-shadow: 4px 0, 2px 11px;
  }

  .layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    max-width: 1450px;
    min-height: calc(100dvh - 66px);
    margin-inline: auto;
  }

  .layout.with-work-rail {
    grid-template-columns: minmax(180px, 232px) minmax(0, 1fr);
  }

  .work-rail {
    padding: 25px 15px;
    border-inline-end: 1px solid var(--line);
    background: var(--rail);
  }

  .work-rail h2 {
    margin: 0 9px 10px;
    color: var(--muted);
    font-size: 13px;
    font-weight: 630;
  }

  .work-rail p {
    margin: 0 9px;
    color: var(--subtle);
    font-size: 13px;
  }

  .work-filter {
    margin: 0 9px 10px;
  }

  .work-rail button {
    width: 100%;
    margin-bottom: 5px;
    border-color: transparent;
    background: transparent;
    color: var(--muted);
    text-align: left;
    overflow-wrap: anywhere;
  }

  .work-rail button.current {
    border-color: var(--outline);
    background: var(--blue-surface);
    color: #bfd1f6;
  }

  main {
    width: min(100%, 950px);
    margin-inline: auto;
    padding: clamp(19px, 4vw, 43px) var(--gutter) 50px;
  }

  main.graph-main {
    width: 100%;
  }

  .heading {
    display: flex;
    justify-content: space-between;
    align-items: start;
    gap: 14px;
  }

  .heading h1 {
    overflow-wrap: anywhere;
  }

  .heading button {
    flex: none;
  }

  .path {
    margin: 0 0 14px;
    color: var(--subtle);
    font: 12px/1.5 var(--mono);
    overflow-wrap: anywhere;
  }

  .node-origin {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    margin: 0 0 12px;
    color: var(--muted);
    font-size: 13px;
  }

  .status {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 12px;
    margin-bottom: 14px;
    color: var(--muted);
    font-size: 12px;
  }

  .run-indicator {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 2px 8px;
    border: 1px solid var(--line);
    border-radius: 999px;
    background: var(--surface);
    color: var(--muted);
    font: 12px/1.4 var(--mono);
  }

  .run-indicator::before {
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: currentColor;
    content: "";
  }

  .run-indicator:is([data-state="starting"], [data-state="running"]) {
    border-color: var(--outline);
    color: var(--blue);
  }

  .run-indicator[data-state="completed"] {
    color: var(--mint);
  }

  .run-indicator:is([data-state="waiting"], [data-state="queued"]) {
    color: var(--lavender);
  }

  .run-indicator:is([data-state="stopping"], [data-state="stopped"], [data-state="interrupted"], [data-state="failed"]) {
    color: var(--rose);
  }

  .conversation {
    display: grid;
    align-content: start;
    gap: 10px;
    min-height: 145px;
    margin-bottom: 18px;
    padding: 13px;
    border: 1px solid var(--line);
    border-radius: var(--panel-radius);
    background: var(--inset);
  }

  .entry {
    min-width: 0;
    padding: 9px 12px;
    overflow-wrap: anywhere;
  }

  .entry.user {
    justify-self: end;
    width: fit-content;
    max-width: min(100%, 680px);
    border: 1px solid #3b4f79;
    border-radius: 10px;
    background: #242d42;
  }

  .entry.tool {
    border-inline-start: 2px solid #746391;
    background: #22212a;
    color: var(--lavender);
  }

  .entry.tool strong {
    display: block;
    margin-bottom: 4px;
    font-size: 12px;
    font-weight: 620;
  }

  .message-author {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .composer {
    padding: 12px;
    border: 1px solid var(--field-line);
    border-radius: var(--panel-radius);
    background: var(--surface);
  }

  .composer:focus-within {
    border-color: var(--outline);
  }

  .composer label {
    margin-bottom: 7px;
  }

  .composer textarea {
    display: block;
    min-height: 71px;
  }

  .controls {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 10px;
  }

  .controls .danger {
    margin-inline-start: auto;
  }

  @media (max-width: 740px) {
    .topbar-inner {
      align-items: start;
      flex-direction: column;
      gap: 8px;
    }

    .layout {
      min-height: auto;
    }

    .layout.with-work-rail {
      grid-template-columns: minmax(0, 1fr);
    }

    .work-rail {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
      padding: 9px var(--gutter);
      border-inline-end: 0;
      border-bottom: 1px solid var(--line);
    }

    .work-rail h2, .work-rail p, .work-rail button {
      margin: 0;
    }

    .work-rail button {
      width: auto;
      max-width: 100%;
    }

    .heading {
      flex-wrap: wrap;
      margin-bottom: 10px;
    }
  }
</style>
