<script lang="ts">
  import { flushSync, onMount, tick } from "svelte";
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
  const maxZoom = 2.5;

  type Position = { item: GraphItem; rootId: string; x: number; y: number };
  type Connection = { from: Position; to: Position; dependency: boolean };
  type Drag = { pointerId: number; x: number; y: number; scrollX: number; scrollY: number };

  let graph = $state<WorkGraph | null>(null);
  let failure = $state("");
  let viewport = $state<HTMLDivElement>();
  let viewportWidth = $state(0);
  let viewportHeight = $state(0);
  let scrollX = $state(0);
  let scrollY = $state(0);
  let zoom = $state(1);
  let drag = $state<Drag | null>(null);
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
    let width = cellWidth + 2 * padding;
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

  // Half a viewport on each side lets the user center even an edge node.
  const insetX = $derived(viewportWidth / 2);
  const insetY = $derived(viewportHeight / 2);
  const fitZoom = $derived(Math.min(
    1, viewportWidth > 0 ? viewportWidth / layout.width : 1,
    viewportHeight > 0 ? viewportHeight / layout.height : 1,
  ));
  const minZoom = $derived(Math.min(0.25, fitZoom));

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

  function canvasPoint({ x, y }: { x: number; y: number }) {
    return { x: insetX + x * zoom, y: insetY + y * zoom };
  }

  function inViewport(node: Position) {
    const { x, y } = canvasPoint(node);
    return x + cardWidth * zoom > scrollX && x < scrollX + viewportWidth &&
      y + cardHeight * zoom > scrollY && y < scrollY + viewportHeight;
  }

  function popupPosition(node: Position) {
    const { x, y } = canvasPoint(node);
    const width = Math.min(280, Math.max(0, viewportWidth - 2 * popupMargin));
    const height = popupHeight || 180;
    const left = Math.max(scrollX + popupMargin, Math.min(x, scrollX + viewportWidth - width - popupMargin));
    const below = y + cardHeight * zoom + popupGap;
    const above = y - height - popupGap;
    const bottom = scrollY + viewportHeight - popupMargin;
    const top = below + height <= bottom || above < scrollY + popupMargin ? below : above;
    return {
      width, left: (left - x) / zoom,
      top: (Math.max(scrollY + popupMargin, Math.min(top, bottom - height)) - y) / zoom,
    };
  }

  function preview(id: string, event: PointerEvent) {
    if (drag || event.pointerType === "touch") return;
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

  function syncScroll() {
    if (!viewport) return;
    scrollX = viewport.scrollLeft;
    scrollY = viewport.scrollTop;
  }

  function panTo(left: number, top: number) {
    viewport?.scrollTo(left, top);
    syncScroll();
  }

  function center(point: { x: number; y: number }) {
    const { x, y } = canvasPoint(point);
    panTo(x - viewportWidth / 2, y - viewportHeight / 2);
  }

  function centerNode(id: string) {
    const node = layout.positions.get(id);
    if (node) center({ x: node.x + cardWidth / 2, y: node.y + cardHeight / 2 });
  }

  function jump(id: string) {
    clearTimeout(hoverTimer);
    hovered = null;
    onselect(id);
    centerNode(id);
    trigger(id)?.focus({ preventScroll: true });
  }

  function setZoom(next: number, x = viewportWidth / 2, y = viewportHeight / 2) {
    if (!viewport) return;
    const scale = Math.max(minZoom, Math.min(next, maxZoom));
    if (scale === zoom) return;
    const ratio = scale / zoom;
    const left = (viewport.scrollLeft + x - insetX) * ratio + insetX - x;
    const top = (viewport.scrollTop + y - insetY) * ratio + insetY - y;
    flushSync(() => { zoom = scale; });
    panTo(left, top);
  }

  function fit() {
    flushSync(() => { zoom = fitZoom; });
    center({ x: layout.width / 2, y: layout.height / 2 });
  }

  function wheel(event: WheelEvent) {
    if (!viewport || (!event.ctrlKey && !event.metaKey)) return;
    event.preventDefault();
    const bounds = viewport.getBoundingClientRect();
    const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewportHeight : 1;
    setZoom(zoom * Math.exp(-event.deltaY * units * 0.002),
      event.clientX - bounds.left - viewport.clientLeft, event.clientY - bounds.top - viewport.clientTop);
  }

  $effect(() => {
    const element = viewport;
    element?.addEventListener("wheel", wheel, { passive: false });
    return () => element?.removeEventListener("wheel", wheel);
  });

  function startDrag(event: PointerEvent) {
    if (!viewport || drag || event.button !== 0 || event.pointerType === "touch" ||
      !(event.target instanceof Element) || event.target.closest("button, .node-summary")) return;
    event.preventDefault();
    viewport.focus({ preventScroll: true });
    viewport.setPointerCapture(event.pointerId);
    clearTimeout(hoverTimer);
    hovered = null;
    drag = {
      pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      scrollX: viewport.scrollLeft, scrollY: viewport.scrollTop,
    };
  }

  function dragCanvas(event: PointerEvent) {
    if (drag?.pointerId !== event.pointerId) return;
    panTo(drag.scrollX + drag.x - event.clientX, drag.scrollY + drag.y - event.clientY);
  }

  function stopDrag(event: PointerEvent) {
    if (drag?.pointerId === event.pointerId) drag = null;
  }

  function keydown(event: KeyboardEvent) {
    if (!(event.target instanceof Node) || !viewport?.contains(event.target)) return;
    if (event.key === "Escape" && shownId) {
      if (event.target !== viewport) trigger(shownId)?.focus({ preventScroll: true });
      dismiss();
    } else if (!(event.ctrlKey || event.metaKey || event.altKey)) {
      if (event.key === "+" || event.key === "=") setZoom(zoom * 1.25);
      else if (event.key === "-") setZoom(zoom / 1.25);
      else if (event.key === "0") setZoom(1);
      else return;
      event.preventDefault();
    }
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
        if (firstLoad) {
          await tick();
          if (!mounted) return;
          if (selected) centerNode(selected);
          else panTo(insetX, insetY);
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
  <div class="graph-tools">
    <div class="zoom-tools" role="group" aria-label="Graph zoom">
      <button type="button" aria-label="Zoom out" title="Zoom out (−)" onclick={() => setZoom(zoom / 1.25)}
        disabled={!layout.nodes.length || zoom <= minZoom}>−</button>
      <button type="button" aria-label="Reset zoom" title="Reset zoom (0)" onclick={() => setZoom(1)}
        disabled={!layout.nodes.length || zoom === 1}>{Math.round(zoom * 100)}%</button>
      <button type="button" aria-label="Zoom in" title="Zoom in (+)" onclick={() => setZoom(zoom * 1.25)}
        disabled={!layout.nodes.length || zoom >= maxZoom}>+</button>
      <button type="button" title="Fit the graph to the canvas" onclick={fit}
        disabled={!layout.nodes.length}>Fit</button>
    </div>
    <div class="jump">
      <SearchSelect label="Jump to active node" value="" placeholder="Choose a node" options={jumpOptions}
        disabled={!jumpOptions.length} onselect={jump} />
    </div>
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
  <div class="viewport" class:dragging={!!drag} role="region" aria-label="Work Item graph canvas" tabindex="0"
    bind:this={viewport} bind:clientWidth={viewportWidth} bind:clientHeight={viewportHeight}
    onscroll={syncScroll} onpointerdown={startDrag} onpointermove={dragCanvas}
    onpointerup={stopDrag} onpointercancel={stopDrag} onlostpointercapture={stopDrag}>
    <div class="surface" style:width={layout.width * zoom + 2 * insetX + "px"}
      style:height={layout.height * zoom + 2 * insetY + "px"}>
      <div class="canvas" style:width={layout.width + "px"} style:height={layout.height + "px"}
        style:transform={`translate(${insetX}px, ${insetY}px) scale(${zoom})`}>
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
                style:top={popup.top + "px"} style:max-height={Math.max(0, viewportHeight - 2 * popupMargin) + "px"}
                style:transform={`scale(${1 / zoom})`}>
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
  .graph-tools { display: flex; flex: 1; flex-wrap: wrap; align-items: end; justify-content: end; gap: 12px; }
  .zoom-tools { display: flex; align-items: center; gap: 4px; }
  .zoom-tools button { min-width: 36px; }
  .zoom-tools button[aria-label="Reset zoom"] { min-width: 66px; }
  .jump { width: min(100%, 350px); }
  .viewport {
    height: clamp(300px, 65dvh, 720px);
    overflow: auto;
    overscroll-behavior: contain;
    overflow-anchor: none;
    cursor: grab;
    border: 1px solid var(--line);
    border-radius: var(--panel-radius);
    background: var(--inset);
  }
  .viewport.dragging { cursor: grabbing; user-select: none; }
  .surface { position: relative; overflow: clip; }
  .canvas { position: absolute; top: 0; left: 0; transform-origin: top left; }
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
    transform-origin: top left;
    cursor: auto;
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
