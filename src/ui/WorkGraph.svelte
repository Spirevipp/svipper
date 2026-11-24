<script lang="ts">
  import { onMount } from "svelte";
  import { requestJson, runRequest } from "../shared/protocol.ts";
  import { WorkGraph, type GraphItem } from "../shared/work-graph.ts";
  import type { CandidateDecision } from "../shared/comparison.ts";
  import CandidateComparison from "./CandidateComparison.svelte";
  import { describeError } from "./forms.ts";

  let { selected, onselect, onoverview }: {
    selected: string | null;
    onselect: (id: string) => void;
    onoverview: () => void;
  } = $props();
  const arrow = $props.id();
  let graph = $state<WorkGraph | null>(null);
  let failure = $state("");
  const cellWidth = 210;
  const cardWidth = 174;
  const cardHeight = 88;
  const rowHeight = 130;
  const padding = 12;

  type Position = { item: GraphItem; x: number; y: number };
  type Connection = { from: Position; to: Position; dependency: boolean };

  const byId = $derived(new Map(graph?.nodes.map((item) => [item.id, item]) ?? []));
  const chosen = $derived(selected ? byId.get(selected) : undefined);
  const pending = $derived(new Set(graph?.edges.filter((edge) => !byId.get(edge.prerequisiteId)?.complete).map((edge) => edge.itemId)));
  const dependencies = $derived(graph?.edges.filter((edge) => edge.itemId === selected) ?? []);
  const decisions = $derived(new Map(graph?.decisions.map((entry) => [entry.rootId, entry]) ?? []));
  const layouts = $derived.by(() => {
    if (!graph) return [];
    const children = new Map<string, GraphItem[]>();
    const roots = [];
    for (const item of graph.nodes) {
      if (!item.node) roots.push(item);
      else {
        const siblings = children.get(item.node.parentId) ?? [];
        siblings.push(item);
        children.set(item.node.parentId, siblings);
      }
    }
    let root = chosen;
    while (root?.node) root = byId.get(root.node.parentId);
    return roots.filter((item) => selected ? item.id === root?.id : !item.complete).map((item) => {
      const positions = new Map<string, Position>();
      const links: Connection[] = [];
      let leaves = 0;
      let rows = 0;
      function place(node: GraphItem, level: number): Position {
        const branches = (children.get(node.id) ?? []).map((child) => place(child, level + 1));
        const x = branches.length
          ? (branches[0].x + branches[branches.length - 1].x) / 2
          : padding + leaves++ * cellWidth + (cellWidth - cardWidth) / 2;
        const position = { item: node, x, y: padding + level * rowHeight };
        positions.set(node.id, position);
        rows = Math.max(rows, level);
        for (const to of branches) links.push({ from: position, to, dependency: false });
        return position;
      }
      place(item, 0);
      for (const { itemId, prerequisiteId } of graph?.edges ?? []) {
        const from = positions.get(prerequisiteId);
        const to = positions.get(itemId);
        if (from && to) links.push({ from, to, dependency: true });
      }
      const nodes = [...positions.values()].sort((a, b) => a.y - b.y || a.x - b.x);
      return { item, nodes, links, width: padding * 2 + leaves * cellWidth, height: padding * 2 + rows * rowHeight + cardHeight + 24 };
    });
  });

  function path({ from, to, dependency }: Connection) {
    const startX = from.x + cardWidth / 2;
    const endX = to.x + cardWidth / 2;
    const startY = from.y + cardHeight;
    if (dependency && to.y <= from.y) {
      const endY = to.y + cardHeight;
      const bend = Math.max(startY, endY) + 20;
      return `M ${startX} ${startY} C ${startX} ${bend} ${endX} ${bend} ${endX} ${endY}`;
    }
    const bend = (startY + to.y) / 2;
    return `M ${startX} ${startY} C ${startX} ${bend} ${endX} ${bend} ${endX} ${to.y}`;
  }

  function recordSelection(rootId: string, decision: CandidateDecision) {
    if (graph) graph = { ...graph, decisions: [...graph.decisions.filter((entry) => entry.rootId !== rootId), { ...decision, rootId }] };
  }

  onMount(() => {
    let mounted = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const updated = await runRequest(requestJson(WorkGraph, "/api/work-graph"));
        if (!mounted) return;
        graph = updated;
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

<div class="graph-heading">
  <h1>{selected ? "Work Item graph" : "Graph"}</h1>
  {#if selected}<button type="button" onclick={onoverview}>All graphs</button>{/if}
</div>
{#if failure}<p class="error" role="alert">{failure}</p>{/if}
{#if !graph && !failure}
  <p role="status">Loading graph…</p>
{:else if graph && !layouts.length}
  <p>{selected ? "This graph is unavailable." : "No open Work Items."}</p>
{/if}
{#each layouts as layout (layout.item.id)}
  {@const decision = decisions.get(layout.item.id)}
  {@const candidates = layout.nodes.map(({ item }) => item).filter((item) => item.node?.kind === "candidate")}
  <section class="panel graph" aria-label={layout.item.title}>
    {#if !selected}<h2>{layout.item.title}</h2>{/if}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (The diagram scrolls with the keyboard.) -->
    <div class="viewport" role="region" aria-label="Task and candidate graph" tabindex="0">
      <div class="canvas" style:width={layout.width + "px"} style:height={layout.height + "px"}>
        <svg width={layout.width} height={layout.height} aria-hidden="true">
          <defs>
            <marker id={arrow + layout.item.id} markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
              <polygon points="0,0 6,3 0,6" />
            </marker>
          </defs>
          {#each layout.links as link}
            <path d={path(link)} class:dependency={link.dependency}
              marker-end={link.dependency ? "url(#" + arrow + layout.item.id + ")" : undefined} />
          {/each}
        </svg>
        {#each layout.nodes as { item, x, y } (item.id)}
          <button class="node" type="button" style:left={x + "px"} style:top={y + "px"}
            style:width={cardWidth + "px"} style:height={cardHeight + "px"} aria-pressed={selected === item.id}
            onclick={() => onselect(item.id)}>
            <span class="title">{item.title}</span>
            <span class="meta">
              {item.node?.kind === "task" ? "Task" : item.node?.kind === "candidate" ? "Candidate" : "Work Item"}
              · {decision?.chosen === item.id ? "Selected" : decision?.passedOver === item.id ? "Passed over" :
                item.complete ? "Complete" :
                pending.has(item.id) ? "Blocked" :
                item.run === "waiting" ? "Needs input" : item.run ?? "Draft"}
            </span>
          </button>
        {/each}
      </div>
    </div>
    {#if selected && dependencies.length}
      <ul class="dependencies" aria-label="Selected node prerequisites">
        {#each dependencies as edge (edge.prerequisiteId)}
          <li><button type="button" onclick={() => onselect(edge.prerequisiteId)}>
            {byId.get(edge.prerequisiteId)?.title ?? "Work Item"} · {byId.get(edge.prerequisiteId)?.complete ? "Complete" : "Pending"}
          </button></li>
        {/each}
      </ul>
    {/if}
  </section>
  {#if selected && candidates.length >= 2}
    <CandidateComparison root={layout.item.id} {candidates} decision={decision ?? null}
      ondecision={(saved) => recordSelection(layout.item.id, saved)} onopen={onselect} />
  {/if}
{/each}

<style>
  .graph-heading { display: flex; align-items: start; justify-content: space-between; gap: 10px; }
  .graph { margin-bottom: 18px; }
  h2 { margin: 0 0 8px; font-size: 16px; }
  .viewport { overflow: auto; max-height: 550px; border: 1px solid var(--line); border-radius: var(--radius); background: var(--inset); }
  .canvas { position: relative; }
  svg { position: absolute; inset: 0; pointer-events: none; }
  path { fill: none; stroke: var(--outline); stroke-width: 2; }
  path.dependency { stroke: var(--lavender); stroke-dasharray: 4 4; opacity: 0.7; }
  polygon { fill: var(--lavender); }
  .node { position: absolute; display: flex; flex-direction: column; justify-content: center; text-align: start; gap: 5px; padding: 8px 10px; }
  .node[aria-pressed="true"] { border-color: var(--outline); background: var(--blue-surface); }
  .title { flex: none; line-height: 1.25; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow-wrap: anywhere; }
  .meta { color: var(--muted); font-size: 12px; }
  .dependencies { display: flex; flex-wrap: wrap; gap: 6px; list-style: none; padding: 0; margin: 8px 0 0; }
</style>
