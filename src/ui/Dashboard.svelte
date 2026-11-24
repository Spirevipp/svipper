<script lang="ts">
  import { onMount } from "svelte";
  import { DashboardActivity, type DashboardRun } from "../shared/agent-activity.ts";
  import { requestJson, runRequest } from "../shared/protocol.ts";
  import { describeError } from "./forms.ts";

  let { onopen }: { onopen: (id: string) => void } = $props();
  let activity = $state<DashboardActivity | null>(null);
  let failure = $state("");
  const pending = $derived(activity?.needsInput ?? []);
  const active = $derived(activity?.active && !pending.some((run) => run.id === activity?.active?.id) ? [activity.active] : []);
  const agentTypes = { build: "Work task", plan: "Discussion", unknown: "Agent" } as const;
  const sections: { id: string; title: string; empty: string; runs: readonly (DashboardRun & { requests?: readonly string[] })[] }[] = $derived([
    { id: "needs-input", title: "Needs Input", empty: "No agents need input.", runs: pending },
    { id: "running", title: "Running Agents", empty: "No agents running.", runs: active },
    ...(activity?.queued.length ? [{ id: "queued", title: "Queued Work", empty: "", runs: activity.queued }] : []),
    { id: "recent", title: "Recent Agents", empty: "No finished turns yet.", runs: activity?.recent ?? [] },
  ]);

  onMount(() => {
    let mounted = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const next = await runRequest(requestJson(DashboardActivity, "/api/agent-activity"));
        if (!mounted) return;
        activity = next;
        failure = "";
      } catch (error) {
        if (mounted) failure = describeError(error);
      } finally {
        if (mounted) timer = setTimeout(refresh, 1200);
      }
    }
    void refresh();
    return () => {
      mounted = false;
      clearTimeout(timer);
    };
  });
</script>

<h1>Dashboard</h1>
{#if failure}
  <p class="error" role="alert">{activity ? "Showing last known activity. " : "Could not load agent activity. "}{failure}</p>
{:else if !activity}
  <p class="empty" role="status">Loading agent activity…</p>
{/if}
<div class="overview">
  {#each sections as section (section.id)}
    <section class="panel" class:recent={section.id === "recent"} aria-labelledby={`dashboard-${section.id}`}>
      <h2 id={`dashboard-${section.id}`}>{section.title}</h2>
      {#if section.runs.length}
        <ul class="agent-list">
          {#each section.runs as run (run.id)}
            <li data-agent-type={run.mode ?? "unknown"}>
              <button type="button" class="agent-row" onclick={() => onopen(run.workItemId)}>
                <span class="agent-title">{run.title}</span>
                <span class="agent-meta">
                  <span class="agent-type">{agentTypes[run.mode ?? "unknown"]}</span>
                  <span class="agent-status">{run.status}</span>
                </span>
              </button>
              {#if run.requests?.length}
                <ul class="requests">
                  {#each run.requests as request}<li>{request}</li>{/each}
                </ul>
              {/if}
            </li>
          {/each}
        </ul>
      {:else if activity}
        <p class="empty">{section.empty}</p>
      {/if}
    </section>
  {/each}
</div>

<style>
  .overview {
    display: grid;
    gap: 14px;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 290px), 1fr));
  }

  .recent {
    grid-column: 1 / -1;
  }

  h2 {
    margin: 0 0 10px;
    font-size: 16px;
    font-weight: 650;
  }

  .empty {
    color: var(--muted);
    font-size: 14px;
  }

  section .empty {
    margin: 0;
  }

  .agent-list, .requests {
    display: grid;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .agent-list > li {
    --agent-color: var(--muted);
    min-width: 0;
    border: 1px solid var(--line);
    border-inline-start: 3px solid var(--agent-color);
    border-radius: var(--radius);
    background: var(--inset);
  }

  .agent-list > li[data-agent-type="build"] { --agent-color: var(--blue); }
  .agent-list > li[data-agent-type="plan"] { --agent-color: var(--lavender); }

  .agent-row {
    display: flex;
    width: 100%;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 4px 14px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--text);
    text-align: start;
  }

  .agent-title {
    min-width: 0;
    font-weight: 600;
    overflow-wrap: anywhere;
  }

  .agent-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    font-size: 12px;
  }

  .agent-type { color: var(--agent-color); }
  .agent-status { color: var(--muted); text-transform: capitalize; }

  .requests {
    padding: 0 13px 9px;
    color: var(--muted);
    font-size: 13px;
    overflow-wrap: anywhere;
  }
</style>
