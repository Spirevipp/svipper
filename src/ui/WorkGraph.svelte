<script lang="ts">
  import { onMount, tick } from "svelte";
  import { isUnfinished, requestJson, runRequest, type WorkItem } from "../shared/protocol.ts";
  import { WorkGraph, type GraphItem } from "../shared/work-graph.ts";
  import type { CandidateDecision } from "../shared/comparison.ts";
  import CandidateComparison from "./CandidateComparison.svelte";
  import SearchSelect from "./SearchSelect.svelte";
  import { describeError } from "./forms.ts";

  let { items, selected, onselect, onopen }: {
    items: readonly WorkItem[];
    selected: string | null;
    onselect: (id: string | null) => void;
    onopen: (id: string) => void;
  } = $props();
  const arrow = $props.id();
  const cellWidth = 210;
  const cardWidth = 174;
  const cardHeight = 88;
  const rowHeight = 130;
  const padding = 16;
  const treeGap = 44;
  const popupGap = 6;
  const popupMargin = 8;

  type Position = { item: GraphItem; rootId: string; x: number; y: number };
  type Connection = { from: Position; to: Position; dependency: boolean };

  let graph = $state<WorkGraph | null>(null);
  let failure = $state("");
  let viewport = $state<HTMLDivElement>();
  let viewportWidth = $state(0);
  let viewportHeight = $state(0);
  let scrollX = $state(0);
  let scrollY = $state(0);
  let popupHeight = $state(0);
  let hovered = $state<string | null>(null);
  let hoverTimer: ReturnType<typeof setTimeout> | undefined;

  const byId = $derived(new Map(graph?.nodes.map((item) => [item.id, item]) ?? []));
  const prompts = $derived(new Map(items.map((item) => [item.id, item.prompt])));
  const decisions = $derived(new Map(graph?.decisions.map((entry) => [entry.rootId, entry]) ?? []));
  const prerequisites = $derived.by(() => {
    const result = new Map<string, GraphItem[]>();
    for (const edge of graph?.edges ?? []) {
      const prerequisite = byId.get(edge.prerequisiteId);
      if (!prerequisite) continue;
      const entries = result.get(edge.itemId) ?? [];
      entries.push(prerequisite);
      result.set(edge.itemId, entries);
    }
    return result;
  });

  const layout = $derived.by(() => {
    const children = new Map<string, GraphItem[]>();
    const roots: GraphItem[] = [];
    for (const item of [...graph?.nodes ?? []].reverse()) {
      if (!item.node || !byId.has(item.node.parentId)) roots.push(item);
      else {
        const siblings = children.get(item.node.parentId) ?? [];
        siblings.push(item);
        children.set(item.node.parentId, siblings);
      }
    }

    function placeTree(root: GraphItem) {
      const nodes: Position[] = [];
      let leaves = 0;
      let depth = 0;
      function place(item: GraphItem, level: number): Position {
        const branches = (children.get(item.id) ?? []).map((child) => place(child, level + 1));
        const x = branches.length
          ? (branches[0].x + branches[branches.length - 1].x) / 2
          : leaves++ * cellWidth + (cellWidth - cardWidth) / 2;
        const node = { item, rootId: root.id, x, y: level * rowHeight };
        nodes.push(node);
        depth = Math.max(depth, level);
        return node;
      }
      place(root, 0);
      return { nodes, width: leaves * cellWidth, height: depth * rowHeight + cardHeight };
    }

    const positions = new Map<string, Position>();
    const available = Math.max(cellWidth + 2 * padding, viewportWidth);
    let x = padding;
    let y = padding;
    let rowHeightUsed = 0;
    let width = available;
    for (const root of roots) {
      const tree = placeTree(root);
      if (x > padding && x + tree.width + padding > available) {
        x = padding;
        y += rowHeightUsed + treeGap;
        rowHeightUsed = 0;
      }
      for (const node of tree.nodes) positions.set(node.item.id, { ...node, x: node.x + x, y: node.y + y });
      width = Math.max(width, x + tree.width + padding);
      x += tree.width + treeGap;
      rowHeightUsed = Math.max(rowHeightUsed, tree.height);
    }

    const links: Connection[] = [];
    for (const to of positions.values()) {
      const from = to.item.node && positions.get(to.item.node.parentId);
      if (from) links.push({ from, to, dependency: false });
    }
    for (const edge of graph?.edges ?? []) {
      const from = positions.get(edge.prerequisiteId);
      const to = positions.get(edge.itemId);
      if (from && to) links.push({ from, to, dependency: true });
    }
    const nodes = [...positions.values()].sort((a, b) => a.y - b.y || a.x - b.x);
    return { nodes, positions, links, width, height: y + rowHeightUsed + padding + 24 };
  });

  const focused = $derived(selected ? layout.positions.get(selected) : undefined);
  const shownId = $derived(hovered ?? selected);
  const comparison = $derived(focused && layout.nodes.filter(({ item, rootId }) =>
    rootId === focused.rootId && item.node?.kind === "candidate").map(({ item }) => item));
  const jumpOptions = $derived(layout.nodes
    .filter(({ item }) => !item.complete)
    .sort((a, b) => Number(!!b.item.run && isUnfinished(b.item.run)) - Number(!!a.item.run && isUnfinished(a.item.run)))
    .map((node) => {
      const root = byId.get(node.rootId);
      const context = root && root.id !== node.item.id ? root.title : "";
      return { value: node.item.id, label: [node.item.title, status(node), context].filter(Boolean).join(" · ") };
    }));

  function status({ item, rootId }: Position) {
    const decision = decisions.get(rootId);
    if (decision?.chosen === item.id) return "Selected";
    if (decision?.passedOver === item.id) return "Passed over";
    if (item.complete) return "Complete";
    if (prerequisites.get(item.id)?.some((entry) => !entry.complete)) return "Blocked";
    return item.run === "waiting" ? "Needs input" : item.run ?? "Draft";
  }

  function description(id: string) {
    const text = prompts.get(id)?.trim().replace(/\s+/g, " ") ?? "";
    const limit = 200;
    return text.length > limit ? text.slice(0, limit).trimEnd() + "…" : text;
  }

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

  function inViewport({ x, y }: Position) {
    return x + cardWidth > scrollX && x < scrollX + viewportWidth &&
      y + cardHeight > scrollY && y < scrollY + viewportHeight;
  }

  function popupPosition({ x, y }: Position) {
    const width = Math.min(280, Math.max(0, viewportWidth - 2 * popupMargin));
    const height = popupHeight || 180;
    const left = Math.max(scrollX + popupMargin, Math.min(x, scrollX + viewportWidth - width - popupMargin));
    const below = y + cardHeight + popupGap;
    const above = y - height - popupGap;
    const bottom = scrollY + viewportHeight - popupMargin;
    const top = below + height <= bottom || above < scrollY + popupMargin ? below : above;
    return {
      width, left: left - x,
      top: Math.max(scrollY + popupMargin, Math.min(top, bottom - height)) - y,
    };
  }

  function preview(id: string, event: PointerEvent) {
    if (event.pointerType === "touch") return;
    clearTimeout(hoverTimer);
    hovered = id;
  }

  function leave(id: string) {
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => { if (hovered === id) hovered = null; }, 120);
  }

  function dismiss() {
    clearTimeout(hoverTimer);
    hovered = null;
    onselect(null);
  }

  function inspect(id: string) {
    clearTimeout(hoverTimer);
    hovered = null;
    onselect(selected === id ? null : id);
  }

  function trigger(id: string) {
    return document.getElementById(arrow + "-node-" + id);
  }

  function center(id: string) {
    const node = layout.positions.get(id);
    if (!node || !viewport) return;
    viewport.scrollTo({
      left: node.x + (cardWidth - viewportWidth) / 2,
      top: node.y + (cardHeight - viewportHeight) / 2,
    });
  }

  function jump(id: string) {
    clearTimeout(hoverTimer);
    hovered = null;
    onselect(id);
    center(id);
    trigger(id)?.focus({ preventScroll: true });
  }

  function keydown(event: KeyboardEvent) {
    if (event.key !== "Escape" || !shownId || !(event.target instanceof Node) || !viewport?.contains(event.target)) return;
    if (event.target !== viewport) trigger(shownId)?.focus({ preventScroll: true });
    dismiss();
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
        const firstLoad = graph === null;
        graph = updated;
        failure = "";
        if (firstLoad && selected) {
          await tick();
          if (mounted && selected) center(selected);
        }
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
      clearTimeout(hoverTimer);
    };
  });
</script>

<svelte:window onkeydown={keydown} />

<div class="graph-heading">
  <h1>Graph</h1>
  <div class="jump">
    <SearchSelect label="Jump to active node" value="" placeholder="Choose a node" options={jumpOptions}
      disabled={!jumpOptions.length} onselect={jump} />
  </div>
</div>
{#if failure}<p class="error" role="alert">{failure}</p>{/if}
{#if !graph && !failure}
  <p role="status">Loading graph…</p>
{:else if graph && !layout.nodes.length}
  <p>No Work Items yet.</p>
{/if}
{#if layout.nodes.length}
  <!-- svelte-ignore a11y_no_noninteractive_tabindex (The shared canvas scrolls with the keyboard.) -->
  <div class="viewport" role="region" aria-label="Work Item graph canvas" tabindex="0"
    bind:this={viewport} bind:clientWidth={viewportWidth} bind:clientHeight={viewportHeight}
    onscroll={(event) => { scrollX = event.currentTarget.scrollLeft; scrollY = event.currentTarget.scrollTop; }}>
    <div class="canvas" style:width={layout.width + "px"} style:height={layout.height + "px"}>
      <svg width={layout.width} height={layout.height} aria-hidden="true">
        <defs>
          <marker id={arrow} markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
            <polygon points="0,0 6,3 0,6" />
          </marker>
        </defs>
        {#each layout.links as link}
          <path d={path(link)} class:dependency={link.dependency}
            marker-end={link.dependency ? "url(#" + arrow + ")" : undefined} />
        {/each}
      </svg>
      {#each layout.nodes as node (node.item.id)}
        {@const item = node.item}
        {@const summary = shownId === item.id && inViewport(node)}
        {@const kind = item.node?.kind === "task" ? "Task" : item.node?.kind === "candidate" ? "Candidate" : "Work Item"}
        <div class="node-wrap" role="group" class:raised={summary} style:left={node.x + "px"} style:top={node.y + "px"}
          style:width={cardWidth + "px"} style:height={cardHeight + "px"}
          onpointerenter={(event) => preview(item.id, event)} onpointerleave={() => leave(item.id)}>
          <button class="node" class:selected={selected === item.id} id={arrow + "-node-" + item.id}
            type="button" aria-expanded={summary} aria-controls={summary ? arrow + "-summary" : undefined}
            onclick={() => inspect(item.id)}>
            <span class="title">{item.title}</span>
            <span class="meta">{kind} · {status(node)}</span>
          </button>
          {#if summary}
            {@const popup = popupPosition(node)}
            {@const dependencies = prerequisites.get(item.id) ?? []}
            {@const parent = item.node && byId.get(item.node.parentId)}
            <section class="node-summary" id={arrow + "-summary"} aria-label={item.title + " summary"}
              bind:offsetHeight={popupHeight} style:width={popup.width + "px"} style:left={popup.left + "px"}
              style:top={popup.top + "px"} style:max-height={Math.max(0, viewportHeight - 2 * popupMargin) + "px"}>
              <strong>{item.title}</strong>
              <p class="meta">{kind} · {status(node)}</p>
              {#if parent}<p class="meta">From {parent.title}</p>{/if}
              {#if description(item.id)}<p>{description(item.id)}</p>{/if}
              {#if dependencies.length}
                <p class="meta">{dependencies.filter((entry) => entry.complete).length} of {dependencies.length} prerequisites complete</p>
              {/if}
              <button class="primary" type="button" onclick={() => onopen(item.id)}>Open Work Item</button>
            </section>
          {/if}
        </div>
      {/each}
    </div>
  </div>
{/if}
{#if focused && comparison && comparison.length >= 2}
  {#key focused.rootId}
    <CandidateComparison root={focused.rootId} candidates={comparison} decision={decisions.get(focused.rootId) ?? null}
      ondecision={(saved) => recordSelection(focused.rootId, saved)} onopen={onopen} />
  {/key}
{/if}

<style>
  .graph-heading { position: relative; z-index: 2; display: flex; flex-wrap: wrap; align-items: end; justify-content: space-between; gap: 12px; margin-bottom: 16px; }
  h1 { margin: 0; }
  .jump { width: min(100%, 350px); }
  .viewport {
    height: clamp(300px, 65dvh, 720px);
    overflow: auto;
    overscroll-behavior: contain;
    border: 1px solid var(--line);
    border-radius: var(--panel-radius);
    background: var(--inset);
  }
  .canvas { position: relative; min-height: 100%; }
  svg { position: absolute; inset: 0; pointer-events: none; }
  path { fill: none; stroke: var(--outline); stroke-width: 2; }
  path.dependency { stroke: var(--lavender); stroke-dasharray: 4 4; opacity: 0.7; }
  polygon { fill: var(--lavender); }
  .node-wrap { position: absolute; }
  .node-wrap.raised { z-index: 1; }
  .node {
    display: flex;
    width: 100%;
    height: 100%;
    flex-direction: column;
    justify-content: center;
    text-align: start;
    gap: 5px;
    padding: 8px 10px;
  }
  .node.selected { border-color: var(--outline); background: var(--blue-surface); }
  .title {
    flex: none;
    line-height: 1.25;
    overflow: hidden;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow-wrap: anywhere;
  }
  .meta { color: var(--muted); font-size: 12px; }
  .node-summary {
    position: absolute;
    overflow: auto;
    padding: 12px;
    border: 1px solid var(--outline);
    border-radius: var(--radius);
    background: var(--surface);
    box-shadow: 0 8px 20px rgb(0 0 0 / 32%);
    font-size: 13px;
    overflow-wrap: anywhere;
  }
  .node-summary p { margin: 4px 0 0; }
  .node-summary button { margin-top: 10px; }
</style>
